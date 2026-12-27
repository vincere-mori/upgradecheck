import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url))

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "upgrade check app "))
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }))
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" })
  const write = (file, text) => writeFileSync(join(cwd, file), text)
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", timeout: 60000 })
  git("init", "-b", "main")
  write("index.html", '<main id="root">Old app</main>')
  git("add", ".")
  git("-c", "user.name=Check", "-c", "user.email=test@example.invalid", "commit", "--no-gpg-sign", "-m", "v1")
  function check(code, ...args) {
    const result = run("--from", "main", "--json", ...args)
    assert.equal(result.status, code, result.stderr + result.stdout)
    return JSON.parse(result.stdout)
  }
  return { cwd, write, git, run, check }
}

test("preserve working tree edits and restore real IndexedDB and localStorage on first script", t => {
  const { write, git, check } = fixture(t)
  write("upgradecheck.config.ts", `export default {
    settleMs: 20,
    scenarios: ["retain", "erase"].map(name => ({
      name, path: "/" + name,
      async seed(page: any) {
        await page.evaluate(async name => {
          if (localStorage.length) throw new Error("Shared scenario state")
          localStorage.setItem("theme", name)
          const open = indexedDB.open("books", 1)
          await new Promise((done, fail) => {
            open.onupgradeneeded = () => open.result.createObjectStore("items", { keyPath: "id" })
            open.onerror = fail
            open.onsuccess = () => {
              const tx = open.result.transaction("items", "readwrite")
              tx.objectStore("items").put({ id: 5, text: "private-test-string" })
              tx.oncomplete = () => { open.result.close(); done() }
            }
          })
        }, name)
      },
      async verify(page: any) {
        if ((await page.locator("main").innerText()) !== name) throw new Error("Not restored")
      }
    }))
  }`)
  write("index.html", '<main></main><script src="/new.js"></script>')
  write("new.js", `
    const theme = localStorage.getItem("theme")
    document.querySelector("main").textContent = theme
    if (theme === "erase") indexedDB.deleteDatabase("books")
  `)
  const status = git("status", "--porcelain")
  const result = check(1)
  assert.equal(git("status", "--porcelain"), status)
  assert.equal(git("branch", "--show-current").trim(), "main")
  assert.equal(result.scenarios[0].status, "passed")
  assert.equal(result.scenarios[0].counts[0].after, 1)
  assert.equal(result.scenarios[1].counts[0].after, 0)
  assert.ok(result.scenarios[1].issues.some(i => i.code === "removed-store"))
  assert.doesNotMatch(JSON.stringify(result), /private-test-string/)
})

test("blank screen, runtime error, HTTP error and reload-only loss", t => {
  const { write, check } = fixture(t)
  write("upgradecheck.config.mjs", `export default {
    settleMs: 20,
    scenarios: ["crash", "reload"].map(name => ({
      name, path: "/" + name,
      seed: page => page.evaluate(() => localStorage.rows = '[{"id":1}]')
    }))
  }`)
  write("index.html", `<main id="root">App</main><script>
    if (location.pathname === "/crash") {
      document.querySelector("main").replaceChildren()
      fetch("/missing.json")
      throw new Error("app crashed")
    }
    if (sessionStorage.loaded) localStorage.clear()
    sessionStorage.loaded = "yes"
  </script>`)
  const { scenarios } = check(1)
  const codes = scenarios[0].issues.map(i => i.code)
  for (const code of ["page-error", "blank-screen", "http-error"]) assert.ok(codes.includes(code), code)
  assert.equal(scenarios[1].counts[0].after, 0)
  assert.match(scenarios[1].issues[0].message, /After reload/)
})

test("--to ignores local changes, empty seed and invalid refs are setup failures", t => {
  const { write, check } = fixture(t)
  write("index.html", "<body></body>")
  assert.equal(check(2).scenarios[0].issues[0].code, "empty-seed")
  assert.equal(check(2, "--to", "--bad-ref").status, "error")
  write("custom.mjs", `export default { settleMs: 10, scenarios: [{
    name: "settings", seed: page => page.evaluate(() => localStorage.lang = "ru")
  }] }`)
  assert.equal(check(0, "--config", "custom.mjs", "--to", "HEAD").status, "passed")
})

test("init refuses to overwrite a scenario", t => {
  const { run, cwd, write } = fixture(t)
  assert.equal(run("init").status, 0)
  write("upgradecheck.config.mjs", "existing")
  assert.equal(run("init").status, 2)
  assert.equal(readFileSync(join(cwd, "upgradecheck.config.mjs"), "utf8"), "existing")
})

test("one selected scenario can emit HTML and JSON without leaking screenshots to stdout", t => {
  const { write, cwd, check, run } = fixture(t)
  write("index.html", `<main>V2</main><script>
    if (localStorage.history) localStorage.ledger = JSON.stringify({ entries: JSON.parse(localStorage.history) })
    localStorage.removeItem("history")
  </script>`)
  const name = "migration <script>alert(1)</script>"
  write("upgradecheck.config.mjs", `export default {
    settleMs: 15,
    scenarios: [{ name: "other" }, {
      name: ${JSON.stringify(name)},
      seed: page => page.evaluate(() => localStorage.history = '[{"id":1,"text":"do-not-print"}]'),
      collections: [{ key: "history", toKey: "ledger", toPath: "entries" }]
    }]
  }`)
  const args = ["--scenario", name, "--html", "reports/check.html"]
  const report = check(0, ...args, "--screenshots")
  assert.equal(report.scenarios.length, 1)
  assert.equal(report.scenarios[0].counts[0].target, "ledger.entries")
  assert.doesNotMatch(JSON.stringify(report), /base64|do-not-print/)
  const file = join(cwd, "reports/check.html")
  const html = readFileSync(file, "utf8")
  assert.equal(html.match(/data:image\/jpeg;base64,/g)?.length, 3)
  assert.doesNotMatch(html, /<script>|do-not-print/)
  assert.match(html, /&lt;script&gt;/)
  check(0, ...args)
  assert.doesNotMatch(readFileSync(file, "utf8"), /data:image/)
  assert.match(check(2, "--scenario", "typo").message, /Unknown scenario/)
  assert.match(check(2, "--screenshots").message, /requires --html/)
  assert.equal(run("--version").stdout.trim(), JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version)
})

test("an output path cannot replace the app's index.html", t => {
  const { write, cwd, check } = fixture(t)
  write("upgradecheck.config.mjs", `export default { settleMs: 10, scenarios: [{
    name: "theme", seed: page => page.evaluate(() => localStorage.theme = "dark")
  }] }`)
  const original = readFileSync(join(cwd, "index.html"), "utf8")
  assert.match(check(2, "--html", "index.html").message, /Refusing to overwrite/)
  assert.equal(readFileSync(join(cwd, "index.html"), "utf8"), original)
})
