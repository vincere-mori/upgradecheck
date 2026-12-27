import type { Page } from "playwright"

export interface Collection {
  key: string
  path?: string
  toKey?: string
  toPath?: string
  id?: string
  required?: string[]
}

export interface Scenario {
  name: string
  path?: string
  ready?: string
  seed?: (page: Page) => Promise<void>
  verify?: (page: Page) => Promise<void>
  collections?: Collection[]
  renameKeys?: Record<string, string>
  ignoreKeys?: string[]
}

export interface Config {
  install?: string | false
  build?: string | false
  outDir?: string
  timeoutMs?: number
  settleMs?: number
  scenarios: Scenario[]
}

export function defineConfig(config: Config): Config {
  return config
}
