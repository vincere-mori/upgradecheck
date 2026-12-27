#!/usr/bin/env node
import { parseArgs } from "node:util"
import { init, loadConfig } from "./config.js"
import { format } from "./report.js"
import { run } from "./run.js"

const usage = `Usage: upgradecheck --from <git-ref> [options]
       upgradecheck init

  --from <ref>     Previous Git revision, e.g. main or v1.4.2
  --to <ref>       Candidate revision (default: working tree)
  --config <file>  Scenario config (default: upgradecheck.config.ts, .mjs or .js)
  --json           Print a single JSON report
  --headed         Show Chromium
  -h, --help       Show this help

Exit codes: 0 passed, 1 upgrade failed, 2 invalid baseline or setup error.`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "string" }, to: { type: "string" }, config: { type: "string" },
      json: { type: "boolean" }, headed: { type: "boolean" }, help: { type: "boolean", short: "h" }
    }
  })
  if (values.help) return console.log(usage)
  if (positionals.length === 1 && positionals[0] === "init") return init()
  if (positionals.length || !values.from || values.to === "") throw new Error(usage)
  const config = await loadConfig(values.config)
  const report = await run(config, values.from, values.to, values.headed)
  console.log(values.json ? JSON.stringify(report, null, 2) : format(report))
  process.exitCode = { passed: 0, failed: 1, invalid: 2 }[report.status]
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error)
  if (process.argv.includes("--json")) console.log(JSON.stringify({ status: "error", message }))
  else console.error("UpgradeCheck: " + message)
  process.exitCode = 2
})
