import { existsSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { Config } from "./index.js"

const names = ["upgradecheck.config.ts", "upgradecheck.config.mjs", "upgradecheck.config.js"]

export function init() {
  if (names.some(name => existsSync(name))) throw new Error("An UpgradeCheck config already exists")
  const name = "upgradecheck.config.mjs"
  writeFileSync(name, `/** @type {import("upgradecheck").Config} */
export default {
  scenarios: [{
    name: "saved expense",
    ready: "#root",
    async seed(page) {
      await page.getByLabel("Amount").fill("120")
      await page.getByRole("button", { name: "Add" }).click()
      await page.getByText("120", { exact: true }).waitFor()
    },
    async verify(page) {
      await page.getByText("120", { exact: true }).waitFor()
    },
    collections: [{
      key: "expenses",
      path: "transactions",
      id: "id",
      required: ["categoryId"]
    }]
  }]
}
`, { flag: "wx" })
  console.log("Created " + name + ". Adjust selectors, storage keys and fields for your app.")
}

function stringList(value: unknown) {
  return Array.isArray(value) && value.every(item => typeof item === "string" && item.length)
}

export async function loadConfig(file?: string): Promise<Config> {
  const name = file ?? names.find(name => existsSync(name))
  if (!name) return { scenarios: [{ name: "first visit" }] }
  const config: Config = (await import(pathToFileURL(resolve(name)).href)).default
  if (!Array.isArray(config?.scenarios) || !config.scenarios.length)
    throw new Error(name + " must export a nonempty scenarios array")
  for (const key of ["install", "build"] as const) {
    const cmd = config[key]
    if (cmd !== undefined && cmd !== false && (typeof cmd !== "string" || !cmd.trim()))
      throw new Error(key + " must be a command or false")
  }
  for (const key of ["timeoutMs", "settleMs"] as const) {
    const time = config[key]
    if (time !== undefined && (!Number.isSafeInteger(time) || time < (key === "timeoutMs" ? 1 : 0)))
      throw new Error("Invalid " + key)
  }
  const seen = new Set<string>()
  for (const s of config.scenarios) {
    if (typeof s?.name !== "string" || !s.name.trim() || seen.has(s.name))
      throw new Error("Each scenario needs a unique name")
    seen.add(s.name)
    if (s.path !== undefined && (typeof s.path !== "string" || !s.path.startsWith("/")))
      throw new Error(s.name + ": path must start with /")
    if (s.ready !== undefined && (typeof s.ready !== "string" || !s.ready.trim()))
      throw new Error(s.name + ": ready must be a selector")
    for (const hook of ["seed", "verify"] as const) {
      if (s[hook] !== undefined && typeof s[hook] !== "function")
        throw new Error(s.name + ": " + hook + " must be a function")
    }
    if (s.ignoreKeys !== undefined && !stringList(s.ignoreKeys))
      throw new Error(s.name + ": ignoreKeys must be an array of keys")
    const renamed = s.renameKeys
    if (renamed !== undefined) {
      if (!renamed || typeof renamed !== "object" || Array.isArray(renamed) || !stringList(Object.values(renamed)))
        throw new Error(s.name + ": renameKeys must map old keys to new keys")
      const targets = Object.values(renamed)
      if (new Set(targets).size !== targets.length || [...Object.keys(renamed), ...targets].some(key => !key || s.ignoreKeys?.includes(key)))
        throw new Error(s.name + ": renamed keys must have unique targets and cannot be ignored")
    }
    if (s.collections !== undefined && !Array.isArray(s.collections))
      throw new Error(s.name + ": collections must be an array")
    const paths = new Set<string>()
    for (const c of s.collections ?? []) {
      if (!c?.key || typeof c.key !== "string" || s.ignoreKeys?.includes(c.key))
        throw new Error(s.name + ": expected a non-ignored localStorage key")
      if ((c.path !== undefined && typeof c.path !== "string") ||
          (c.id !== undefined && (typeof c.id !== "string" || !c.id)))
        throw new Error(s.name + ": collection path and id must be strings")
      if (c.required !== undefined && !stringList(c.required))
        throw new Error(s.name + ": required must be an array of fields")
      if (c.toKey !== undefined && (typeof c.toKey !== "string" || !c.toKey || s.ignoreKeys?.includes(c.toKey)))
        throw new Error(s.name + ": toKey must name a non-ignored localStorage key")
      if (c.toPath !== undefined && typeof c.toPath !== "string")
        throw new Error(s.name + ": toPath must be a string")
      const source = JSON.stringify([c.key, c.path ?? ""])
      if (paths.has(source)) throw new Error(s.name + ": duplicate collection " + c.key)
      paths.add(source)
    }
  }
  return config
}
