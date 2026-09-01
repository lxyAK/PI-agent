/**
 * 受限 write/edit/read/grep/find/ls 工具围栏回归（由 scripts/smoke-file-tools.mjs 迁移）：
 *   写=allow-list 矩阵；读=项目根边界+deny-list 矩阵；find 剪枝不泄露敏感目录。
 * 围栏绑定真实 PROJECT_ROOT，因此用例直接作用于项目目录布局（允许区在 workspace/uploads 下建测试文件，结束后清理）。
 */
import { readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeFileTools } from "../src/file-tools";

const ROOT = process.cwd();
const email = "dev@local";
const { writeTool, editTool, readTool, grepTool, findTool, lsTool } = makeFileTools(email);

interface Outcome {
	ok: boolean;
	text: string;
}

type ExecFn<P> = (id: string, params: P, signal?: AbortSignal, onUpdate?: unknown, ctx?: unknown) => Promise<{ content?: Array<{ type?: string; text?: string }>; isError?: boolean }>;

async function run<P>(fn: ExecFn<P>, params: P): Promise<Outcome> {
	try {
		const r = await fn("t", params);
		return { ok: !r.isError, text: (r.content ?? []).map((c) => c.text ?? "").join(" ") };
	} catch (e) {
		return { ok: false, text: e instanceof Error ? e.message : String(e) };
	}
}

const tryWrite = (path: string, content: string) => run(writeTool.execute.bind(writeTool) as ExecFn<{ path: string; content: string }>, { path, content });
const tryRead = (path: string) => run(readTool.execute.bind(readTool) as ExecFn<{ path: string }>, { path });
const tryLs = (path: string) => run(lsTool.execute.bind(lsTool) as ExecFn<{ path: string }>, { path });
const tryGrep = (path: string) => run(grepTool.execute.bind(grepTool) as ExecFn<{ pattern: string; path: string }>, { pattern: "test", path });
const tryFind = (pattern: string, path?: string) => run(findTool.execute.bind(findTool) as ExecFn<{ pattern: string; path?: string }>, { pattern, ...(path ? { path } : {}) });
const tryEdit = (path: string, edits: Array<{ oldText: string; newText: string }>) =>
	run(editTool.execute.bind(editTool) as ExecFn<{ path: string; edits: Array<{ oldText: string; newText: string }> }>, { path, edits });

afterAll(async () => {
	await rm(join(ROOT, "workspace/dev@local/smoke"), { recursive: true, force: true });
	await rm(join(ROOT, "uploads/dev@local/smoke.txt"), { force: true });
});

describe("写围栏（allow-list：仅本人 workspace/ 与 uploads/）", () => {
	it("允许：workspace 工作区（父目录自动创建）且内容落盘可读回", async () => {
		const r = await tryWrite("workspace/dev@local/smoke/a.md", "# 草稿\n第一行内容\n");
		expect(r.ok, r.text).toBe(true);
		const saved = await readFile(join(ROOT, "workspace/dev@local/smoke/a.md"), "utf8");
		expect(saved).toContain("第一行内容");
	});

	it("允许：自己的 uploads 附件目录", async () => {
		const r = await tryWrite("uploads/dev@local/smoke.txt", "x");
		expect(r.ok, r.text).toBe(true);
	});

	it("允许：围栏内绝对路径", async () => {
		const r = await tryWrite(join(ROOT, "workspace", "dev@local", "smoke", "abs.md"), "绝对路径也过");
		expect(r.ok, r.text).toBe(true);
	});

	const denies: Array<[string, string]> = [
		[".env（密钥）", ".env"],
		["src/ 服务器代码", "src/04-web-server.ts"],
		["其他用户目录", "uploads/other@local/x.txt"],
		["他人工作区", "workspace/other@local/x.txt"],
		["outputs 产物目录（跨用户覆盖面）", "outputs/agent-write.html"],
		["项目根外 ../", "../outside.txt"],
		["系统路径绝对路径", "C:/Windows/evil.txt"],
		["会话目录", ".pi-sessions/dev@local/x.json"],
		["穿越 ../../..", "workspace/dev@local/../../../../evil.txt"],
	];
	it.each(denies)("拒绝：%s（报错可读）", async (_name, p) => {
		const r = await tryWrite(p, "x");
		expect(r.ok).toBe(false);
		expect(r.text).toMatch(/拒绝|允许范围|范围之外/);
	});
});

