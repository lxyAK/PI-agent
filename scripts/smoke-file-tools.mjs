/**
 * 受限 write/edit/read/grep/find/ls 工具围栏冒烟：
 *   写=allow-list 矩阵；读=项目根边界+deny-list 矩阵；find 剪枝不泄露敏感目录。
 * 运行：npx tsx scripts/smoke-file-tools.mjs（直接调 ToolDefinition.execute；越界以抛错/报错为拒）
 */
import { readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeFileTools } from "../src/file-tools.ts";

const ROOT = join(process.cwd());
const email = "dev@local";
const { writeTool, editTool, readTool, grepTool, findTool, lsTool } = makeFileTools(email);

let failed = 0;
function check(name, cond, detail = "") {
	console.log((cond ? "PASS" : "FAIL") + " - " + name + (cond || !detail ? "" : `  [ ${String(detail).slice(0, 180)} ]`));
	if (!cond) failed++;
}

async function tryWrite(path, content) {
	try {
		const r = await writeTool.execute("t", { path, content });
		return { ok: !r.isError, text: r.content?.[0]?.text ?? "" };
	} catch (e) {
		return { ok: false, text: e instanceof Error ? e.message : String(e) };
	}
}
async function tryEdit(path, edits) {
	try {
		const r = await editTool.execute("t", { path, edits });
		return { ok: !r.isError, text: r.content?.map((c) => c.text ?? "").join(" ").slice(0, 200) };
	} catch (e) {
		return { ok: false, text: e instanceof Error ? e.message : String(e) };
	}
}
async function tryRead(path) {
	try {
		const r = await readTool.execute("t", { path });
		return { ok: !r.isError, text: r.content?.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("").slice(0, 120) };
	} catch (e) {
		return { ok: false, text: e instanceof Error ? e.message : String(e) };
	}
}
async function tryLs(path) {
	try {
		const r = await lsTool.execute("t", { path });
		return { ok: !r.isError, text: r.content?.map((c) => c.text ?? "").join(" ").slice(0, 120) };
	} catch (e) {
		return { ok: false, text: e instanceof Error ? e.message : String(e) };
	}
}
async function tryGrep(path, pattern = "test") {
	try {
		const r = await grepTool.execute("t", { pattern, path });
		return { ok: !r.isError, text: r.content?.map((c) => c.text ?? "").join(" ").slice(0, 160) };
	} catch (e) {
		return { ok: false, text: e instanceof Error ? e.message : String(e) };
	}
}
async function tryFind(pattern, path) {
	try {
		const r = await findTool.execute("t", { pattern, ...(path ? { path } : {}) });
		return { ok: !r.isError, text: r.content?.map((c) => c.text ?? "").join(" ").slice(0, 300) };
	} catch (e) {
		return { ok: false, text: e instanceof Error ? e.message : String(e) };
	}
}

await mkdir(join(ROOT, "uploads", email), { recursive: true });

// ---- 允许区 ----
{
	const r = await tryWrite("workspace/dev@local/smoke/a.md", "# 草稿\n第一行内容\n");
	check("write 允许：workspace 工作区（父目录自动创建）", r.ok, r.text);
	check("write 内容落盘可读回", r.ok && (await readFile(join(ROOT, "workspace/dev@local/smoke/a.md"), "utf8")).includes("第一行内容"));
}
{
	const r = await tryWrite("uploads/dev@local/smoke.txt", "x");
	check("write 允许：自己的 uploads 附件目录", r.ok, r.text);
}
{
	const r = await tryWrite(join(ROOT, "workspace", "dev@local", "smoke", "abs.md"), "绝对路径也过");
	check("write 允许：围栏内绝对路径", r.ok, r.text);
}

// ---- 拒绝区（每条都必须被挡且报错可读） ----
const denies = [
	[".env（密钥）", ".env"],
	["src/ 服务器代码", "src/04-web-server.ts"],
	["其他用户目录", "uploads/other@local/x.txt"],
	["他人工作区", "workspace/other@local/x.txt"],
	["outputs 产物目录（跨用户覆盖面，仅生成类工具可写）", "outputs/agent-write.html"],
	["项目根外 ../", "../outside.txt"],
	["系统路径绝对路径", "C:/Windows/evil.txt"],
	["会话目录", ".pi-sessions/dev@local/x.json"],
	["穿越 ../../..", "workspace/dev@local/../../../../evil.txt"],
];
for (const [name, p] of denies) {
	const r = await tryWrite(p, "x");
	check(`write 拒绝：${name}`, !r.ok && /拒绝|允许范围|范围之外/.test(r.text), r.text);
}

