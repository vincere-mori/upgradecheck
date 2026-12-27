import type { BrowserContext } from "playwright"
import type { Scenario } from "./index.js"

export type State = Awaited<ReturnType<BrowserContext["storageState"]>>
export type Issue = { code: string; message: string; key?: string; field?: string }
export type Count = { storage: "localStorage" | "IndexedDB"; name: string; target?: string; before: number; after: number }

interface Database {
  name: string
  stores: {
    name: string
    keyPath?: string
    keyPathArray?: string[]
    records: { key?: unknown; keyEncoded?: unknown; value?: unknown; valueEncoded?: unknown }[]
  }[]
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function get(value: unknown, path = ""): unknown {
  if (!path) return value
  for (const part of path.split(".")) {
    if (!object(value) || !Object.hasOwn(value, part)) return undefined
    value = value[part]
  }
  return value
}

function decode(raw: string): unknown {
  let value: unknown
  try { value = JSON.parse(raw) } catch { return raw }
  if (object(value) && Object.hasOwn(value, "state") && typeof value.version === "number")
    return value.state
  return value
}

export function readStorage(state: State, scenario: Scenario) {
  const origin = state.origins[0] as (State["origins"][number] & { indexedDB?: Database[] }) | undefined
  const local = new Map<string, unknown>()
  const stores = new Map<string, { id: string; data: unknown }[]>()
  for (const { name, value } of origin?.localStorage ?? []) {
    if (!scenario.ignoreKeys?.includes(name)) local.set(name, decode(value))
  }
  for (const db of origin?.indexedDB ?? []) {
    for (const store of db.stores) {
      const rows = store.records.map((record, index) => {
        const data = record.valueEncoded ?? record.value
        let key = record.keyEncoded ?? record.key
        if (store.keyPath !== undefined) key = get(data, store.keyPath)
        if (store.keyPathArray) key = store.keyPathArray.map(path => get(data, path))
        return { id: JSON.stringify(key ?? { index }), data }
      })
      stores.set(db.name + "/" + store.name, rows)
    }
  }
  return { local, stores }
}

type Storage = ReturnType<typeof readStorage>

function uniqueIds(rows: unknown[], id: string) {
  const ids = rows.map(row => get(row, id))
  return ids.every(key => typeof key === "number" || typeof key === "string") && new Set(ids).size === ids.length
}

export function validateSeed(storage: Storage, scenario: Scenario): Issue[] {
  const issues: Issue[] = []
  if (!storage.local.size && ![...storage.stores.values()].some(rows => rows.length))
    issues.push({ code: "empty-seed", message: "No persisted data. Add a seed action to your scenario." })
  for (const { key, path, id } of scenario.collections ?? []) {
    const rows = get(storage.local.get(key), path)
    const name = path ? key + "." + path : key
    if (!Array.isArray(rows) || !rows.length)
      issues.push({ code: "empty-collection", key, message: name + " must be a nonempty array before upgrading" })
    else if (id && !uniqueIds(rows, id))
      issues.push({ code: "invalid-id", key, message: name + " needs unique " + id + " values" })
  }
  return issues
}

export function compare(before: Storage, after: Storage, scenario: Scenario) {
  const counts: Count[] = []
  const issues: Issue[] = []
  const seen = new Set<string>()

  function newKey(key: string) {
    const names = scenario.renameKeys
    return names && Object.hasOwn(names, key) ? names[key]! : key
  }

  function collection(key: string, path: string) {
    return scenario.collections?.find(c => c.key === key && (c.path ?? "") === path)
  }

  // a parent can disappear only when all its leaves are explicitly relocated
  function relocated(value: unknown, key: string, path: string): boolean {
    if (Array.isArray(value)) {
      const rule = collection(key, path)
      return rule?.toKey !== undefined || rule?.toPath !== undefined
    }
    if (!object(value)) return false
    const fields = Object.entries(value)
    return fields.length > 0 && fields.every(([k, v]) => relocated(v, key, path ? path + "." + k : k))
  }

  function problem(code: string, key: string, message: string, field?: string) {
    if (seen.has(message) || issues.length >= 30) return
    seen.add(message)
    issues.push({ code, key, message, field })
  }

  function visit(old: unknown, next: unknown, key: string, path: string, db = false) {
    const source = key + (path ? "." + path : "")
    const rule = !db && Array.isArray(old) ? collection(key, path) : undefined
    const targetKey = db ? key : rule?.toKey ?? newKey(key)
    const targetPath = rule?.toPath ?? path
    const target = targetKey + (targetPath ? "." + targetPath : "")
    const name = (db ? "IndexedDB " : "") + target
    if (Array.isArray(old)) {
      if (rule) next = get(after.local.get(targetKey), targetPath)
      const rows = Array.isArray(next) ? next : []
      if (!path.includes("[]"))
        counts.push({ storage: db ? "IndexedDB" : "localStorage", name: source,
          ...(source === target ? {} : { target }),
          before: old.length, after: rows.length })
      if (!Array.isArray(next))
        problem("missing-array", key, name + " is missing or is no longer an array")
      if (rows.length < old.length)
        problem("data-loss", key, name + " lost " + (old.length - rows.length) + " record(s)", path.split(".").at(-1))
      if (!rows.length) return

      const id = (rule && rule.id) || (old.length && uniqueIds(old, "id") ? "id" : undefined)
      const byId = new Map<unknown, unknown>()
      if (id) {
        if (!uniqueIds(rows, id))
          problem("invalid-id", key, name + " has missing or duplicate " + id + " values", id)
        for (const row of rows) byId.set(get(row, id), row)
      }
      if (rule) {
        for (const field of rule.required ?? []) {
          const missing = rows.filter(row => get(row, field) == null).length
          if (missing)
            problem("missing-field", key, name + ": " + missing + " record(s) missing " + field, field)
        }
      }
      let missing = 0
      for (const [i, row] of old.entries()) {
        const current = id ? byId.get(get(row, id)) : rows[i]
        if (current === undefined) missing++
        else visit(row, current, key, path + "[]", db)
      }
      if (missing && id && rows.length >= old.length)
        problem("missing-id", key, name + ": " + missing + " original record(s) missing by " + id, id)
    } else if (object(old)) {
      if (!object(next) && (db || !relocated(old, key, path)))
        problem("missing-object", key, name + " is missing or changed type")
      for (const [field, value] of Object.entries(old)) {
        const current = object(next) && Object.hasOwn(next, field) ? next[field] : undefined
        visit(value, current, key, path ? path + "." + field : field, db)
      }
    } else if (old !== next) {
      if (next === undefined) problem("removed-field", key, name + " was removed", path.split(".").at(-1))
      else problem("changed-value", key, name + " changed")
    }
  }

  for (const [key, value] of before.local) {
    const target = newKey(key)
    if (!after.local.has(target) && !relocated(value, key, ""))
      problem("removed-key", key, "Missing localStorage key: " + target)
    visit(value, after.local.get(target), key, "")
  }
  for (const [key, rows] of before.stores) {
    if (!after.stores.has(key)) problem("removed-store", key, "Removed IndexedDB store: " + key)
    visit(rows, after.stores.get(key), key, "", true)
  }
  return { counts, issues }
}
