import test from "node:test"
import assert from "node:assert/strict"
import { readStorage, validateSeed, compare } from "../dist/storage.js"

const collection = { key: "expenses", path: "transactions", id: "id", required: ["categoryId"] }
const scenario = { collections: [collection], ignoreKeys: ["lastSeen"] }

function storage(values, options = scenario) {
  const localStorage = Object.entries(values).map(([name, value]) => ({ name, value: JSON.stringify(value) }))
  return readStorage({ origins: [{ localStorage }] }, options)
}

function expenses(rows, version = 1) {
  return storage({ expenses: { state: { transactions: rows }, version } })
}

const old = [{ id: 1, amount: 90 }, { id: 2, amount: 120 }]
const before = expenses(old)
const upgraded = old.map(row => ({ ...row, categoryId: 0 }))

test("a version bump, new fields and reordered rows preserve data", () => {
  const result = compare(before, expenses(upgraded.toReversed(), 2), scenario)
  assert.deepEqual(result.issues, [])
  assert.deepEqual(result.counts, [{ storage: "localStorage", name: "expenses.transactions", before: 2, after: 2 }])
})

test("report a missing field even if the old array is untouched", () => {
  const result = compare(before, before, scenario)
  assert.equal(result.issues[0].code, "missing-field")
  assert.equal(result.issues[0].field, "categoryId")
})

test("detect missing identities, duplicates and changed values at equal counts", () => {
  const codes = rows => compare(before, expenses(rows), scenario).issues.map(i => i.code)
  assert.ok(codes([{ ...upgraded[0], id: 3 }, upgraded[1]]).includes("missing-id"))
  assert.ok(codes([upgraded[0], upgraded[0]]).includes("invalid-id"))
  assert.ok(codes([{ ...upgraded[0], amount: 0 }, upgraded[1]]).includes("changed-value"))
})

test("removed key reports the previous count and no stored values", () => {
  const result = compare(before, storage({}), scenario)
  assert.equal(result.counts[0].after, 0)
  assert.equal(result.issues[0].code, "removed-key")
  assert.doesNotMatch(JSON.stringify(result), /120|90/)
})

test("support plain localStorage, arrays at the root and opted-out keys", () => {
  const a = storage({ settings: { theme: "dark" }, rows: old, lastSeen: 100 })
  const b = storage({ settings: { theme: "light" }, rows: old.toReversed(), lastSeen: 200 })
  const result = compare(a, b, {})
  assert.deepEqual(result.issues.map(i => i.message), ["settings.theme changed"])
  assert.equal(result.counts[0].name, "rows")
})

test("an invalid baseline cannot pass", () => {
  assert.equal(validateSeed(storage({ lastSeen: 8 }), {})[0].code, "empty-seed")
  assert.equal(validateSeed(expenses([]), scenario)[0].code, "empty-collection")
  assert.equal(validateSeed(expenses([old[0], old[0]]), scenario)[0].code, "invalid-id")
})

test("renaming a store still checks every value in it", () => {
  const rules = { renameKeys: { settings: "preferences" } }
  const a = storage({ settings: { lang: "ru" } })
  assert.deepEqual(compare(a, storage({ preferences: { lang: "ru" } }), rules).issues, [])
  assert.equal(compare(a, a, rules).issues[0].code, "removed-key")
  assert.equal(compare(a, storage({ preferences: { lang: "en" } }), rules).issues[0].code, "changed-value")
})

test("moving a collection across keys checks ids, fields and destination, even if the old key remains", () => {
  const rules = { collections: [{ ...collection, toKey: "ledger", toPath: "data.rows" }] }
  const after = storage({ ledger: { data: { rows: upgraded.toReversed() } } })
  const result = compare(before, after, rules)
  assert.deepEqual(result.issues, [])
  assert.equal(result.counts[0].target, "ledger.data.rows")
  assert.ok(compare(before, before, rules).issues.some(i => i.code === "missing-array"))
  const noFields = storage({ ledger: { data: { rows: old } } })
  assert.equal(compare(before, noFields, rules).issues[0].code, "missing-field")
  const replacement = storage({ ledger: { data: { rows: [{...upgraded[0], id: 3}, upgraded[1]] } } })
  assert.ok(compare(before, replacement, rules).issues.some(i => i.code === "missing-id"))
})

test("moving a nested collection to the root cannot hide a lost sibling", () => {
  const a = storage({ app: { data: { items: old, currency: "EUR" } } })
  const rules = { collections: [{ key: "app", path: "data.items", toKey: "rows", toPath: "" }] }
  const b = storage({ rows: upgraded, app: { data: { currency: "EUR" } } })
  assert.deepEqual(compare(a, b, rules).issues, [])
  const issues = compare(a, storage({ rows: upgraded }), rules).issues
  assert.ok(issues.some(i => i.message.includes("currency")))
})
