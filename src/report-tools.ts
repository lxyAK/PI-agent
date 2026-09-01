/**
 * 共享的 ERP 报表工具：聊天服务器（04）与报表任务服务器（06）共用
 *
 * 分工原则：agent 只负责取数和组织结构化内容，文件由确定性代码渲染
 * （exceljs 生成 xlsx，pptxgenjs 生成 pptx），产物统一落 outputs/ 目录
 */
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import PptxGenJS from "pptxgenjs";
import { Document, Packer, Paragraph, HeadingLevel, TextRun, Table, TableCell, TableRow, WidthType } from "docx";
import PDFDocument from "pdfkit";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";

const OUTPUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "../outputs");
await mkdir(OUTPUT_DIR, { recursive: true });

export { OUTPUT_DIR };

// ---- ERP 取数（mock，生产环境替换为 fetch 调 Java 微服务）----
const SALES_MOCK: Record<string, Array<{ product: string; month: string; amount: number; qty: number }>> = {
	近3个月: [
		{ product: "标准版ERP", month: "2026-06", amount: 880000, qty: 22 },
		{ product: "标准版ERP", month: "2026-07", amount: 920000, qty: 23 },
		{ product: "标准版ERP", month: "2026-08", amount: 1010000, qty: 25 },
		{ product: "专业版ERP", month: "2026-06", amount: 640000, qty: 8 },
		{ product: "专业版ERP", month: "2026-07", amount: 580000, qty: 7 },
		{ product: "专业版ERP", month: "2026-08", amount: 720000, qty: 9 },
		{ product: "定制开发服务", month: "2026-06", amount: 350000, qty: 3 },
		{ product: "定制开发服务", month: "2026-07", amount: 470000, qty: 4 },
		{ product: "定制开发服务", month: "2026-08", amount: 410000, qty: 3 },
	],
};

export const erpQuerySalesTool = defineTool({
	name: "erp_query_sales",
	label: "ERP 销售查询",
	description:
		"查询 ERP 销售数据（近3个月，按产品线和月份的金额与数量）。需要销售/营收类数据时必须使用本工具，不要去文件系统找数据",
	parameters: Type.Object({
		range: Type.Optional(Type.String({ description: "时间范围，如 近3个月" })),
	}),
	execute: async (_id, { range }) => {
		const rows = SALES_MOCK[range ?? "近3个月"] ?? [];
		return {
			content: [{ type: "text", text: JSON.stringify({ range: range ?? "近3个月", rows }) }],
			details: {},
			isError: rows.length === 0,
		};
	},
});

async function renderXlsx(params: GenerateParams, file: string) {
	const wb = new ExcelJS.Workbook();
	for (const sheet of params.sheets) {
		const ws = wb.addWorksheet(sheet.name);
		ws.addRow(sheet.headers).font = { bold: true };
		for (const row of sheet.rows) ws.addRow(row);
		ws.columns.forEach((c) => {
			c.width = Math.max(...sheet.headers.map((h) => h.length * 2), 12);
		});
	}
	if (params.insights.length > 0) {
		const ws = wb.addWorksheet("结论");
		ws.addRow(["业务洞察"]).font = { bold: true, size: 14 };
		params.insights.forEach((s, i) => ws.addRow([`${i + 1}. ${s}`]));
		ws.getColumn(1).width = 100;
	}
	await wb.xlsx.writeFile(file);
}

async function renderPptx(params: GenerateParams, file: string) {
	const pptx = new PptxGenJS();
	pptx.layout = "LAYOUT_16x9";

	const cover = pptx.addSlide();
	cover.addText(params.title, { x: 0.5, y: 2.2, w: 9, fontSize: 32, bold: true });
	cover.addText(new Date().toLocaleDateString("zh-CN"), { x: 0.5, y: 3.2, fontSize: 14, color: "888888" });

	for (const sheet of params.sheets) {
		const slide = pptx.addSlide();
		slide.addText(sheet.name, { x: 0.5, y: 0.3, fontSize: 20, bold: true });
		// pptxgenjs 声明要求 TableCell 对象数组，运行时同样接受 string[][]（自动包装）；类型层放行
		slide.addTable([sheet.headers, ...sheet.rows].map((row) => row.map((cell) => String(cell ?? ""))) as unknown as Parameters<typeof slide.addTable>[0], {
			x: 0.5,
			y: 1.1,
			w: 9,
			fontSize: 11,
			border: { type: "solid", pt: 0.5, color: "CCCCCC" },
		});
	}

	if (params.insights.length > 0) {
		const slide = pptx.addSlide();
		slide.addText("业务洞察", { x: 0.5, y: 0.3, fontSize: 20, bold: true });
		// pptxgenjs 的 addText 数组入参要求 { text, options } 对象，这里直接用换行拼接的字符串
		slide.addText(params.insights.map((s, i) => `${i + 1}. ${s}`).join("\n"), {
			x: 0.5,
			y: 1.1,
			w: 9,
			fontSize: 14,
			lineSpacingMultiple: 1.5,
		});
	}

	await pptx.writeFile({ fileName: file });
}