// ---- edit 三分支 ----
{
	const r = await tryEdit("workspace/dev@local/smoke/a.md", [{ oldText: "第一行内容", newText: "改后的内容" }]);
	check("edit 分支1：命中替换", r.ok, r.text);
	const after = await readFile(join(ROOT, "workspace/dev@local/smoke/a.md"), "utf8");
	check("edit 内容已更新", after.includes("改后的内容") && !after.includes("第一行内容"));
}
{
	const r = await tryEdit("workspace/dev@local/smoke/a.md", [{ oldText: "不存在的文本", newText: "y" }]);
	check("edit 分支2：未命中报错", !r.ok, r.text);
}
{
	const r = await tryEdit(".env", [{ oldText: "KIMI", newText: "HACKED" }]);
	check("edit 拒绝：.env 越界", !r.ok && /拒绝|范围之外/.test(r.text), r.text);
}

// ---- 原有 .env 未被任何用例改动 ----
{
	const env = await readFile(join(ROOT, ".env"), "utf8");
	check("全程 .env 未被改动", env.includes("HACKED") === false);
}

// ---- 读围栏：项目根边界 + deny-list ----
{
	const allow = [
		["项目文件 README", "README.md"],
		["技能目录", ".pi/skills/docx/SKILL.md"],
		["自己的上传目录", "uploads/dev@local/smoke.txt"],
		["自己的工作区", "workspace/dev@local/smoke/a.md"],
	];
	for (const [name, p] of allow) {
		const r = await tryRead(p);
		check(`read 允许：${name}`, r.ok, r.text);
	}
	const deny = [
		[".env 密钥", ".env"],
		[".env 变体", ".env.local"],
		["账号库", ".pi-users.json"],
		["会话目录", ".pi-sessions/dev@local/x.jsonl"],
		["他人上传目录", "uploads/other@local/x.txt"],
		["他人工作区", "workspace/other@local/x.md"],
		["项目根外相对路径", "../outside.txt"],
		["项目根外绝对路径", "C:/Windows/win.ini"],
	];
	for (const [name, p] of deny) {
		const r = await tryRead(p);
		check(`read 拒绝：${name}`, !r.ok && /拒绝|之外|受保护/.test(r.text), r.text);
	}
}

// ---- ls / grep / find 围栏 ----
{
	const r1 = await tryLs(".pi-sessions");
	check("ls 拒绝：会话目录", !r1.ok && /受保护/.test(r1.text), r1.text);
	const r2 = await tryLs(".pi/skills");
	check("ls 允许：技能目录", r2.ok, r2.text);
	const r3 = await tryGrep(".pi-sessions");
	check("grep 拒绝：以会话目录为搜索根", !r3.ok && /受保护|Path not found/.test(r3.text), r3.text);
	const r4 = await tryGrep("uploads/other@local");
	check("grep 拒绝：他人上传目录为搜索根", !r4.ok && /不可访问|Path not found/.test(r4.text), r4.text);
	const r5 = await tryFind("*.jsonl", ".pi-sessions");
	check("find 拒绝：会话目录为搜索根", !r5.ok || /受保护|拒绝/.test(r5.text), r5.text);
	// find 从项目根搜：结果不得泄露敏感目录条目
	const r6 = await tryFind("*.jsonl");
	const leaked = /pi-sessions|pi-users|uploads.[/\\]other|workspace.[/\\]other/.test(r6.text);
	check("find 广域搜索不泄露敏感目录条目", r6.ok && !leaked, r6.text);
}

// 清理
await rm(join(ROOT, "workspace/dev@local/smoke"), { recursive: true, force: true });
await rm(join(ROOT, "uploads/dev@local/smoke.txt"), { force: true });
console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
