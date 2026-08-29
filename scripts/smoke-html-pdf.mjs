// render_html_pdf 冒烟：造带样式 HTML → 调工具 → 验产物魔数/大小/非法分支
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderHtmlPdfTool } from "../src/html-pdf-tool.ts";
import { OUTPUT_DIR } from "../src/report-tools.ts";

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{font-family:"Microsoft YaHei";background:#f4f5f7;margin:0;padding:24px}
.card{background:#fff;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,.12);padding:20px;margin-bottom:16px;max-width:640px}
h1{color:#a2492f}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:8px}
.bar{background:linear-gradient(90deg,#c9a24b,#a2492f);color:#fff;border-radius:6px;padding:6px 12px}
@media print{.card{break-inside:avoid}}
</style></head><body>
<div class="card"><h1>冒烟测试报告</h1><div class="bar">样式保真检查条</div></div>
<div class="card"><table><tr><th>项</th><th>值</th></tr><tr><td>圆角/阴影/渐变</td><td>应完整保留</td></tr></table></div>
</body></html>`;
const name = `smoke-htmlpdf-${Date.now().toString(36)}.html`;
await writeFile(join(OUTPUT_DIR, name), html, "utf8");

// 1) 正常分支
const ok = await renderHtmlPdfTool.execute("t1", { fileUrl: `/api/files/${name}` });
console.log("[正常] isError:", ok.isError ?? false, "|", ok.content[0].text.slice(0, 120));

const pdfName = name.replace(/\.html$/, ".pdf");
const head = (await readFile(join(OUTPUT_DIR, pdfName))).subarray(0, 5).toString("ascii");
console.log("[产物] 魔数:", head, head === "%PDF-" ? "✓" : "✗");

// 2) 非法地址
const bad = await renderHtmlPdfTool.execute("t2", { fileUrl: "../package.json" });
console.log("[非法路径] isError:", bad.isError ?? false, "|", bad.content[0].text.slice(0, 60));

// 3) 不存在文件
const miss = await renderHtmlPdfTool.execute("t3", { fileUrl: "/api/files/nope-404.html" });
console.log("[不存在] isError:", miss.isError ?? false, "|", miss.content[0].text.slice(0, 60));
