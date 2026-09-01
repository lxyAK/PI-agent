/**
 * 网页抓取工具：让 agent 能读取在线文档/网页内容（HTML 自动转 Markdown），
 * 与 generate_report 组合即可实现"网页资料 → PPT/报告"。
 *
 * 约束：
 *   - 仅支持 http(s) 地址，拒绝其他协议
 *   - 拒绝本机名与解析到私网/保留地址的域名（防 SSRF：agent 不得指挥服务器访问内网或自身接口）
 *   - 响应文本超长时截断，防止撑爆模型上下文
 *   - 出网走 undici 显式代理（Node fetch 不读代理环境变量，与 04-web-server 同款处理）
 */
import { lookup } from "node:dns/promises";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import TurndownService from "turndown";

const MAX_TEXT_CHARS = 50_000;
const TIMEOUT_MS = 30_000;

const PROXY = process.env.OAUTH_PROXY ?? process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? "";
const proxyAgent = PROXY ? new ProxyAgent(PROXY) : undefined;

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
// @types/turndown 的 remove 只认 HTML 标签名，svg 在 SVG 标签表里；运行时同样是 tag 选择器
turndown.remove(["script", "style", "noscript", "iframe", "svg"] as unknown as Parameters<typeof turndown.remove>[0]);

function textResult(text: string, isError = false) {
	return {
		content: [{ type: "text" as const, text }],
		details: {},
		...(isError ? { isError } : {}),
	};
}

/** 私网/保留地址判定：IPv4 各保留段 + IPv6 本地/唯一本地/链路本地；格式异常按私网处理（image-tools 复用） */
export function isPrivateAddress(ip: string): boolean {
	if (ip.includes(":")) {
		const v6 = ip.toLowerCase().split("%")[0];
		return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
	}
	const parts = ip.split(".").map(Number);
	if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
	const [a, b] = parts;
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 169 && b === 254) || // 链路本地（含云元数据 169.254.169.254）
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168)
	);
}

export const fetchWebTool = defineTool({
	name: "fetch_web",
	label: "网页阅读",
	description:
		"抓取指定 URL 的网页/在线文档内容并转为 Markdown 文本（支持 html/md/txt/json 页面）。" +
		"用户给出网址、要求引用在线资料、或需要基于某网页做总结/PPT/报告时必须先用本工具获取内容，" +
		"不要声称无法联网。不支持 PDF 二进制和需要登录的页面。",
	parameters: Type.Object({
		url: Type.String({ description: "完整网址，必须含 http:// 或 https:// 前缀" }),
	}),
	execute: async (_id, { url }) => {
		let parsed: URL;
		try {
			parsed = new URL(url);
		} catch {
			return textResult(`URL 无效：${url}`, true);
		}
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			return textResult("仅支持 http/https 地址", true);
		}
		// SSRF 防护：先拦本机名，再做 DNS 解析校验（域名解析到私网 IP 也拦；IP 字面量经 lookup 原样返回）。
		// 注：走代理出网时由代理解析域名，此校验为尽力而为的本地防线
		const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
		if (host === "localhost" || host.endsWith(".localhost")) {
			return textResult("不允许访问本机/内网地址", true);
		}
		try {
			const addrs = await lookup(host, { all: true });
			if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) {
				return textResult(`不允许访问内网地址（${host}）`, true);
			}
		} catch {
			return textResult(`域名解析失败：${host}`, true);
		}
		try {
			const res = await undiciFetch(url, {
				dispatcher: proxyAgent,
				signal: AbortSignal.timeout(TIMEOUT_MS),
				headers: {
					// 部分站点会拒绝无 UA 或 SDK 特征的请求，带常规浏览器 UA 提高成功率
					"user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36",
					"accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
				},
			});
			if (!res.ok) return textResult(`抓取失败：HTTP ${res.status} ${res.statusText}`, true);
			const ctype = (res.headers.get("content-type") ?? "").toLowerCase();
			if (/pdf|zip|octet-stream|image|video|audio|word|spreadsheet|presentation/.test(ctype)) {
				return textResult(`不支持的文件类型（${ctype.split(";")[0]}）：仅支持网页/纯文本类内容`, true);
			}
			const raw = await res.text();
			const text = /html/.test(ctype) ? turndown.turndown(raw) : raw.trim();
			const clipped =
				text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n\n[...内容过长，已截断]` : text;
			return textResult(`# 来源：${url}\n\n${clipped || "（页面无正文内容）"}`);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return textResult(`抓取失败：${msg}（若是国外站点可能需要代理，检查 .env 的 OAUTH_PROXY）`, true);
		}
	},
});
