// render_html_pdf 冒烟：带样式 HTML（含 script 标签）→ 工具 → 验魔数/CSP 临时副本/非法分支
import { writeFile, readFile, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { makeRenderHtmlPdfTool } from "../src/html-pdf-tool.ts";
import { OUTPUT_DIR } from "../src/report-tools.ts";

let failed = 0;
function check(name, cond, detail = "") {
	console.log((cond ? "PASS" : "FAIL") + " - " + name + (cond || !detail ? "" : `  [ ${String(detail).slice(0, 160)} ]`));
	if (!cond) failed++;
}
const tool = makeRenderHtmlPdfTool("dev@local");

// 故意带一个 script 标签：验证打印走"注入 CSP 的临时副本"，源文件不被改动
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{font-family:"Microsoft YaHei";background:#f4f5f7;margin:0;padding:24px}
.card{background:#fff;border-radius:12px;box-shadow:0 2px 8px rgba(0,0,0,.12);padding:20px;margin-bottom:16px;max-width:640px}
h1{color:#a2492f}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:8px}
</style></head><body>
<div class="card"><h1>冒烟测试报告</h1><script>document.title='should-not-run'</script></div>
<div class="card"><table><tr><th>项</th><th>值</th></tr><tr><td>圆角/阴影/渐变</td><td>应完整保留</td></table></div>
</body></html>`;

// 1) outputs 产物输入（generate_report 路径）
const name = `smoke-htmlpdf-${Date.now().toString(36)}.html`;
await writeFile(join(OUTPUT_DIR, name), html, "utf8");
const ok = await tool.execute("t1", { fileUrl: `/api/files/${name}` });
const url = ok.content[0].text.match(/\/api\/files\/([\w.-]+\.pdf)/)?.[1];
check("outputs 输入转换成功", !ok.isError && !!url, ok.content[0].text);
if (url) {
	const head = (await readFile(join(OUTPUT_DIR, url))).subarray(0, 5).toString("ascii");
	check("产物 %PDF- 魔数", head === "%PDF-");
}
check("源文件未被注入 CSP（打印用的是临时副本）", !(await readFile(join(OUTPUT_DIR, name), "utf8")).includes("Content-Security-Policy"));

// 2) workspace 手写 HTML 输入（本用户）
const wsRel = "workspace/dev@local/smoke-htmlpdf.html";
await mkdir(join(process.cwd(), "workspace/dev@local"), { recursive: true });
await writeFile(join(process.cwd(), wsRel), html, "utf8");
const ok2 = await tool.execute("t2", { fileUrl: wsRel });
check("workspace 本用户输入转换成功", !ok2.isError, ok2.content[0].text);

// 3) 非法分支
const bad = await tool.execute("t3", { fileUrl: "../package.json" });
check("非法路径被拒", bad.isError === true, bad.content[0].text.slice(0, 60));
const miss = await tool.execute("t4", { fileUrl: "/api/files/nope-404.html" });
check("不存在文件被拒", miss.isError === true, miss.content[0].text.slice(0, 60));
const alien = await tool.execute("t5", { fileUrl: "workspace/other@local/x.html" });
check("他人 workspace 被拒", alien.isError === true, alien.content[0].text.slice(0, 60));

// 清理
await rm(join(OUTPUT_DIR, name), { force: true });
if (url) await rm(join(OUTPUT_DIR, url), { force: true });
const m2 = ok2.content[0].text.match(/\/api\/files\/([\w.-]+\.pdf)/)?.[1];
if (m2) await rm(join(OUTPUT_DIR, m2), { force: true });
await rm(join(process.cwd(), wsRel), { force: true });
console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
