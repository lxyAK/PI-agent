/**
 * 聊天服务器的通用小件：系统状态工具、工具事件摘要、请求体读取
 * （由 04-web-server 抽出，无状态、不依赖其他 server 模块）
 */
import type { IncomingMessage } from "node:http";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";

// ---- 自定义工具 ----
export const systemStatusTool = defineTool({
	name: "system_status",
	label: "System Status",
	description: "获取服务器 Node 进程的运行状态（运行时长、内存占用）",
	parameters: Type.Object({}),
	execute: async () => ({
		content: [{ type: "text", text: `运行时长: ${Math.round(process.uptime())}s, 内存占用: ${Math.round(process.memoryUsage().rss / 1024 / 1024)}MB` }],
		details: {},
	}),
});

/** 从工具参数里按信息量挑第一个非空字符串压成一行；大参数（如 PPT 代码）只报长度 */
export function toolSummary(name: string, args: unknown): string {
	if (!args || typeof args !== "object") return "";
	const a = args as Record<string, unknown>;
	if (name === "render_pptx_code") return `PPT 渲染（${String(a.code ?? "").length} 字符）`;
	if (name === "render_docx_code") return `Word 渲染（${String(a.code ?? "").length} 字符）`;
	if (name === "render_html_pdf") return `HTML 转 PDF（${String(a.fileUrl ?? "").split("/").pop() ?? ""}）`;
	for (const key of ["path", "file_path", "url", "query", "pattern", "name", "title", "topic", "expression", "command"]) {
		const v = a[key];
		if (typeof v === "string" && v.trim()) {
			const s = v.trim().replace(/\s+/g, " ");
			return s.length > 80 ? s.slice(0, 80) + "…" : s;
		}
	}
	return "";
}

/** 工具结果预览：拼接文本块、压平空白、截 200 字符（图片等二进制块跳过） */
export function resultPreview(result: unknown): string {
	const blocks = ((result as { content?: unknown[] } | undefined)?.content ?? []) as Array<{ type?: string; text?: string }>;
	const text = blocks
		.filter((c) => c.type === "text")
		.map((c) => c.text ?? "")
		.join(" ")
		.replace(/\s+/g, " ")
		.trim();
	return text.length > 200 ? text.slice(0, 200) + "…" : text;
}

/** 读完整请求体为字符串（JSON 解析由调用方按各自语义容错） */
export async function readBody(req: IncomingMessage): Promise<string> {
	let body = "";
	for await (const chunk of req) body += chunk;
	return body;
}
