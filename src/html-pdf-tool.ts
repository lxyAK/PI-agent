/**
 * HTML → PDF 高保真转换工具：系统 Edge headless 打印（dsh 会话实证的同款方案）
 *
 * 与 generate_report 的分工：
 *   - generate_report(format:"pdf")：pdfkit 纯文本排版，简单报表场景
 *   - render_html_pdf：把已生成的 HTML 用浏览器引擎打印成 PDF，样式与网页版完全一致
 *     （flex/背景/圆角/表格等 CSS 效果 pdfkit 无法复现，浏览器打印是唯一保真路径）
 *
 * 执行链路：spawn msedge.exe 子进程（--headless=new + GUID 随机 user-data-dir，
 * 避免与用户常驻 Edge 冲突——dsh 实战踩坑：固定 profile 目录首打必失败），
 * 产物落 outputs/ 与源 HTML 同名；成功判据 = 文件存在 + %PDF 魔数。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { OUTPUT_DIR } from "./report-tools";

const TIMEOUT_MS = 60_000;
/** Edge 安装候选路径（Windows 预装组件，两个 Program Files 位置都认） */
const EDGE_CANDIDATES = [
	"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

function findEdge(): string | null {
	return EDGE_CANDIDATES.find((p) => existsSync(p)) ?? null;
}

function textResult(text: string, isError = false) {
	return {
		content: [{ type: "text" as const, text }],
		details: {},
		...(isError ? { isError } : {}),
	};
}

/** Edge headless 打印：resolve 出 PDF 字节数，reject 出给模型看的错误文本 */
function printWithEdge(edge: string, htmlAbs: string, pdfAbs: string): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		// GUID 随机 profile：固定目录会与常驻 Edge 实例冲突（dsh 实测首轮失败原因）
		const profileDir = join(tmpdir(), `edge-hl-${randomUUID()}`);
		const args = [
			"--headless=new",
			"--disable-gpu",
			"--no-first-run",
			"--no-default-browser-check",
			"--no-pdf-header-footer", // 不带此参数每页会出现 URL/日期页眉页脚
			"--disable-extensions",
			`--user-data-dir=${profileDir}`,
			"--virtual-time-budget=15000", // 等 JS/字体/图片渲染完成
			`--print-to-pdf=${pdfAbs}`,
			htmlAbs,
		];
		const child = spawn(edge, args, { stdio: ["ignore", "ignore", "pipe"] });
		let stderr = "";
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error("Edge 打印超时（60s），HTML 可能包含无法完成的加载请求"));
		}, TIMEOUT_MS);
		child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
		child.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
		child.on("close", () => {
			clearTimeout(timer);
			rm(profileDir, { recursive: true, force: true }).catch(() => {});
			readFile(pdfAbs)
				.then((buf) => {
					if (buf.subarray(0, 5).toString("ascii") === "%PDF-") resolve(buf);
					else reject(new Error("Edge 已退出但产物不是有效 PDF（缺少 %PDF 魔数）"));
				})
				.catch(() => {
					reject(
						new Error(
							`PDF 未生成。${stderr ? `Edge 输出：${stderr.slice(0, 300)}` : "Edge 静默失败，请检查 HTML 文件路径是否正确"}`,
						),
					);
				});
		});
	});
}

export const renderHtmlPdfTool = defineTool({
	name: "render_html_pdf",
	label: "HTML 转 PDF",
	description:
		"把已生成的 HTML 文件用浏览器引擎打印成 PDF，样式与网页版完全一致（背景色/圆角/表格/图文混排全保留）。" +
		'参数 fileUrl 传 generate_report 返回的 HTML 下载地址（如 "/api/files/xxx.html"）——先用 generate_report(format:"html") 生成网页版，再调本工具转 PDF，两版天然一致。' +
		"打印适配建议（转之前确认 HTML 满足）：卡片/表格加 break-inside:avoid 防跨页截断；" +
		"print-color-adjust:exact 只加在需要保色的数据元素上（全局加会把页面灰底也打进 PDF）；@page 设 margin。" +
		"简单纯文字报表不需要本工具，直接 generate_report(format:\"pdf\")。",
	parameters: Type.Object({
		fileUrl: Type.String({ description: 'HTML 文件下载地址（generate_report 返回的 /api/files/xxx.html）' }),
	}),
	execute: async (_id, { fileUrl }) => {
		try {
			// 只认本服务产物：文件名必须是 outputs/ 下已存在的安全名字（防路径穿越/越权读）
			const name = fileUrl.startsWith("/api/files/") ? fileUrl.slice("/api/files/".length) : "";
			if (!/^[\w.-]+\.html$/i.test(name)) {
				return textResult(`fileUrl 非法：须为 generate_report 返回的 /api/files/xxx.html 形式，收到 ${fileUrl}`, true);
			}
			const htmlAbs = join(OUTPUT_DIR, name);
			if (!existsSync(htmlAbs)) {
				return textResult(`HTML 文件不存在：${name}（请先用 generate_report(format:"html") 生成）`, true);
			}
			const edge = findEdge();
			if (!edge) {
				return textResult("本机未找到 Microsoft Edge，无法自动转 PDF。请把 HTML 下载地址给用户，说明可用浏览器打开后 Ctrl+P 另存为 PDF。", true);
			}
			const pdfName = name.replace(/\.html$/i, ".pdf");
			const pdfAbs = join(OUTPUT_DIR, pdfName);
			const buf = await printWithEdge(edge, htmlAbs, pdfAbs);
			return textResult(
				`PDF 已生成（与 HTML 版样式完全一致，${Math.round(buf.length / 1024)} KB），下载地址：/api/files/${pdfName}`,
			);
		} catch (err) {
			return textResult(`HTML 转 PDF 失败，请检查后重试：\n${err instanceof Error ? err.message : String(err)}`, true);
		}
	},
});
