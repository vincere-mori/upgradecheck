import { createServer } from "node:http"
import { once } from "node:events"
import { extname, resolve } from "node:path"
import { readFile, realpath } from "node:fs/promises"
import { inside } from "./project.js"

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ico": "image/x-icon"
}

export async function serve() {
  let root = ""
  const server = createServer(async (req, res) => {
    try {
      if (!root || req.headers.host !== new URL(origin).host) throw new Error()
      const path = decodeURIComponent(new URL(req.url!, origin).pathname)
      if (path.includes("\\") || path.split("/").some(part => part.startsWith("."))) throw new Error()
      const fallback = req.headers.accept?.includes("text/html") && !extname(path)
      const file = await realpath(resolve(root, fallback || path === "/" ? "index.html" : "." + path))
      if (!inside(root, file)) throw new Error()
      const body = await readFile(file)
      res.writeHead(200, {
        "Content-Type": types[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store"
      })
      res.end(body)
    } catch {
      res.writeHead(req.url === "/favicon.ico" ? 204 : 404).end()
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Cannot bind local server")
  const origin = "http://127.0.0.1:" + address.port
  return {
    origin,
    use(folder: string) { root = folder },
    close() { server.close(); server.closeAllConnections() }
  }
}
