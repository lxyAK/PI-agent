/**
 * 代码即参数的 PPT 工具：模型直接写 pptxgenjs JS 代码，沙箱执行后落盘 outputs/
 *
 * 与 generate_report 的分工：
 *   - generate_report：结构化参数（表格+要点），简单汇报场景，快而稳
 *   - render_pptx_code：模型写代码自由设计版式/配色/图表，高质量 PPT 场景
 *     （对齐 dsh 跑 bash 写 pptxgenjs 的自由度，但执行环境是白名单 JS 沙箱而非 shell）
 *
 * 执行链路：本工具（父进程）spawn 子进程跑 src/pptx-runner.cjs，
 * 代码经 stdin 传入，结果（base64 或错误）经 stdout 标记协议返回；超时强杀。
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readdirSync } from "node:fs";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { OUTPUT_DIR, safeFileId } from "./report-tools";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RUNNER = join(__dirname, "pptx-runner.cjs");
const TIMEOUT_MS = 30_000;
const EXPORT_TIMEOUT_MS = 90_000;
/** 预览页数上限（控制上下文 token 成本）与导出分辨率 */
const MAX_PREVIEW_SLIDES = 12;
const PREVIEW_W = 960;
const PREVIEW_H = 540;

interface RunnerResult {
	base64: string;
	slides?: number;
}

/** 跑沙箱：resolve 出结果，或 reject 出错误文本（给模型看的，可迭代修复） */
function runSandbox(code: string, assetsDir?: string): Promise<RunnerResult> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [RUNNER], {
			cwd: join(__dirname, ".."),
			stdio: ["pipe", "pipe", "pipe"],
			// 沙箱不继承宿主环境中的代理等配置，减少可探测面；素材目录按用户注入
			env: { NODE_OPTIONS: "", ...(assetsDir ? { PPTX_ASSETS_DIR: assetsDir } : {}) },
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
			const okMark = "@@PPTX_OK@@";
			const idx = stdout.indexOf(okMark);
			if (idx >= 0) {
				try {
					resolve(JSON.parse(stdout.slice(idx + okMark.length).trim()));
				} catch {
					reject(new Error(`结果解析失败：${stdout.slice(idx).slice(0, 200)}`));
				}
				return;
			}
			const failMark = "@@PPTX_FAIL@@";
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

// ---- 幻灯片预览导出（PowerPoint COM，串行互斥；dsh 会话实证的同款机制）----
// 供模型"看见"渲染结果来自检排版（文字遮挡/溢出/对比度），对齐 dsh 的视觉自检闭环
let exportChain: Promise<unknown> = Promise.resolve();

function runPowershell(script: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
			stdio: ["ignore", "pipe", "pipe"],
		});
		let out = "";
		let err = "";
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error("PowerPoint 导出超时"));
		}, EXPORT_TIMEOUT_MS);
		child.stdout.on("data", (c: Buffer) => (out += c.toString()));
		child.stderr.on("data", (c: Buffer) => (err += c.toString()));
		child.on("error", (e) => {
			clearTimeout(timer);
			reject(e);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0 && out.includes("EXPORT_OK")) resolve(out);
			else reject(new Error(`导出失败：${(err || out).slice(0, 300)}`));
		});
	});
}

/** COM 导出全页 PNG（串行：COM 不耐并发）；失败返回 null（无 Office 等场景优雅降级为无预览） */
async function exportSlidePngs(pptxFile: string, outDir: string): Promise<string[] | null> {
	const prev = exportChain;
	let release: (value?: unknown) => void = () => {};
	exportChain = new Promise((r) => (release = r));
	try {
		await prev;
		await mkdir(outDir, { recursive: true });
		const script = [
			"$ErrorActionPreference = 'Stop'",
			"try {",
			`  $ppt = New-Object -ComObject PowerPoint.Application`,
			`  $pres = $ppt.Presentations.Open('${pptxFile.replaceAll("'", "''")}', $true, $false, $false)`,
			`  $pres.Export('${outDir.replaceAll("'", "''")}', 'PNG', ${PREVIEW_W}, ${PREVIEW_H})`,
			"  $pres.Close()",
			"  $ppt.Quit()",
			"  Write-Output 'EXPORT_OK'",
			"} catch { Write-Output $_.Exception.Message; exit 1 }",
		].join("\n");
		await runPowershell(script);
		// 文件名随 Office 语言本地化（Slide1.png / 幻灯片1.PNG），两种都认
		const pngs = readdirSync(outDir)
			.filter((f) => /^(slide|幻灯片)\d+\.png$/i.test(f))
			.sort((a, b) => Number(/(\d+)/.exec(a)?.[1]) - Number(/(\d+)/.exec(b)?.[1]))
			.map((f) => join(outDir, f));
		if (pngs.length === 0) console.warn("[render_pptx_code] 预览目录无匹配文件:", outDir, readdirSync(outDir));
		return pngs.length > 0 ? pngs : null;
	} catch (err) {
		console.warn("[render_pptx_code] 预览导出失败（降级为无预览）:", err instanceof Error ? err.message : err);
		return null;
	} finally {
		release();
	}
}