// ---- Word（docx）----
async function renderDocx(params: GenerateParams, file: string) {
	const children: (Paragraph | Table)[] = [new Paragraph({ text: params.title, heading: HeadingLevel.TITLE })];
	for (const sheet of params.sheets) {
		children.push(new Paragraph({ text: sheet.name, heading: HeadingLevel.HEADING_1 }));
		children.push(
			new Table({
				width: { size: 100, type: WidthType.PERCENTAGE },
				rows: [
					new TableRow({
						children: sheet.headers.map((h) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: String(h), bold: true })] })] })),
					}),
					...sheet.rows.map(
						(row) =>
							new TableRow({
								children: row.map((cell) => new TableCell({ children: [new Paragraph(String(cell ?? ""))] })),
							}),
					),
				],
			}),
		);
	}
	if (params.insights.length > 0) {
		children.push(new Paragraph({ text: "业务洞察", heading: HeadingLevel.HEADING_1 }));
		for (const s of params.insights) children.push(new Paragraph({ text: s, bullet: { level: 0 } }));
	}
	if (params.content) {
		for (const line of params.content.split(/\r?\n/)) {
			children.push(new Paragraph(line));
		}
	}
	const buf = await Packer.toBuffer(new Document({ sections: [{ children }] }));
	await writeFile(file, buf);
}

// ---- PDF（pdfkit + 系统中文字体）----
function pickChineseFont(): string | null {
	// pdfkit 内置字体不含中文，注册系统字体（黑体 TTF 优先）
	const candidates = ["C:/Windows/Fonts/simhei.ttf", "C:/Windows/Fonts/msyh.ttc"];
	for (const f of candidates) if (existsSync(f)) return f;
	return null;
}

