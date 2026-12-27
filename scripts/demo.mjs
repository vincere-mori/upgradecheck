import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const app = mkdtempSync(join(tmpdir(), "expenses-demo-"))
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url))

function check(expected) {
  const docker = process.argv.includes("--docker")
  const args = docker
    ? ["run", "--rm", "--init", "--shm-size=1g", "--mount", "type=bind,source=" + app + ",target=/app,readonly", "upgradecheck:local"]
    : [cli]
  const html = process.argv.includes("--html")
  const path = resolve(".upgradecheck", expected ? "broken.html" : "fixed.html")
  if (html && docker) throw new Error("Run the HTML demo without --docker")
  args.push("--from", "main")
  if (html) args.push("--html", path, "--screenshots")
  const result = spawnSync(docker ? "docker" : process.execPath, args, { cwd: app, encoding: "utf8" })
  if (result.error) throw result.error
  console.log(result.stdout)
  if (result.stderr) console.error(result.stderr)
  assert.equal(result.status, expected)
  if (html) console.log(path)
  return result.stdout
}

try {
  cpSync(new URL("../examples/expenses", import.meta.url), app, {
    recursive: true, filter: path => !["node_modules", ".git", "dist"].includes(basename(path))
  })
  const git = (...args) => execFileSync("git", args, { cwd: app, stdio: "pipe" })
  git("init", "-b", "main")
  git("add", ".")
  git("-c", "user.name=Demo", "-c", "user.email=demo@example.invalid", "commit", "--no-gpg-sign", "-m", "expenses v1")

  const store = join(app, "src/store.js")
  const original = readFileSync(store, "utf8")
  for (const file of ["package.json", "package-lock.json"]) {
    const path = join(app, file)
    writeFileSync(path, readFileSync(path, "utf8").replaceAll('"1.4.2"', '"1.5.0"'))
  }

  writeFileSync(store, original.replace("version: 1", `version: 2,
  migrate: () => ({ transactions: [] })`))
  const broken = check(1)
  assert.match(broken, /127 >> 0/)
  assert.match(broken, /Source hint: src\/store.js:/)

  writeFileSync(store, original.replace("version: 1", `version: 2,
  migrate: state => ({
    transactions: state.transactions.map(row => ({ ...row, categoryId: "uncategorized" }))
  })`))
  assert.match(check(0), /127 >> 127/)
} finally {
  rmSync(app, { recursive: true, force: true, maxRetries: 4 })
}