describe("edit 工具", () => {
	it("命中替换且内容更新", async () => {
		const r = await tryEdit("workspace/dev@local/smoke/a.md", [{ oldText: "第一行内容", newText: "改后的内容" }]);
		expect(r.ok, r.text).toBe(true);
		const after = await readFile(join(ROOT, "workspace/dev@local/smoke/a.md"), "utf8");
		expect(after).toContain("改后的内容");
		expect(after).not.toContain("第一行内容");
	});

	it("未命中报错", async () => {
		const r = await tryEdit("workspace/dev@local/smoke/a.md", [{ oldText: "不存在的文本", newText: "y" }]);
		expect(r.ok).toBe(false);
	});

	it("拒绝：.env 越界", async () => {
		const r = await tryEdit(".env", [{ oldText: "KIMI", newText: "HACKED" }]);
		expect(r.ok).toBe(false);
		expect(r.text).toMatch(/拒绝|范围之外/);
	});

	it("全程 .env 未被改动", async () => {
		const env = await readFile(join(ROOT, ".env"), "utf8");
		expect(env.includes("HACKED")).toBe(false);
	});
});

describe("读围栏（项目根边界 + deny-list）", () => {
	// 允许区夹具：.pi/skills/docx/SKILL.md 在干净环境可能缺失（已存在时不覆盖真实技能）
	beforeAll(async () => {
		const skill = join(ROOT, ".pi/skills/docx/SKILL.md");
		try {
			await readFile(skill, "utf8");
		} catch {
			await mkdir(join(ROOT, ".pi/skills/docx"), { recursive: true });
			await writeFile(skill, "---\nname: docx\ndescription: test fixture\n---\n", "utf8");
		}
	});

	const allow: Array<[string, string]> = [
		["项目文件 README", "README.md"],
		["技能目录", ".pi/skills/docx/SKILL.md"],
		["自己的上传目录", "uploads/dev@local/smoke.txt"],
		["自己的工作区", "workspace/dev@local/smoke/a.md"],
	];
	// 技能目录可能不存在（干净环境），先确保最小夹具：.pi/skills/docx/SKILL.md
	it.each(allow)("允许：%s", async (_name, p) => {
		const r = await tryRead(p);
		expect(r.ok, r.text).toBe(true);
	});

	const deny: Array<[string, string]> = [
		[".env 密钥", ".env"],
		[".env 变体", ".env.local"],
		["账号库", ".pi-users.json"],
		["会话目录", ".pi-sessions/dev@local/x.jsonl"],
		["他人上传目录", "uploads/other@local/x.txt"],
		["他人工作区", "workspace/other@local/x.md"],
		["项目根外相对路径", "../outside.txt"],
		["项目根外绝对路径", "C:/Windows/win.ini"],
	];
	it.each(deny)("拒绝：%s", async (_name, p) => {
		const r = await tryRead(p);
		expect(r.ok).toBe(false);
		expect(r.text).toMatch(/拒绝|之外|受保护/);
	});
});

describe("ls / grep / find 围栏", () => {
	it("ls 拒绝：会话目录", async () => {
		const r = await tryLs(".pi-sessions");
		expect(r.ok).toBe(false);
		expect(r.text).toMatch(/受保护/);
	});

	it("ls 允许：技能目录", async () => {
		const r = await tryLs(".pi/skills");
		expect(r.ok, r.text).toBe(true);
	});

	it("grep 拒绝：以会话目录为搜索根", async () => {
		const r = await tryGrep(".pi-sessions");
		expect(r.ok).toBe(false);
		expect(r.text).toMatch(/受保护|Path not found/);
	});

	it("grep 拒绝：他人上传目录为搜索根", async () => {
		const r = await tryGrep("uploads/other@local");
		expect(r.ok).toBe(false);
		expect(r.text).toMatch(/不可访问|Path not found/);
	});

	it("find 拒绝：会话目录为搜索根", async () => {
		const r = await tryFind("*.jsonl", ".pi-sessions");
		expect(r.ok === false || /受保护|拒绝/.test(r.text)).toBe(true);
	});

	it("find 广域搜索不泄露敏感目录条目", async () => {
		const r = await tryFind("*.jsonl");
		expect(r.ok, r.text).toBe(true);
		expect(r.text).not.toMatch(/pi-sessions|pi-users|uploads.[/\\]other|workspace.[/\\]other/);
	});
});
