import { execFileSync, spawn } from "node:child_process"
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import type { Config } from "./index.js"

function git(args: string[], env = process.env) {
  return execFileSync("git", args, {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env, stdio: ["ignore", "pipe", "pipe"]
  })
}

export function snapshot(dir: string, ref?: string) {
  if (git(["rev-parse", "--show-prefix"]).trim())
    throw new Error("Run upgradecheck at the root of the Git repository")
  mkdirSync(dir)
  const hash = git(["rev-parse", "--verify", "--end-of-options", (ref ?? "HEAD") + "^{commit}"]).trim()
  if (ref) {
    const env = { ...process.env, GIT_INDEX_FILE: dir + ".index" }
    git(["read-tree", hash], env)
    git(["checkout-index", "--all", "--prefix=" + dir.replaceAll("\\", "/") + "/"], env)
  } else {
    const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"])
    for (const file of files.split("\0")) {
      if (!file || /(^|\/)(node_modules|\.upgradecheck)\//.test(file)) continue
      const stat = lstatSync(file, { throwIfNoEntry: false })
      if (!stat) continue
      if (!stat.isFile() || !inside(process.cwd(), realpathSync(file)))
        throw new Error("Unsupported link or submodule: " + file)
      const target = join(dir, file)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(file, target)
    }
  }

  const manifest = join(dir, "package.json")
  const pkg = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {}
  const revision = { ref: ref ?? "working tree", commit: hash, version: pkg.version ?? null }
  return { dir, revision, pkg }
}

export function inside(root: string, file: string) {
  const path = relative(root, file)
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path)
}

async function command(cwd: string, cmd: string) {
  await new Promise<void>((done, reject) => {
    const child = spawn(cmd, {
      cwd, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, INIT_CWD: cwd, npm_config_fund: "false", npm_config_audit: "false" }
    })
    let log = ""
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", chunk => { log = (log + chunk).slice(-3000) })
    child.once("error", reject)
    child.once("close", code => code === 0 ? done() : reject(new Error(cmd + " failed\n" + log.trim())))
  })
}

export async function build(project: ReturnType<typeof snapshot>, config: Config) {
  const { dir, pkg } = project
  const hasLock = existsSync(join(dir, "package-lock.json")) || existsSync(join(dir, "npm-shrinkwrap.json"))
  const install = config.install ?? (hasLock ? "npm ci --prefer-offline" :
    pkg.dependencies || pkg.devDependencies ? "npm install --prefer-offline" : false)
  const compile = config.build ?? (pkg.scripts?.build ? "npm run build" : false)
  if (install) await command(dir, install)
  if (compile) await command(dir, compile)
  const out = config.outDir ?? (compile ? (existsSync(join(dir, "dist/index.html")) ? "dist" : "build") : ".")
  const folder = resolve(dir, out)
  if (!existsSync(join(folder, "index.html")) || !inside(realpathSync(dir), realpathSync(folder)))
    throw new Error("Missing index.html in the build. Set build and outDir in upgradecheck.config.mjs")
  return realpathSync(folder)
}
