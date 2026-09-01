/**
 * 受限的文件工具集：write/edit（白名单围栏）+ read/grep/find/ls（边界+黑名单围栏）
 *
 * 全部复用 SDK 官方工具本体，在各自可注入的 operations 层拦截 absolutePath——
 * 工具的参数形状/渲染/系统提示词贡献与官方完全一致（模型零学习成本），
 * 越界访问抛出可读错误（SDK 转为 isError 结果，模型可改道重试）。
 *
 * 写围栏（allow-list）：只能写本用户 workspace/<email>/ 与 uploads/<email>/。
 *   outputs/ 刻意不开放：产物目录全用户共享且下载走生成类工具（跨用户覆盖面）。
 * 读围栏（项目根边界 + deny-list）：项目代码本身公开（GitHub），无需白名单；
 *   需要机制性保护的是服务器敏感物与其他用户数据：
 *   .env 及其变体（密钥）、.pi-users.json（口令哈希）、.pi-sessions 会话目录（全部用户私人对话）、
 *   uploads/<他人>/、workspace/<他人>/。项目根之外的任何路径一律不可读。
 *   grep 的搜索主流程走 rg 且默认尊重 .gitignore（敏感目录全在 ignore 里），
 *   显式指定敏感目录为搜索根会在 isDirectory 拦截、上下文行会在 readFile 拦截。
 *
 * 与其他写路径的关系：generate_report/render_*_code 走各自专用管线（代码沙箱，产物落
 * outputs/ 供下载）；手写 HTML 写 workspace 后经 render_html_pdf（单独校验本用户目录）转交付。
 */
