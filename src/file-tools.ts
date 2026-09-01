/**
 * 受限的 write/edit 文件工具：复用 SDK 官方工具本体，在 operations 层做目录围栏
 *
 * 背景：产品是多用户 Web Agent，直接放开 SDK 原版 write/edit 会让任意用户经 agent
 * 改写服务器代码、.env、其他用户的会话与附件。因此在 fs 操作入口统一校验 absolutePath，
 * 只允许三类目录：本用户工作区 workspace/<email>/、本用户附件目录 uploads/<email>/、
 * 产物目录 outputs/。工具的参数形状/渲染/系统提示词贡献与官方完全一致（模型零学习成本），
 * 越界写入抛出可读错误（SDK 转为 isError 结果，模型可改道重试）。
 *
 * 与其他写路径的关系：generate_report/render_*_code 走各自专用管线（代码沙箱，产物落
 * outputs/ 供下载）；write/edit 是模型直接文件写作面——只开放本用户工作区与附件目录，
 * 手写 HTML 经 render_html_pdf（它单独校验本用户 workspace）转成产物交付。
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createWriteToolDefinition,
	createEditToolDefinition,
	type WriteOperations,
	type EditOperations,
} from "@earendil-works/pi-coding-agent";
import { UPLOAD_DIR } from "./attachments";

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE_DIR = join(PROJECT_ROOT, "workspace");

function sanitizeEmail(email: string) {
	return email.replace(/[^a-zA-Z0-9@._-]/g, "_");
}

/** 按用户实例化（目录围栏绑定用户身份，与 makeImageTools/makeBrowserTools 同原则） */
export function makeFileTools(email: string) {
	const mine = sanitizeEmail(email);
	// outputs/ 刻意不在围栏内：产物目录全用户共享且下载免登录，开放写入即开放跨用户覆盖——
	// 需要交付的文件走生成类工具；手写 HTML 走 workspace → render_html_pdf（它单独校验本用户目录）
	const zones = [
		{ dir: join(WORKSPACE_DIR, mine), label: `workspace/${mine}/（你的工作区）` },
		{ dir: join(UPLOAD_DIR, mine), label: `uploads/${mine}/（你的附件目录）` },
	];

	/** absolutePath 必须落在围栏内（含目录本身），否则抛出给模型看的可读错误 */
	function guard(absolutePath: string): void {
		const p = String(absolutePath);
		for (const z of zones) {
			if (p === z.dir || p.startsWith(z.dir + sep)) return;
		}
		throw new Error(
			`写入被拒绝：${p} 在允许范围之外。write/edit 只能写：${zones.map((z) => z.label).join("、")}。` +
				"服务器代码、配置、其他用户目录与产物目录均不可写；" +
				"需要交付给用户的报表/文档用生成类工具，手写 HTML 写进工作区后用 render_html_pdf 转 PDF。",
		);
	}

	const writeOps: WriteOperations = {
		writeFile: async (absolutePath, content) => {
			guard(absolutePath);
			await writeFile(absolutePath, content);
		},
		mkdir: async (dir) => {
			guard(dir);
			await mkdir(dir, { recursive: true });
		},
	};
	const editOps: EditOperations = {
		readFile: async (absolutePath) => {
			guard(absolutePath);
			return await readFile(absolutePath);
		},
		writeFile: writeOps.writeFile,
		access: async (absolutePath) => {
			guard(absolutePath);
		},
	};

	return {
		writeTool: createWriteToolDefinition(PROJECT_ROOT, { operations: writeOps }),
		editTool: createEditToolDefinition(PROJECT_ROOT, { operations: editOps }),
	};
}
