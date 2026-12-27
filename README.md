<div align="center">

# UpgradeCheck

### Will your users still have their data after the next release?

Run the old app, add data through the UI, then open the new build with the same localStorage and IndexedDB.

[![npm](https://img.shields.io/npm/v/upgradecheck?color=bb403a)](https://www.npmjs.com/package/upgradecheck)
[![Tests](https://github.com/vincere-mori/upgradecheck/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/vincere-mori/upgradecheck/actions/workflows/test.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22.18%2B-397b49)](https://nodejs.org/)
[![Playwright](https://img.shields.io/badge/Playwright-Chromium-3563a4)](https://playwright.dev/)
[![License](https://img.shields.io/badge/license-MIT-23866e)](LICENSE)

**English** / [Русский](README.ru.md)

[Quick start](#quick-start) / [Run the demo](#run-the-demo) / [Scenarios](#write-a-scenario) / [CI and agents](#ci-and-agents)

<img src="assets/demo.svg" width="860" alt="A Zustand migration loses all 127 transactions. After the fix, 127 of 127 survive.">

<sub>Two runs of the React + Zustand example. Same 127 expenses, different migration.</sub>

</div>

## Quick start

From the root of your app's Git repository, with Node.js 22.18+ and Git installed, run

```sh
npx upgradecheck --from main
```

Use the branch, tag or commit your users are running. UpgradeCheck compares it with your working tree, including uncommitted edits. It builds both versions in temporary directories and leaves your checkout alone.

**First visit saves nothing?** An empty baseline gives exit code `2`. Run `npx upgradecheck init`, edit the generated `upgradecheck.config.mjs` to create data in the old UI, then run the check again.

## Run the demo

You add categories to an expense tracker. New expenses save just fine. Someone who updated from 1.4.2 opens the app and sees an empty list.

```sh
git clone https://github.com/vincere-mori/upgradecheck.git
cd upgradecheck
npm ci
npm run demo
```

The [demo](scripts/demo.mjs) creates a temporary repo and imports 127 amounts through the [expense tracker](examples/expenses). The first migration discards the old array. The second keeps every row and adds the new field.

```diff
- migrate: () => ({ transactions: [] })
+ migrate: state => ({
+   transactions: state.transactions.map(row => ({
+     ...row,
+     categoryId: "uncategorized"
+   }))
+ })
```

The first check must fail with `127 >> 0`. The second must pass with `127 >> 127` and show the new category after a reload. The demo checks both outcomes.

## What it catches

| Change | What the report tells you |
| --- | --- |
| A store resets on startup | Which key or IndexedDB store disappeared and how many records were lost |
| A row gets replaced | Which collection lost an ID, even if the count stayed at 127 |
| A migration skips a field | How many rows are missing a required value such as `categoryId` |
| An amount changes | The affected path, for example `expenses.transactions[].amount` |
| The UI breaks | Page errors, console errors, local HTTP errors, crashes or a blank screen |
| Data survives only in memory | What changed after the next reload |

## Write a scenario

A short version of the [demo scenario](examples/expenses/upgradecheck.config.mjs) uses just two expenses. Replace the selectors and storage names with your own.

```js
export default {
  scenarios: [{
    name: "expense history",
    ready: "h1",

    async seed(page) {
      await page.getByLabel("Amounts").fill("90\n120")
      await page.getByRole("button", { name: "Import" }).click()
      await page.getByText("2 transactions").waitFor()
    },

    collections: [{
      key: "expenses",
      path: "transactions",
      id: "id",
      required: ["categoryId"]
    }],

    async verify(page) {
      await page.getByText("2 transactions").waitFor()
      await page.getByText("120 / uncategorized", { exact: true }).waitFor()
    }
  }]
}
```

1. **Old build.** Playwright opens a clean browser context, waits for `ready`, runs `seed` and takes a storage snapshot.
2. **New build.** A fresh context receives that snapshot before any app code runs, at the same origin. UpgradeCheck compares stored data on load and again after a reload.
3. **UI check.** `verify` runs after the reload. Throw an error or use a Playwright locator that waits for the expected result.

Each scenario starts with its own browser state. The config comes from your current checkout, so the old revision doesn't need to know about UpgradeCheck.

<details>
<summary><b>How records match</b></summary>

- UpgradeCheck compares existing localStorage keys, fields and values. New fields are allowed. Zustand persist's `state` is unwrapped, so a version bump alone passes.
- `collections` adds rules for localStorage arrays. Omit `path` for an array at the root. A configured array must contain records before the upgrade.
- Use `id` for a stable string or numeric identifier. Otherwise the check uses unique `id` fields when available, then falls back to array position.
- `required` applies to the new build. Missing and null values fail. A value of `0` is valid.
- `ignoreKeys: ["lastSeen"]` excludes a volatile localStorage key. An intentional rename still looks like a removal. Check the new representation explicitly in `verify`.

</details>

## Moving stored data

A new key is safe only if the old records reach it. When you move the array from `expenses.transactions` to `ledger.entries`, add the mapping to the scenario that seeds the old app.

```js
{
  name: "move expenses",
  renameKeys: { settings: "preferences" },
  collections: [{
    key: "expenses",
    path: "transactions",
    toKey: "ledger",
    toPath: "entries",
    id: "id",
    required: ["categoryId"]
  }]
}
```

Use `renameKeys` for a whole localStorage key. Use `toKey` and `toPath` for one collection. Set `toPath: ""` for a root array. The check reads the destination even if the source still exists. Other properties on the old object are still checked. Zustand paths are relative to `state`.

## HTML report

```sh
npx upgradecheck --from main --scenario "expense history" --html .upgradecheck/report.html --screenshots
```

Open the file directly, even offline. Click a screenshot to enlarge it. Omit `--scenario` to run all scenarios, or combine `--html` with `--json` for a separate machine-readable report. Images are embedded only with `--screenshots` and can include visible user data.

<img src="https://raw.githubusercontent.com/vincere-mori/upgradecheck/main/assets/report.png" width="860" alt="HTML report comparing the previous build, first open and reload">

Try `npm run demo -- --html` in this repository to generate `.upgradecheck/broken.html` and `.upgradecheck/fixed.html`. Check the installed CLI with `npx upgradecheck --version`.

## CI and agents

```sh
npx upgradecheck --from main --headed
npx upgradecheck --from v1.4.2 --to HEAD
npx upgradecheck --from origin/main --to HEAD --json > upgrade.json
```

Fetch both refs in CI. With GitHub Actions, set `fetch-depth: 0` on the checkout step. Use `--to HEAD` to test committed files only.

| Exit | Meaning |
| :---: | --- |
| `0` | Every scenario passed |
| `1` | The updated app failed a check |
| `2` | Setup failed or the old version couldn't produce a valid baseline |

`--json` writes the report to stdout. For example, the first entry in `scenarios[0].counts` in the broken demo is

```json
{
  "storage": "localStorage",
  "name": "expenses.transactions",
  "before": 127,
  "after": 0
}
```

Give a coding agent the report and a specific task.

> Reproduce the failing scenario. Check the source hints against the actual migration. Preserve the original IDs and amounts, add the missing category, then rerun the same check. Leave the scenario unchanged.

`sources` lists up to three matching lines added in the JS or TS diff. Treat each as a lead. The full storage snapshot stays in memory. App errors and custom messages can still contain data.

## Build and browser settings

<details>
<summary><b>Static sites, React builds and custom commands</b></summary>

Supports static sites and SPAs with an `index.html`. Each revision gets its own dependency install and build. Only run trusted code.

| Config | Default |
| --- | --- |
| `install` | `npm ci` with an npm lockfile, otherwise `npm install` when dependencies are declared |
| `build` | `npm run build` if the script exists |
| `outDir` | `dist` or `build`, or the project root without a build step |
| `timeoutMs` | 8000 for a locator or scenario callback |
| `settleMs` | 250 after load and after seeding |

Set `install` or `build` to a command string or `false`. Use `path` on a scenario to open a route such as `/expenses`. Set `ready` to a selector that appears after hydration.

Config lookup order is `upgradecheck.config.ts`, `.mjs`, `.js`. Use `--config <file>` for another path. Install locally with `npm install -D upgradecheck` to use `import { defineConfig } from "upgradecheck"`.

The CLI tries Playwright Chromium, Chrome and Edge. If none is available, it downloads Chromium to Playwright's cache. Use `--headed` to watch the run.

</details>

<details>
<summary><b>Docker</b></summary>

Build the image and run the demo in the UpgradeCheck checkout.

```sh
docker build -t upgradecheck:local .
npm run demo -- --docker
```

Then run this from the app's Git root.

```sh
docker run --rm --init --shm-size=1g --mount "type=bind,source=$PWD,target=/app,readonly" upgradecheck:local --from main
```

The repository is mounted read-only. Use a self-contained config with `export default` if the dependencies of your config are unavailable inside the container.

</details>

<details>
<summary><b>Scope and limitations</b></summary>

- Only the app origin's localStorage and IndexedDB are carried over. Cookies, sessionStorage, service workers, server databases and SSR are outside the check.
- A visible page can still show the wrong data. Verify an actual user action or value in the UI, especially for complex IndexedDB values.
- The working copy includes new files that Git doesn't ignore. Ignored local files such as `.env` are excluded. Use a standalone Git checkout without submodules or symlinks.

</details>

## Development

Run `npm ci` and `npm test` for the TypeScript build, storage tests and Chromium checks. Use `npm run demo` to exercise both migrations. For a bug report, include a minimal scenario, the expected result and a redacted report.

[MIT license](LICENSE)