import { readFile as fsReadFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { join, dirname, sep, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Dirent } from "node:fs";
import {
	createWriteToolDefinition,
	createEditToolDefinition,
	createReadToolDefinition,
	createGrepToolDefinition,
	createFindToolDefinition,
	createLsToolDefinition,
	type WriteOperations,
	type EditOperations,
	type ReadOperations,
	type GrepOperations,
	type FindOperations,
	type LsOperations,
} from "@earendil-works/pi-coding-agent";
import { UPLOAD_DIR } from "./attachments";

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE_DIR = join(PROJECT_ROOT, "workspace");

function sanitizeEmail(email: string) {
	return email.replace(/[^a-zA-Z0-9@._-]/g, "_");
}

/** fd 风格 glob 转 RegExp：** 跨目录、* 单段、? 单字符；命中相对路径或文件名任一即算 */
function globToRegExp(pattern: string): RegExp {
	let re = "";
	for (let i = 0; i < pattern.length; i++) {
		const c = pattern[i];
		if (c === "*") {
			if (pattern[i + 1] === "*") {
				re += ".*";
				i++;
				if (pattern[i + 1] === "/") i++; // **/ 等价 .*/
			} else re += "[^/]*";
		} else if (c === "?") re += "[^/]";
		else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	}
	return new RegExp("^" + re + "$");
}

/** 按用户实例化（围栏绑定用户身份，与 makeImageTools/makeBrowserTools 同原则） */
export function makeFileTools(email: string) {
	const mine = sanitizeEmail(email);

	// ---- 写围栏（allow-list）----
	const writeZones = [
		{ dir: join(WORKSPACE_DIR, mine), label: `workspace/${mine}/（你的工作区）` },
		{ dir: join(UPLOAD_DIR, mine), label: `uploads/${mine}/（你的附件目录）` },
	];

	function guardWrite(absolutePath: string): void {
		const p = String(absolutePath);
		for (const z of writeZones) {
			if (p === z.dir || p.startsWith(z.dir + sep)) return;
		}
		throw new Error(
			`写入被拒绝：${p} 在允许范围之外。write/edit 只能写：${writeZones.map((z) => z.label).join("、")}。` +
				"服务器代码、配置、其他用户目录与产物目录均不可写；" +
				"需要交付给用户的报表/文档用生成类工具，手写 HTML 写进工作区后用 render_html_pdf 转 PDF。",
		);
	}

	// ---- 读围栏（项目根边界 + deny-list）----
	const deniedDirs = [join(PROJECT_ROOT, ".pi-sessions"), join(PROJECT_ROOT, ".pi-sessions-debug")];
	const siblingDirs = [UPLOAD_DIR, WORKSPACE_DIR];

	function guardRead(absolutePath: string): void {
		const p = resolve(String(absolutePath));
		if (p !== PROJECT_ROOT && !p.startsWith(PROJECT_ROOT + sep)) {
			throw new Error(
				`读取被拒绝：${p} 在项目工作区之外。只能访问项目内的文件（自己的上传/工作区、产物与项目文件）。`,
			);
		}
		const base = p.split(/[\\/]/).pop() ?? "";
		if (base === ".env" || base.startsWith(".env.")) {
			throw new Error("读取被拒绝：.env 是服务器密钥文件，任何情况下不可读取或引用其内容。");
		}
		if (p === join(PROJECT_ROOT, ".pi-users.json")) {
			throw new Error("读取被拒绝：.pi-users.json 是账号库，不可读取。");
		}
		for (const d of deniedDirs) {
			if (p === d || p.startsWith(d + sep)) {
				throw new Error("读取被拒绝：会话记录目录受保护（含全部用户的私人对话），不可读取。");
			}
		}
		for (const parent of siblingDirs) {
			if (p === parent || p.startsWith(parent + sep)) {
				const rest = p.slice(parent.length + sep.length);
				const owner = rest.split(sep)[0] ?? "";
				if (owner !== mine) {
					throw new Error(
						`读取被拒绝：${owner ? `${owner} 的` : "其他用户的"}上传/工作区目录不可访问，只能访问你自己的 ${mine}/。`,
					);
				}
			}
		}
	}

	// ---- write / edit（写围栏）----
	const writeOps: WriteOperations = {
		writeFile: async (absolutePath, content) => {
			guardWrite(absolutePath);
			await writeFile(absolutePath, content);
		},
		mkdir: async (dir) => {
			guardWrite(dir);
			await mkdir(dir, { recursive: true });
		},
	};
	const editOps: EditOperations = {
		readFile: async (absolutePath) => {
			guardWrite(absolutePath); // 编辑前提是可写路径；读取本身也顺带受读围栏外层保护
			return await fsReadFile(absolutePath);
		},
		writeFile: writeOps.writeFile,
		access: async (absolutePath) => {
			guardWrite(absolutePath);
		},
	};

	// ---- read（读围栏）----
	const readOps: ReadOperations = {
		readFile: async (absolutePath) => {
			guardRead(absolutePath);
			return await fsReadFile(absolutePath);
		},
		access: async (absolutePath) => {
			guardRead(absolutePath);
		},
	};

	// ---- grep（读围栏：搜索根在 isDirectory 拦，上下文行在 readFile 拦；
	//      广域搜索靠 rg 默认尊重 .gitignore——敏感目录全在 ignore 清单里）----
	const grepOps: GrepOperations = {
		isDirectory: async (absolutePath) => {
			guardRead(absolutePath);
			const s = await stat(absolutePath);
			return s.isDirectory();
		},
		readFile: async (absolutePath) => {
			guardRead(absolutePath);
			return await fsReadFile(absolutePath, "utf8");
		},
	};

	// ---- ls（读围栏：exists/stat/readdir 全拦）----
	const lsOps: LsOperations = {
		exists: async (absolutePath) => {
			guardRead(absolutePath);
			try {
				await stat(absolutePath);
				return true;
			} catch {
				return false;
			}
		},
		stat: async (absolutePath) => {
			guardRead(absolutePath);
			return await stat(absolutePath);
		},
		readdir: async (absolutePath) => {
			guardRead(absolutePath);
			return await readdir(absolutePath);
		},
	};

	// ---- find（读围栏 + 自实现 glob：fs walk，围栏目录整棵剪枝）----
	const findOps: FindOperations = {
		exists: lsOps.exists,
		glob: async (pattern, dir, options) => {
			guardRead(dir);
			const re = globToRegExp(pattern);
			const ignoreRes = (options.ignore ?? []).map(globToRegExp);
			const limit = Math.max(1, options.limit ?? 200);
			const results: string[] = [];
			const MAX_NODES = 30_000; // walk 爆炸保险
			let nodes = 0;
			const walk = async (absDir: string, depth: number, relPrefix: string): Promise<void> => {
				if (results.length >= limit || depth > 12 || nodes > MAX_NODES) return;
				if (++nodes > MAX_NODES) return;
				let entries: Dirent[];
				try {
					entries = await readdir(absDir, { withFileTypes: true });
				} catch {
					return;
				}
				for (const e of entries) {
					if (results.length >= limit) return;
					const rel = relPrefix + e.name;
					if (ignoreRes.some((r) => r.test(rel))) continue;
					if (re.test(rel) || re.test(e.name)) {
						// 命中也要过读围栏（find 的目录参数可能就在敏感区边缘）
						try {
							guardRead(join(absDir, e.name));
							results.push(join(absDir, e.name));
						} catch {
							/* 围栏内目录：静默剪枝，不向模型泄露其存在 */
						}
					}
					if (e.isDirectory()) {
						// 围栏目录整棵剪枝（不给枚举机会）
						try {
							guardRead(join(absDir, e.name));
						} catch {
							continue;
						}
						await walk(join(absDir, e.name), depth + 1, rel + "/");
					}
				}
			};
			await walk(String(dir), 0, "");
			return results.slice(0, limit);
		},
	};

	return {
		writeTool: createWriteToolDefinition(PROJECT_ROOT, { operations: writeOps }),
		editTool: createEditToolDefinition(PROJECT_ROOT, { operations: editOps }),
		readTool: createReadToolDefinition(PROJECT_ROOT, { operations: readOps }),
		grepTool: createGrepToolDefinition(PROJECT_ROOT, { operations: grepOps }),
		findTool: createFindToolDefinition(PROJECT_ROOT, { operations: findOps }),
		lsTool: createLsToolDefinition(PROJECT_ROOT, { operations: lsOps }),
	};
}
