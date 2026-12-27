import { mkdir, lstat, writeFile, readFile } from "node:fs/promises"
import { dirname } from "node:path"
import type { Report, Result, Revision } from "./report.js"

export type Screens = { before?: string; after?: string; reload?: string }

const marker = "<!doctype html>\n<!-- upgradecheck report -->"
const clean = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

function revision(value: Revision) {
  return `<strong>${clean(value.version || value.ref)}</strong>
    ${value.version ? clean(value.ref) : ""} <code>${clean(value.commit.slice(0, 8))}</code>`
}

function scenario(result: Result, shots?: Screens) {
  const rows = result.counts.map(c => {
    const delta = c.after - c.before
    return `<tr><td><small>${c.storage}</small><code>${clean(c.name).replaceAll(".", ".<wbr>")}</code>
      ${c.target ? `<br><code>&gt;&gt; ${clean(c.target).replaceAll(".", ".<wbr>")}</code>` : ""}</td>
      <td>${c.before}</td><td>${c.after}</td>
      <td class="${delta < 0 ? "failed" : ""}">${delta > 0 ? "+" : ""}${delta}</td></tr>`
  }).join("")
  const issues = result.issues.map(issue => `<li><code>${clean(issue.code)}</code> ${clean(issue.message)}</li>`).join("")
  const files = result.sources.map(path => `<code>${clean(path)}</code>`).join(" ")
  const pictures = [
    ["Previous build", shots?.before], ["First open", shots?.after], ["After reload", shots?.reload]
  ].filter(([, image]) => image).map(([label, image]) =>
    `<figure><label><input type="checkbox" aria-label="Enlarge ${label} screenshot">
      <span>${label}</span><img alt="${label}" src="data:image/jpeg;base64,${image}"></label></figure>`).join("")
  return `<article class="${result.status}">
    <h2>${clean(result.name)} <span>${result.status}</span></h2>
    ${rows ? `<table><thead><tr><th>Collection</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
    ${issues ? `<ul>${issues}</ul>` : ""}
    ${files ? `<p>Source hints &nbsp;${files}</p>` : ""}
    ${pictures ? `<div class="shots">${pictures}</div>` : ""}
  </article>`
}

const css = `
*{box-sizing:border-box}
body{margin:0;background:#f3f6f8;color:#172135;font:16px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
main{max-width:1120px;margin:auto;padding:38px 32px}
header,.meta,h2,.brand{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
header,h2{justify-content:space-between}
header{font-size:14px;color:#596579;border-bottom:1px solid #d6dee4;padding-bottom:18px}
.brand{font-size:18px;color:#172135;letter-spacing:-.5px}
h1{font-size:clamp(32px,4vw,46px);line-height:1.2;letter-spacing:-1.5px;margin:32px 0 14px}
.meta{color:#556479;gap:10px;font-size:14px}
.meta strong{font-size:16px;color:#172135}
code,td:not(:first-child){font:14px/1.55 ui-monospace,Consolas,monospace}
code{background:#eff2f6;color:#344862;padding:2px 6px;border-radius:5px}
.meta code{background:#e3e9ef}
article{margin-top:26px;padding:24px 28px;background:white;border-radius:16px;box-shadow:0 1px 3px #10253b0c;border:1px solid #dce3ea}
h2{margin:0;font-size:22px;letter-spacing:-.5px}
.passed{--ink:#116448;--tint:#dcf6ea}
.failed{--ink:#ae263e;--tint:#ffedf0}
.invalid{--ink:#844809;--tint:#fff0d6}
h2 span{font-size:13px;letter-spacing:.2px;border-radius:20px;background:var(--tint);color:var(--ink);padding:4px 13px;text-transform:capitalize}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin:20px 0 6px}
th,td{padding:10px;text-align:right;border-bottom:1px solid #e2e8ee}
th{color:#526277;font-size:13px;font-weight:600;background:#f5f7f9}
th:first-child,td:first-child{text-align:left;width:49%}
td:not(:first-child){font-size:18px;font-weight:bold}
td.failed{color:var(--ink)}
td code{background:none;padding:0}
small{display:block;color:#526277;font-size:12px}
ul{list-style:none;padding:0;margin:20px 0 0}
li{display:flex;gap:12px;margin:7px 0;align-items:baseline;font-size:15px}
li code{background:var(--tint);color:var(--ink);min-width:130px;font-size:13px}
p,figure span{font-size:14px;color:#556479}
.shots{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));margin-top:20px}
figure{margin:0;min-width:0}
figure label{cursor:zoom-in;display:block;position:relative}
figure input{position:absolute;opacity:0;width:1px;height:1px}
figure input:focus-visible~img{outline:3px solid #027d71;outline-offset:3px}
figure span{display:flex;justify-content:space-between;font-weight:600;margin-bottom:8px}
figure span:after{content:"Zoom";font-weight:500;color:#116855}
figure:has(:checked){grid-column:1/-1}
figure:has(:checked) label{cursor:zoom-out}
figure input:checked+span:after{content:"Collapse"}
@media(max-width:620px){figure:has(:checked) label{overflow-x:auto}figure input:checked~img{width:900px}}
img{display:block;width:100%;height:auto;border:1px solid #dce3ea;border-radius:8px}
@media(max-width:620px){main{padding:20px 12px}article{padding:16px 12px}th,td{padding:8px 2px}th{font-size:11px}th:first-child,td:first-child{width:41%}td code{font-size:12px}li{display:block}li code{display:block;width:fit-content;margin-bottom:4px}h2{font-size:18px}.meta{gap:6px}header{gap:8px}}
@media print{body{background:white}main{padding:0}article{break-inside:avoid;box-shadow:none}}
`

export async function saveHtml(file: string, report: Report, screens?: Map<string, Screens>) {
  const info = await lstat(file).catch(error => {
    if (error.code !== "ENOENT") throw error
    return undefined
  })
  if (info && (!info.isFile() || info.nlink > 1 || !(await readFile(file, "utf8")).startsWith(marker)))
    throw new Error("Refusing to overwrite a file that is not an UpgradeCheck report: " + file)
  const title = { passed: "Upgrade passed", failed: "Upgrade failed", invalid: "Invalid baseline" }[report.status]
  const passed = report.scenarios.filter(s => s.status === "passed").length
  const html = `${marker}
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'">
<title>${title} | UpgradeCheck</title>
<style>${css}</style>
</head>
<body>
<main>
<header><strong class="brand"><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="7" fill="#103a40"/><path d="m7 14 5 5 9-10" fill="none" stroke="#79efc6" stroke-linecap="round" stroke-linejoin="round" stroke-width="3"/></svg> UpgradeCheck</strong>
<span>${passed} of ${report.scenarios.length} scenario${report.scenarios.length === 1 ? "" : "s"} passed</span></header>
<h1>${title}</h1>
<div class="meta"><span>${revision(report.previous)}</span> &gt;&gt; <span>${revision(report.current)}</span></div>
${report.scenarios.map(result => scenario(result, screens?.get(result.name))).join("\n")}
</main>
</body>
</html>`
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, html, { flag: info ? "w" : "wx", mode: 0o600 })
}
