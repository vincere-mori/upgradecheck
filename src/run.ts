import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Browser } from "playwright"
import { visit } from "./browser.js"
import { launch } from "./launch.js"
import type { Config } from "./index.js"
import { build, snapshot } from "./project.js"
import { changedLines, hints, type Report, type Result } from "./report.js"
import { serve } from "./server.js"
import { compare, readStorage, validateSeed } from "./storage.js"
import type { Screens } from "./html.js"

export async function run(config: Config, from: string, to?: string, headed = false, screens?: Map<string, Screens>): Promise<Report> {
  const temp = await mkdtemp(join(tmpdir(), "upgradecheck-"))
  let server: Awaited<ReturnType<typeof serve>> | undefined
  let browser: Browser | undefined
  try {
    const old = snapshot(join(temp, "before"), from)
    const current = snapshot(join(temp, "after"), to)
    const lines = changedLines(old.revision.commit, to ? current.revision.commit : undefined)
    const oldRoot = await build(old, config)
    let newRoot: string | undefined
    server = await serve()
    browser = await launch(headed)
    const scenarios: Result[] = []

    for (const scenario of config.scenarios) {
      server.use(oldRoot)
      const seed = await visit(browser, server.origin, config, scenario, undefined, !!screens)
      screens?.set(scenario.name, { before: seed.screen })
      const before = seed.state && readStorage(seed.state, scenario)
      if (!seed.issues.length && before) seed.issues.push(...validateSeed(before, scenario))
      if (!seed.state || !before || seed.issues.length) {
        scenarios.push({ name: scenario.name, status: "invalid", counts: [], sources: [],
          issues: seed.issues.length ? seed.issues : [{ code: "snapshot-error", message: "Missing baseline snapshot" }] })
        continue
      }

      newRoot ??= await build(current, config)
      server.use(newRoot)
      const result = await visit(browser, server.origin, config, scenario, seed.state, !!screens)
      screens?.set(scenario.name, { before: seed.screen, after: result.screen, reload: result.reloadScreen })
      const issues = result.issues
      let counts: Result["counts"] = []
      if (result.state) {
        const first = compare(before, readStorage(result.state, scenario), scenario)
        counts = first.counts
        issues.push(...first.issues)
        if (result.reloaded) {
          const reload = compare(before, readStorage(result.reloaded, scenario), scenario)
          for (const issue of reload.issues) {
            if (!issues.some(item => item.message === issue.message))
              issues.push({ ...issue, message: "After reload: " + issue.message })
          }
          if (reload.issues.length) counts = reload.counts
        }
      } else if (!issues.length) issues.push({ code: "snapshot-error", message: "Missing current snapshot" })
      scenarios.push({ name: scenario.name, status: issues.length ? "failed" : "passed",
        counts, issues, sources: hints(lines, issues) })
    }
    const status = scenarios.some(s => s.status === "invalid") ? "invalid" :
      scenarios.some(s => s.status === "failed") ? "failed" : "passed"
    return { previous: old.revision, current: current.revision, status, scenarios }
  } finally {
    server?.close()
    try {
      await browser?.close()
    } finally {
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
    }
  }
}
