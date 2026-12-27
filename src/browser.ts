import type { Browser, Page } from "playwright"
import type { Config, Scenario } from "./index.js"
import type { Issue, State } from "./storage.js"

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 400)
}

async function invoke(hook: (page: Page) => Promise<void>, page: Page, timeout: number) {
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      hook(page),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Scenario timed out after " + timeout + " ms")), timeout)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function visit(browser: Browser, origin: string, config: Config, scenario: Scenario, previous?: State, screenshots = false) {
  const url = new URL(scenario.path ?? "/", origin)
  if (url.origin !== origin) throw new Error("Scenario paths must stay on the local server")
  const timeout = config.timeoutMs ?? 8000
  const context = await browser.newContext({ storageState: previous, serviceWorkers: "block" })
  const issues: Issue[] = []
  function add(code: string, text: string) {
    if (issues.length < 20 && !issues.some(issue => issue.code === code && issue.message === text))
      issues.push({ code, message: text })
  }

  try {
    context.setDefaultTimeout(timeout)
    const page = await context.newPage()
    page.on("pageerror", error => add("page-error", message(error)))
    page.on("crash", () => add("crash", "Page crashed"))
    page.on("console", msg => {
      if (msg.type() === "error") add("console-error", message(msg.text()))
    })
    page.on("response", response => {
      const url = new URL(response.url())
      if (url.origin === origin && response.status() >= 400)
        add("http-error", "HTTP " + response.status() + " " + url.pathname)
    })

    async function ready() {
      if (scenario.ready) await page.locator(scenario.ready).first().waitFor({ state: "visible" })
      await page.waitForTimeout(config.settleMs ?? 250)
      if (new URL(page.url()).origin !== origin) throw new Error("App left the local origin")
      const visible = await page.evaluate(() => {
        const root = document.querySelector("#root, #app, #__next") ?? document.body
        function shown(node: Element) {
          return node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
            && node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0
        }
        if (shown(root) && (root as HTMLElement).innerText.trim()) return true
        return [...root.querySelectorAll("img, svg, canvas, video, input, button, textarea, select, iframe")].some(shown)
      })
      if (!visible) add("blank-screen", "The app has no visible content")
    }

    async function capture(): Promise<State> {
      const state = await context.storageState({ indexedDB: true })
      return { cookies: [], origins: state.origins.filter(item => item.origin === origin) }
    }

    let stage = "open"
    let screen: string | undefined
    let reloadScreen: string | undefined
    async function screenshot() {
      if (!screenshots || page.isClosed() || !page.url().startsWith(origin + "/")) return
      const image = await page.screenshot({ type: "jpeg", quality: 82, timeout: 3000 }).catch(() => undefined)
      return image?.toString("base64")
    }
    let state: State | undefined
    let reloaded: State | undefined
    try {
      await page.goto(url.href, { waitUntil: "load" })
      await ready()
      if (!previous && scenario.seed) {
        stage = "seed"
        await invoke(scenario.seed, page, timeout)
        await page.waitForTimeout(config.settleMs ?? 250)
      }
      stage = "capture"
      state = await capture()
      screen = await screenshot()
      if (previous) {
        stage = "reload"
        await page.reload({ waitUntil: "load" })
        await ready()
        reloaded = await capture()
        reloadScreen = await screenshot()
        if (scenario.verify) {
          stage = "verify"
          await invoke(scenario.verify, page, timeout)
        }
      }
    } catch (error) {
      add(stage + "-error", message(error))
      if (stage === "reload") reloadScreen ??= await screenshot()
      else screen ??= await screenshot()
      if (stage !== "capture" && !page.isClosed() && page.url().startsWith(origin + "/"))
        state ??= await capture()
    }
    return { issues, state, reloaded, screen, reloadScreen }
  } finally {
    await context.close()
  }
}
