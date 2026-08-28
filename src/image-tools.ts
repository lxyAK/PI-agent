/**
 * 图片素材管线（按用户隔离）：search_images 从 Wikimedia Commons 搜真实图片，
 * fetch_image 下载到用户素材目录并返回预览图供模型挑选，PPT 代码里用 loadImage() 嵌入。
 *
 * 对齐 dsh 会话实证的素材工作流（web 搜资料 → 下载真实图 → 挑选 → 嵌入），
 * 但下载仅限 wikimedia/wikipedia 域（许可干净 + 收窄攻击面），SSRF 校验与 fetch_web 同款。
 */
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { isPrivateAddress } from "./fetch-web-tool";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROXY = process.env.OAUTH_PROXY ?? process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? "";
const proxyAgent = PROXY ? new ProxyAgent(PROXY) : undefined;
const TIMEOUT_MS = 30_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function textResult(text: string, isError = false) {
	return {
		content: [{ type: "text" as const, text }],
		details: {},
		...(isError ? { isError } : {}),
	};
}

/** wikimedia/wikipedia 域名 + 私网校验（防 SSRF） */
async function assertSafeWikimediaUrl(raw: string) {
	const parsed = (() => {
		try {
			return new URL(raw);
		} catch {
			return null;
		}
	})();
	if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
		throw new Error("仅支持 http/https 地址");
	}
	const host = parsed.hostname.toLowerCase();
	if (!/(^|\.)wikimedia\.org$|(^|\.)wikipedia\.org$/.test(host)) {
		throw new Error("图片下载仅支持 wikimedia.org / wikipedia.org 域（search_images 结果均为该域）");
	}
	const addrs = await lookup(host, { all: true });
	if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) {
		throw new Error(`不允许访问内网地址（${host}）`);
	}
}

export function makeImageTools(email: string) {
	const assetsDir = join(__dirname, "../uploads", email.replace(/[^a-zA-Z0-9@._-]/g, "_"), "assets");

	const searchImagesTool = defineTool({
		name: "search_images",
		label: "图片搜索",
		description:
			"搜索 Wikimedia Commons 上的真实图片（高质量、许可干净，适合做 PPT 插图/封面）。" +
			"返回候选列表（文件名、尺寸、许可、下载直链、详情页）。选中后用 fetch_image 下载。中文关键词效果一般时可换英文再搜。",
		parameters: Type.Object({
			query: Type.String({ description: "搜索关键词（英文命中率更高，如 Mogao Caves mural）" }),
			limit: Type.Optional(Type.Number({ description: "候选数量，默认 8，上限 12" })),
		}),
		execute: async (_id, { query, limit }) => {
			const n = Math.min(Math.max(Number(limit) || 8, 1), 12);
			const params = new URLSearchParams({
				action: "query",
				format: "json",
				generator: "search",
				gsrsearch: `filetype:bitmap ${query}`,
				gsrnamespace: "6",
				gsrlimit: String(n),
				prop: "imageinfo",
				iiprop: "url|size|mime|extmetadata",
				iiurlwidth: "1600",
			});
			try {
				const res = await undiciFetch(`https://commons.wikimedia.org/w/api.php?${params}`, {
					dispatcher: proxyAgent,
					signal: AbortSignal.timeout(TIMEOUT_MS),
					headers: { "user-agent": "pi-sdk-demo/1.0 (report agent)" },
				});
				if (!res.ok) return textResult(`搜索失败：HTTP ${res.status}`, true);
				const data = (await res.json()) as {
					query?: {
						pages?: Record<
							string,
							{
								title: string;
								index?: number;
								imageinfo?: Array<{
									thumburl?: string;
									url?: string;
									width?: number;
									height?: number;
									mime?: string;
									descriptionurl?: string;
									extmetadata?: Record<string, { value?: string }>;
								}>;
							}
						>;
					};
				};
				const pages = Object.values(data.query?.pages ?? {})
					.filter((p) => p.imageinfo?.[0]?.thumburl)
					.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
				if (pages.length === 0) return textResult(`没有找到"${query}"的图片，建议换英文关键词或换一个描述角度`, true);
				const lines = pages.map((p, i) => {
					const info = p.imageinfo![0];
					const meta = info.extmetadata ?? {};
					const strip = (s?: string) => (s ? s.replace(/<[^>]+>/g, "").trim().slice(0, 40) : "");
					return [
						`${i + 1}. ${p.title.replace(/^File:/, "")}`,
						`   尺寸 ${info.width}×${info.height}｜${info.mime?.split("/")[1] ?? "?"}｜许可 ${strip(meta.LicenseShortName?.value) || "?"}｜作者 ${strip(meta.Artist?.value) || "?"}`,
						`   下载直链 ${info.thumburl}`,
						`   详情页 ${info.descriptionurl}`,
					].join("\n");
				});
				return textResult(`"${query}" 的图片候选（fetch_image 传下载直链，挑分辨率高、构图合适的）：\n\n${lines.join("\n")}`);
			} catch (err) {
				return textResult(`搜索失败：${err instanceof Error ? err.message : String(err)}`, true);
			}
		},
	});

	const fetchImageTool = defineTool({
		name: "fetch_image",
		label: "图片下载",
		description:
			"下载一张图片到素材库并返回预览（供确认画面内容和质量），PPT 代码中用 addImage({ data: loadImage(\"文件名\") }) 嵌入。仅支持 wikimedia/wikipedia 域（search_images 的直链即符合）。",
		parameters: Type.Object({
			url: Type.String({ description: "search_images 返回的下载直链" }),
		}),
		execute: async (_id, { url }) => {
			try {
				await assertSafeWikimediaUrl(url);
				const res = await undiciFetch(url, {
					dispatcher: proxyAgent,
					signal: AbortSignal.timeout(TIMEOUT_MS),
					headers: { "user-agent": "pi-sdk-demo/1.0 (report agent)" },
				});
				if (!res.ok) return textResult(`下载失败：HTTP ${res.status}`, true);
				const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
				if (mime !== "image/jpeg" && mime !== "image/png") {
					return textResult(`不支持的图片类型（${mime}）：仅支持 jpeg/png，请从候选里换一张`, true);
				}
				const buf = Buffer.from(await res.arrayBuffer());
				if (buf.length > MAX_IMAGE_BYTES) return textResult("图片超过 10MB 上限，请换较小的候选", true);
				const ext = mime === "image/png" ? "png" : "jpg";
				const asset = `${randomUUID().slice(0, 8)}.${ext}`;
				await mkdir(assetsDir, { recursive: true });
				await writeFile(join(assetsDir, asset), buf);
				return {
					content: [
						{
							type: "text" as const,
							text: `已保存素材 ${asset}（${(buf.length / 1024).toFixed(0)}KB，${mime}）。预览图见下；确认可用后，在 PPT 代码中 addImage({ data: loadImage("${asset}"), x, y, w, h, sizing: { type: "cover", w, h } })。`,
						},
						{ type: "image" as const, data: buf.toString("base64"), mimeType: mime },
					],
					details: {},
				};
			} catch (err) {
				return textResult(`下载失败：${err instanceof Error ? err.message : String(err)}`, true);
			}
		},
	});

	return { searchImagesTool, fetchImageTool, assetsDir };
}
