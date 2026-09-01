/**
 * HTML → PDF 高保真转换工具：系统 Edge headless 打印（dsh 会话实证的同款方案）
 *
 * 与 generate_report 的分工：
 *   - generate_report(format:"pdf")：pdfkit 纯文本排版，简单报表场景
 *   - render_html_pdf：把已生成的 HTML 用浏览器引擎打印成 PDF，样式与网页版完全一致
 *     （flex/背景/圆角/表格等 CSS 效果 pdfkit 无法复现，浏览器打印是唯一保真路径）
 *
 * 输入两类（均按用户隔离校验）：
 *   - generate_report 返回的产物：/api/files/xxx.html（outputs/ 下）
 *   - 本用户 write 手写的 HTML：workspace/<email>/xxx.html（相对路径直接传）
 *
 * 安全边界：打印的是模型/用户侧产出的 HTML，属不可信内容——服务端 Edge 带完整网络与
 * JS 能力，直接打开等于开了 SSRF/外传通道。因此打印的是注入了 CSP 的临时副本
 * （script-src 'none'：脚本不执行，fetch/XHR/信标全部失效；图片与样式仍可远程加载，
 * 保住"网页版样式一致"的合法场景）。残余面：img 等子资源对内网 IP 的盲探测（无回读），
 * 彻底封死需浏览器级网络策略，Docker 化时可在容器网络层收口。
 * 执行前先删同名旧 PDF 并检查 Edge 退出码，杜绝"打印失败却把旧文件当新产物"。
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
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

/** 禁脚本 CSP：注入到临时副本的 <head> 顶部（meta CSP 只约束其后的元素，须尽早注入） */
const CSP_META =
	'<meta http-equiv="Content-Security-Policy" content="script-src \'none\'; object-src \'none\'; base-uri \'none\'">';

function injectCsp(html: string): string {
	if (/<head[^>]*>/i.test(html)) return html.replace(/<head([^>]*)>/i, (m) => m + CSP_META);
	// 无 head 的碎片：包一层完整骨架再注入
	return `<!doctype html><html><head>${CSP_META}<meta charset="utf-8"></head><body>${html}</body></html>`;
}

/** Edge headless 打印：resolve 出 PDF 字节数组，reject 出给模型看的错误文本 */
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
		child.on("close", (exitCode) => {
			clearTimeout(timer);
			rm(profileDir, { recursive: true, force: true }).catch(() => {});
			if (exitCode !== 0) {
				reject(new Error(`Edge 打印进程异常退出（code ${exitCode}）${stderr ? `：${stderr.slice(0, 300)}` : ""}`));
				return;
			}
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

function sanitizeEmail(email: string) {
	return email.replace(/[^a-zA-Z0-9@._-]/g, "_");
}

/** 按用户实例化：workspace 输入只认本用户目录；产物统一落 outputs/ */
export function makeRenderHtmlPdfTool(email: string) {
	const myWorkspace = join("workspace", sanitizeEmail(email));
	return defineTool({
		name: "render_html_pdf",
		label: "HTML 转 PDF",
		description:
			"把已生成的 HTML 文件用浏览器引擎打印成 PDF，样式与网页版完全一致（背景色/圆角/表格/图文混排全保留）。" +
			'参数 fileUrl 传 generate_report 返回的 HTML 下载地址（"/api/files/xxx.html"），' +
			`或自己用 write 写的 HTML（workspace/${sanitizeEmail(email)}/xxx.html 相对路径）。` +
			"打印在禁脚本环境进行（HTML 里的 script 不会执行，图片/样式正常）。" +
			"打印适配建议（转之前确认 HTML 满足）：卡片/表格加 break-inside:avoid 防跨页截断；" +
			"print-color-adjust:exact 只加在需要保色的数据元素上（全局加会把页面灰底也打进 PDF）；@page 设 margin。" +
			"简单纯文字报表不需要本工具，直接 generate_report(format:\"pdf\")。",
		parameters: Type.Object({
			fileUrl: Type.String({ description: 'HTML 来源：/api/files/xxx.html 或 workspace/…/xxx.html' }),
		}),
		execute: async (_id, { fileUrl }) => {
			try {
				// 来源校验：只认本服务产物（outputs/）或本用户 workspace 的手写 HTML
				const raw = String(fileUrl);
				const rel = raw.startsWith("/api/files/") ? raw.slice("/api/files/".length) : raw;
				const dec = (() => {
					try {
						return decodeURIComponent(rel);
					} catch {
						return rel;
					}
				})();
				let htmlAbs: string;
				if (dec.startsWith("workspace/")) {
					// workspace 输入：必须落在自己的目录里（防借道读他人 workspace）
					const mine = myWorkspace.replaceAll("\\", "/");
					if (!dec.startsWith(`${mine}/`) || !/^[\w\u4e00-\u9fff@./-]+$/.test(dec)) {
						return textResult(`只允许转换你自己 ${mine}/ 下的 HTML 或 outputs 产物，收到 ${raw}`, true);
					}
					htmlAbs = join(process.cwd(), dec);
				} else if (/^[\w\u4e00-\u9fff.-]+\.html$/i.test(dec)) {
					htmlAbs = join(OUTPUT_DIR, dec);
				} else {
					return textResult(`fileUrl 非法：须为 /api/files/xxx.html 或 ${myWorkspace}/xxx.html，收到 ${raw}`, true);
				}
				if (!existsSync(htmlAbs)) {
					return textResult(`HTML 文件不存在：${dec}（请先用 generate_report(format:"html") 或 write 生成）`, true);
				}
				const edge = findEdge();
				if (!edge) {
					return textResult("本机未找到 Microsoft Edge，无法自动转 PDF。请把 HTML 下载地址给用户，说明可用浏览器打开后 Ctrl+P 另存为 PDF。", true);
				}
				// 注入 CSP 的临时副本（不改动源文件），产物名取源主名 + 时间戳防覆盖
				const cspCopy = join(tmpdir(), `edge-csp-${randomUUID()}.html`);
				await writeFile(cspCopy, injectCsp(await readFile(htmlAbs, "utf8")), "utf8");
				const stem = dec.split(/[\\/]/).pop()!.replace(/\.html$/i, "");
				const pdfName = `${stem}-${Date.now().toString(36)}.pdf`;
				const pdfAbs = join(OUTPUT_DIR, pdfName);
				await rm(pdfAbs, { force: true }); // 防旧文件被误当本次产物（时间戳名理论上不重名，双保险）
				const buf = await printWithEdge(edge, cspCopy, pdfAbs);
				rm(cspCopy, { force: true }).catch(() => {});
				return textResult(
					`PDF 已生成（与 HTML 版样式完全一致，${Math.round(buf.length / 1024)} KB），下载地址：/api/files/${pdfName}`,
				);
			} catch (err) {
				return textResult(`HTML 转 PDF 失败，请检查后重试：\n${err instanceof Error ? err.message : String(err)}`, true);
			}
		},
	});
}