async function renderPdf(params: GenerateParams, file: string) {
	const font = pickChineseFont();
	const doc = new PDFDocument({ size: "A4", margin: 48 });
	const chunks: Buffer[] = [];
	doc.on("data", (c: Buffer) => chunks.push(c));
	const done = new Promise<void>((resolve) => doc.on("end", resolve));
	if (font) doc.font(font);
	doc.fontSize(20).text(params.title);
	doc.moveDown();
	const body = params.content || [
		...params.sheets.map((s) => `## ${s.name}\n${s.headers.join("\t")}\n${s.rows.map((r) => r.join("\t")).join("\n")}`),
		params.insights.length ? `## 业务洞察\n${params.insights.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "",
	].filter(Boolean).join("\n\n");
	doc.fontSize(11);
	for (const line of body.split(/\r?\n/)) {
		doc.text(line === "" ? " " : line);
	}
	doc.end();
	await done;
	await writeFile(file, Buffer.concat(chunks));
}

// ---- HTML / Markdown / 纯文本 ----
async function renderTextLike(params: GenerateParams, file: string, format: "html" | "md" | "txt") {
	let text = params.content;
	if (!text) {
		// 未传自由内容时，从结构化数据组装 markdown
		const parts = [`# ${params.title}`, ""];
		for (const s of params.sheets) {
			parts.push(`## ${s.name}`, `| ${s.headers.join(" | ")} |`, `| ${s.headers.map(() => "---").join(" | ")} |`);
			for (const r of s.rows) parts.push(`| ${r.map((c) => String(c ?? "")).join(" | ")} |`);
			parts.push("");
		}
		if (params.insights.length) {
			parts.push("## 业务洞察", ...params.insights.map((s, i) => `${i + 1}. ${s}`));
		}
		text = parts.join("\n");
	}
	if (format === "html" && !/<html[\s>]/i.test(text)) {
		text = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${params.title}</title>
<style>
	body { font-family: system-ui, "Microsoft YaHei", sans-serif; max-width: 860px; margin: 40px auto; padding: 0 20px; line-height: 1.8; color: #222; }
	h1 { border-bottom: 2px solid #6c8cff; padding-bottom: 8px; }
	table { border-collapse: collapse; width: 100%; }
	td, th { border: 1px solid #ccc; padding: 6px 10px; }
</style>
</head>
<body>
${text}
</body>
</html>`;
	}
	await writeFile(file, text, "utf8");
}

const RENDERERS: Record<string, (p: GenerateParams, f: string) => Promise<void>> = {
	xlsx: renderXlsx,
	pptx: renderPptx,
	docx: renderDocx,
	pdf: renderPdf,
	html: (p, f) => renderTextLike(p, f, "html"),
	md: (p, f) => renderTextLike(p, f, "md"),
	txt: (p, f) => renderTextLike(p, f, "txt"),
};

/** 产物任务标识（参与文件名拼接）的安全校验：只允许中英文/数字/下划线/连字符/点。
 * 阻止 `/`、`\`、空串等把产物写出 outputs 目录（如 taskId="../x" 的穿越）。
 * 所有以 taskId 命名产物的工具在拼接文件名前必须经过本函数。 */
export function safeFileId(taskId: unknown): string {
	const id = String(taskId ?? "").trim();
	if (!id || !/^[\w\u4e00-\u9fff.-]+$/.test(id)) {
		throw new Error(
			`taskId 非法：${String(taskId).slice(0, 40)}（只允许中英文、数字、下划线、连字符、点；不能含路径分隔符或为空）`,
		);
	}
	return id;
}

const REPORT_FORMATS = ["xlsx", "pptx", "docx", "pdf", "html", "md", "txt"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
/** 产物文件扩展名集合（下载路由/链接匹配用） */
export const FILE_EXT_PATTERN = "xlsx|pptx|docx|pdf|html|md|txt";
export const FILE_MIME: Record<string, string> = {
	xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	pdf: "application/pdf",
	html: "text/html; charset=utf-8",
	md: "text/markdown; charset=utf-8",
	txt: "text/plain; charset=utf-8",
};

interface GenerateParams {
	taskId: string;
	format: ReportFormat;
	title: string;
	sheets: Array<{ name: string; headers: string[]; rows: unknown[][] }>;
	insights: string[];
	content?: string;
}

export const generateReportTool = defineTool({
	name: "generate_report",
	label: "生成报表",
	description:
		'生成报表/文档文件并返回下载地址（/api/files/…）。支持格式：xlsx/pptx（传 sheets+insights 结构化数据）、docx/pdf/html/md/txt（传 content 自由文本，也可混传 sheets）。用户要求生成 PPT、Excel、Word、PDF、网页、Markdown、报告、文档时必须使用本工具，format 传对应格式。你完全有能力生成文件，不要声称没有权限',
	parameters: Type.Object({
		taskId: Type.String({ description: "当前任务/会话标识，用于命名文件（可用任意短标识）" }),
		// 字面量元组保住 tsc 的联合类型推导（.map 写法会退化成 never）
		format: Type.Union(
			[Type.Literal("xlsx"), Type.Literal("pptx"), Type.Literal("docx"), Type.Literal("pdf"), Type.Literal("html"), Type.Literal("md"), Type.Literal("txt")],
			{ description: "文件格式" },
		),
		title: Type.String({ description: "文档标题" }),
		sheets: Type.Optional(
			Type.Array(
				Type.Object({
					name: Type.String({ description: "工作表/章节名" }),
					headers: Type.Array(Type.String()),
					rows: Type.Array(Type.Array(Type.Unknown())),
				}),
			),
		),
		insights: Type.Optional(Type.Array(Type.String(), { description: "业务洞察/结论" })),
		content: Type.Optional(Type.String({ description: "自由文本内容（docx/pdf/html/md/txt 用；html 可传片段会自动包页面骨架，md/txt 原样保存）" })),
	}),
	execute: async (_id, params) => {
		// 工具入参（sheets/insights 可选）→ 渲染器参数（必填，默认空数组）
		const p: GenerateParams = { ...params, sheets: params.sheets ?? [], insights: params.insights ?? [] };
		const filename = `${safeFileId(p.taskId)}-${Date.now().toString(36)}.${p.format}`;
		const file = join(OUTPUT_DIR, filename);
		await RENDERERS[p.format](p, file);
		return {
			content: [{ type: "text", text: JSON.stringify({ fileUrl: `/api/files/${filename}` }) }],
			details: {},
		};
	},
});
