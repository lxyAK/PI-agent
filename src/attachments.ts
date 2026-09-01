/**
 * 附件上传处理：保存原件 + 提取可读文本副本
 *
 * 设计：agent 的 read 工具读 docx/pdf/xlsx 二进制只会得到乱码，因此上传时即按类型
 * 提取为 Markdown/纯文本副本（<uuid>.md），注入给 agent 的路径始终是可读副本。
 * 隔离：每用户独立子目录；文件名一律 UUID 重命名（防覆盖、防路径穿越）。
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";

export const UPLOAD_DIR = join(dirname(fileURLToPath(import.meta.url)), "../uploads");
const MAX_SIZE = 20 * 1024 * 1024;

// 白名单：文本类直接可读；文档类上传时提取；图片类仅保存（暂不支持内容提取）
const TEXT_EXTS = new Set(["md", "txt", "csv", "json", "log", "xml", "yml", "yaml", "html", "js", "ts", "py", "sql"]);
const DOC_EXTS = new Set(["xlsx", "docx", "pdf"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"]);

export interface Attachment {
	/** 展示用原始文件名 */
	name: string;
	/** agent 可读文本副本的项目相对路径；图片类为空 */
	readable: string;
	note?: string;
}

function sanitizeEmail(email: string) {
	return email.replace(/[^a-zA-Z0-9@._-]/g, "_");
}

/** xlsx → Markdown 表格（多 sheet 顺序拼接） */
async function xlsxToMarkdown(buf: Buffer): Promise<string> {
	const wb = new ExcelJS.Workbook();
	// exceljs 的声明用旧版 Buffer 泛型，与 @types/node 26 的 Buffer<ArrayBufferLike> 不兼容（运行时无差异）
	await wb.xlsx.load(buf as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
	const out: string[] = [];
	wb.eachSheet((ws) => {
		out.push(`## Sheet: ${ws.name}`);
		ws.eachRow((row) => {
			const cells = (row.values as unknown[]).slice(1).map((v) => {
				if (v == null) return "";
				if (typeof v === "object") {
					const t = (v as { text?: string; result?: unknown }).text ?? (v as { result?: unknown }).result;
					return t == null ? "" : String(t);
				}
				return String(v);
			});
			out.push(`| ${cells.join(" | ")} |`);
		});
		out.push("");
	});
	return out.join("\n");
}

/** 按扩展名提取可读文本；返回 (文本, 备注) */
async function extractText(ext: string, buf: Buffer): Promise<[string, string?]> {
	if (TEXT_EXTS.has(ext)) return [buf.toString("utf8")];
	if (ext === "xlsx") return [await xlsxToMarkdown(buf)];
	if (ext === "docx") {
		// convertToMarkdown 运行时存在但未收录进类型声明（@types/mammoth 只声明了 convertToHtml 等）
		const r = await (mammoth as unknown as { convertToMarkdown: (input: { buffer: Buffer }) => Promise<{ value: string }> }).convertToMarkdown({ buffer: buf });
		return [r.value];
	}
	if (ext === "pdf") {
		// pdf-parse 2.x 类 API：用完 destroy 释放 pdfjs 资源
		const parser = new PDFParse({ data: new Uint8Array(buf) });
		try {
			return [(await parser.getText()).text];
		} finally {
			await parser.destroy();
		}
	}
	if (IMAGE_EXTS.has(ext)) return ["（图片文件，暂不支持内容提取）", "图片仅保存，agent 暂不能读取图片内容"];
	return [buf.toString("utf8")];
}

/** 保存单个附件：原件 + 可读副本；ext 白名单外抛错 */
export async function saveAttachment(email: string, filename: string, buf: Buffer): Promise<Attachment> {
	const ext = extname(filename).slice(1).toLowerCase();
	if (!TEXT_EXTS.has(ext) && !DOC_EXTS.has(ext) && !IMAGE_EXTS.has(ext)) {
		throw new Error(`不支持的文件类型 .${ext}（支持文档/文本/图片）`);
	}
	if (buf.length > MAX_SIZE) throw new Error(`文件超过 20MB 上限`);

	const dir = join(UPLOAD_DIR, sanitizeEmail(email));
	await mkdir(dir, { recursive: true });
	const id = randomUUID();

	// 原件留档（未来多模态/重提取可用）；副本给 agent 读
	await writeFile(join(dir, `${id}.${ext}`), buf);
	const [text, note] = await extractText(ext, buf);
	const copyName = `${id}.md`;
	await writeFile(join(dir, copyName), `# 附件原文：${filename}\n\n${text}`, "utf8");

	return {
		name: filename,
		readable: `uploads/${sanitizeEmail(email)}/${copyName}`,
		...(note ? { note } : {}),
	};
}
