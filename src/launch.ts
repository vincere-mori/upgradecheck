import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"

export async function launch(headed: boolean) {
  const headless = !headed
  try {
    return await chromium.launch({ headless })
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("Executable doesn't exist"))) throw error
  }

  for (const channel of ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ headless, channel })
    } catch {
      // try the next available browser
    }
  }

  console.error("UpgradeCheck: installing Chromium for Playwright...")
  const cli = fileURLToPath(new URL("./cli.js", import.meta.resolve("playwright/package.json")))
  const args = [cli, "install", "chromium"]
  if (headless) args.push("--only-shell")
  const result = spawnSync(process.execPath, args, {
    stdio: ["ignore", 2, 2], windowsHide: true, timeout: 300_000
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error("Could not install Chromium. Run npx playwright@1.60.0 install chromium")
  return chromium.launch({ headless })
}