/** 按用户实例化（资产目录隔离，与浏览器三件套同原则） */
export function makeRenderPptxCodeTool(assetsDir?: string) {
	return defineTool({
		name: "render_pptx_code",
		label: "PPT 代码渲染",
		description:
			"用 pptxgenjs 代码生成高质量 PPT 文件。参数 code 写完整 JS：全局已提供 PptxGenJS 类和 loadImage(素材名)" +
			'（fetch_image 下载的图片用 addImage({ data: loadImage("xxx.jpg") }) 嵌入），' +
			'"const pptx = new PptxGenJS()" 创建实例并布局每页，最后必须调用 save(pptx)。' +
			"沙箱内没有 require/process/fs/网络；执行报错会原样返回，修复代码重试即可。" +
			"成功后返回各页渲染预览图——必须逐页检查排版（文字遮挡/溢出/对比度）并修复问题后重新生成。" +
			"适合设计要求高的演示文稿；纯表格数据汇报用 generate_report。详细版式配方见 pptx 技能。",
		parameters: Type.Object({
			taskId: Type.String({ description: "任务标识，用于命名文件（任意短标识）" }),
			code: Type.String({ description: "完整 pptxgenjs JS 代码，以 save(pptx) 结尾" }),
		}),
		execute: async (_id, { taskId, code }) => {
			try {
			const { base64, slides } = await runSandbox(code, assetsDir);
			const filename = `${safeFileId(taskId)}-${Date.now().toString(36)}.pptx`;
				const pptxFile = join(OUTPUT_DIR, filename);
				await writeFile(pptxFile, Buffer.from(base64, "base64"));

				// 视觉自检：导出每页 PNG 作为预览随结果返回，模型据此检查并修复排版问题
				// 注：目录名不能带 .pptx 后缀——PowerPoint COM Export 会静默失败（实测）
				const previewDir = join(OUTPUT_DIR, ".previews", filename.replace(/\.pptx$/, ""));
				const pngs = await exportSlidePngs(pptxFile, previewDir);
				if (pngs && pngs.length > 0) {
					const picked = pngs.slice(0, MAX_PREVIEW_SLIDES);
					const more = pngs.length - picked.length;
					const images = await Promise.all(
						picked.map(async (p) => ({
							type: "image" as const,
							data: (await readFile(p)).toString("base64"),
							mimeType: "image/png",
						})),
					);
					await rm(previewDir, { recursive: true, force: true });
					return {
						content: [
							{
								type: "text" as const,
								text:
									`PPT 已生成${slides ? `（共 ${slides} 页）` : ""}，下载地址：/api/files/${filename}\n` +
									`以下是各页渲染预览${more > 0 ? `（前 ${MAX_PREVIEW_SLIDES} 页）` : ""}。` +
									"逐页检查：文字是否被图片/形状遮挡、是否溢出边界、对比度是否可读、对齐是否整齐。" +
									"发现问题就修改代码重新生成（最多再迭代 2 轮）；确认无问题再交付给用户。",
							},
							...images,
						],
						details: {},
					};
				}
				await rm(previewDir, { recursive: true, force: true });
				return textResult(
					`PPT 已生成${slides ? `（共 ${slides} 页）` : ""}，下载地址：/api/files/${filename}（本机无 PowerPoint，预览不可用）`,
				);
			} catch (err) {
				return textResult(`代码执行失败，请修复后重试：\n${err instanceof Error ? err.message : String(err)}`, true);
			}
		},
	});
}
