/**
 * 代码即参数的 Word 工具：模型直接写 docx-js JS 代码，沙箱执行后落盘 outputs/
 *
 * 与 generate_report(docx) 的分工：
 *   - generate_report：结构化参数（content 按行成段），简单报告，快而稳
 *   - render_docx_code：模型写代码自由控制排版（页眉页脚/编号/表格样式/图片），高质量文档场景
 *
 * 执行链路：本工具（父进程）spawn 子进程跑 src/docx-runner.cjs，
 * 代码经 stdin 传入，结果（base64 或错误）经 stdout 标记协议返回；超时强杀。
 * Word 为流式文档，无 PPT 固定版式的遮挡/溢出风险——不做视觉预览，靠技能的结构自检清单把关。
 */
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { OUTPUT_DIR, safeFileId } from "./report-tools";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RUNNER = join(__dirname, "docx-runner.cjs");
const TIMEOUT_MS = 30_000;

interface RunnerResult {
	base64: string;
}

/** 跑沙箱：resolve 出结果，或 reject 出错误文本（给模型看的，可迭代修复） */
function runSandbox(code: string, assetsDir?: string): Promise<RunnerResult> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [RUNNER], {
			cwd: join(__dirname, ".."),
			stdio: ["pipe", "pipe", "pipe"],
			// 沙箱不继承宿主环境中的代理等配置，减少可探测面；素材目录按用户注入
			env: { NODE_OPTIONS: "", ...(assetsDir ? { DOCX_ASSETS_DIR: assetsDir } : {}) },
		});
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error("代码执行超时（30s），检查是否有死循环或过大的构建量"));
		}, TIMEOUT_MS);
		child.stdout.on("data", (c: Buffer) => (stdout += c.toString("utf8")));
		child.stderr.on("data", (c: Buffer) => (stderr += c.toString("utf8")));
		child.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
		child.on("close", () => {
			clearTimeout(timer);
			const okMark = "@@DOCX_OK@@";
			const idx = stdout.indexOf(okMark);
			if (idx >= 0) {
				try {
					resolve(JSON.parse(stdout.slice(idx + okMark.length).trim()));
				} catch {
					reject(new Error(`结果解析失败：${stdout.slice(idx).slice(0, 200)}`));
				}
				return;
			}
			const failMark = "@@DOCX_FAIL@@";
			const failIdx = stdout.indexOf(failMark);
			const reason =
				failIdx >= 0
					? stdout.slice(failIdx + failMark.length).trim()
					: `执行器无输出${stderr ? `（stderr: ${stderr.slice(0, 500)}）` : ""}`;
			reject(new Error(reason));
		});
		child.stdin.write(code);
		child.stdin.end();
	});
}

function textResult(text: string, isError = false) {
	return {
		content: [{ type: "text" as const, text }],
		details: {},
		...(isError ? { isError } : {}),
	};
}

/** 按用户实例化（资产目录隔离，与 render_pptx_code 同原则） */
export function makeRenderDocxCodeTool(assetsDir?: string) {
	return defineTool({
		name: "render_docx_code",
		label: "Word 代码渲染",
		description:
			"用 docx-js 代码生成高质量 Word 文档。参数 code 写完整 JS：全局已展开 docx 库全部 API" +
			"（Document/Paragraph/TextRun/Table/TableRow/TableCell/Header/Footer/PageNumber/ImageRun 等，" +
			'图片用 new ImageRun({ ...loadImage("xxx.jpg"), transformation: { width, height } }) 嵌入，' +
			"素材须先用 fetch_image 下载），构建完 const doc = new Document({...sections:[...]}) 后必须调用 save(doc)。" +
			"沙箱内没有 require/process/fs/网络；执行报错会原样返回，修复代码重试即可。" +
			"适合正式报告/公文等排版要求高的 Word 文档；简单文本报告用 generate_report。详细排版规范见 docx 技能。",
		parameters: Type.Object({
			taskId: Type.String({ description: "任务标识，用于命名文件（任意短标识）" }),
			code: Type.String({ description: "完整 docx-js JS 代码，以 save(doc) 结尾" }),
		}),
		execute: async (_id, { taskId, code }) => {
			try {
			const { base64 } = await runSandbox(code, assetsDir);
			const filename = `${safeFileId(taskId)}-${Date.now().toString(36)}.docx`;
				await writeFile(join(OUTPUT_DIR, filename), Buffer.from(base64, "base64"));
				return textResult(
					`Word 文档已生成，下载地址：/api/files/${filename}\n` +
						"交付前按 docx 技能的结构自检清单核对：标题层级、表格列宽与表头、图片尺寸、页眉页脚页码。" +
						"Word 是流式文档无需视觉预览；发现结构问题就修改代码重新生成。",
				);
			} catch (err) {
				return textResult(`代码执行失败，请修复后重试：\n${err instanceof Error ? err.message : String(err)}`, true);
			}
		},
	});
}
