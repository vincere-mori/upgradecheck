import { execFileSync } from "node:child_process"
import type { Issue, Count } from "./storage.js"

export type Revision = { ref: string; commit: string; version: string | null }
export type Result = {
  name: string
  status: "passed" | "failed" | "invalid"
  counts: Count[]
  issues: Issue[]
  sources: string[]
}

export type Report = {
  previous: Revision
  current: Revision
  status: Result["status"]
  scenarios: Result[]
}

export function changedLines(from: string, to?: string) {
  const args = ["diff", "--no-ext-diff", "--no-color", "-U0", from, ...(to ? [to] : []),
    "--", "*.js", "*.jsx", "*.mjs", "*.ts", "*.tsx"]
  const lines: { file: string; line: number; text: string }[] = []
  let file = ""
  let line = 0
  try {
    const patch = execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
    })
    for (const row of patch.split("\n")) {
      if (row.startsWith("+++ b/")) file = row.slice(6)
      else if (row.startsWith("@@")) line = Number(row.match(/\+(\d+)/)?.[1])
      else if (row.startsWith("+") && file && line) {
        if (!file.includes("upgradecheck.config.") && row.length < 1000)
          lines.push({ file, line, text: row.slice(1) })
        line++
      }
    }
  } catch {
    return []
  }
  return lines
}

export function hints(lines: ReturnType<typeof changedLines>, issues: Issue[]) {
  const words = new Set(issues.flatMap(issue => [issue.key, issue.field]).filter(word => !!word && word.length > 2))
  if (!words.size) return []
  return lines.map(row => ({
    source: row.file + ":" + row.line,
    score: [...words].filter(word => row.text.includes(word!)).length +
      (/\b(migrate|persist|localStorage|indexedDB)\b/.test(row.text) ? 0.5 : 0)
  })).filter(row => row.score >= 1).sort((a, b) => b.score - a.score)
    .slice(0, 3).map(row => row.source)
}

function label(revision: Revision) {
  return (revision.version ? revision.version + " " : "") +
    "(" + revision.ref + ", " + revision.commit.slice(0, 8) + ")"
}

export function format(report: Report) {
  const output = ["Upgrade check " + report.status, "Previous: " + label(report.previous),
    "Current:  " + label(report.current)]
  for (const result of report.scenarios) {
    output.push("", "[" + result.status.toUpperCase() + "] " + result.name)
    for (const c of result.counts)
      output.push("  " + c.storage + " " + c.name + (c.target ? " >> " + c.target : "") + ": " + c.before + " >> " + c.after)
    for (const issue of result.issues) output.push("  [" + issue.code + "] " + issue.message)
    for (const source of result.sources) output.push("  Source hint: " + source)
  }
  return output.join("\n")
}
