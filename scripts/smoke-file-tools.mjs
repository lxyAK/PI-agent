/**
 * 受限 write/edit 工具围栏冒烟：允许三类目录 + 拒绝越界矩阵 + edit 三分支。
 * 运行：npx tsx scripts/smoke-file-tools.mjs（直接调 ToolDefinition.execute；越界以抛错为拒）
 */
import { readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeFileTools } from "../src/file-tools.ts";

const ROOT = join(process.cwd());
const email = "dev@local";
const { writeTool, editTool } = makeFileTools(email);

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

await mkdir(join(ROOT, "uploads", email), { recursive: true });

// ---- 允许区 ----
{
	const r = await tryWrite("workspace/dev@local/smoke/a.md", "# 草稿\n第一行内容\n");
	check("write 允许：workspace 工作区（父目录自动创建）", r.ok, r.text);
	check("write 内容落盘可读回", r.ok && (await readFile(join(ROOT, "workspace/dev@local/smoke/a.md"), "utf8")).includes("第一行内容"));
}
{
	const r = await tryWrite("outputs/smoke-fence.html", "<p>x</p>");
	check("write 允许：outputs 产物目录", r.ok, r.text);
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

// 清理
await rm(join(ROOT, "workspace/dev@local/smoke"), { recursive: true, force: true });
await rm(join(ROOT, "outputs/smoke-fence.html"), { force: true });
await rm(join(ROOT, "uploads/dev@local/smoke.txt"), { force: true });
console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
