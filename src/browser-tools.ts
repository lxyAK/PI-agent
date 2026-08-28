/**
 * 浏览器工具链：browser_navigate / browser_snapshot / browser_console
 *
 * 让 agent 能驱动真实无头浏览器读取 JS 渲染站点的内容（fetch_web 服务端抓取的补充，
 * 分工规则见 DEFAULT_CUSTOM_PROMPT：静态页面优先 fetch_web，交互/动态渲染才走本工具链）。
 *   - browser_navigate  打开 URL
 *   - browser_snapshot  读取页面无障碍结构树（YAML 文本，与主流 agent 浏览器工具同语义）
 *   - browser_console   在当前页面执行任意 JS 表达式提取内容（如 document.body.innerText）
 *
 * 隔离与资源策略：
 *   - 按登录用户隔离：每人独立 Chromium Context（cookie/storage 不串台）
 *   - Chromium 进程全局惰性启动：首次有用户调用才拉起，纯聊天场景零开销
 *   - 页面异常自动销毁重建（下olk一次调用自愈）；输出超长截断防止撑爆模型上下文
 */
import { chromium, type Browser, type Page } from "playwright";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";

const NAV_TIMEOUT_MS = 30_000;
const SNAPSHOT_MAX_CHARS = 50_000;
const CONSOLE_MAX_CHARS = 20_000;

// headless UA 自带 "HeadlessChrome" 字样易触发反爬，伪装成常规 Chrome（同 fetch_web 思路）
const USER_AGENT =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

let browserPromise: Promise<Browser> | null = null;
function getBrowser(): Promise<Browser> {
	browserPromise ??= chromium.launch({ headless: true });
	return browserPromise;
}

// 每会话常驻一个 page（scope = 会话文件路径；同一用户多个会话并行跑时互不共用页面，
// cookie/storage 随会话保留，切回时接着用）
const pagesByScope = new Map<string, Promise<Page>>();
function scopeKey(email: string, scope: string) {
	return email + "\n" + scope;
}
async function getScopePage(email: string, scope: string): Promise<Page> {
	const key = scopeKey(email, scope);
	let cached = pagesByScope.get(key);
	if (!cached) {
		cached = (async () => {
			const context = await (await getBrowser()).newContext({ userAgent: USER_AGENT });
			return context.newPage();
		})();
		pagesByScope.set(key, cached);
	}
	return cached;
}

/** 页面崩溃/导航失败时丢弃缓存 page，下次调用自动重建（最多重试一次） */
async function withScopePage<T>(email: string, scope: string, fn: (page: Page) => Promise<T>): Promise<T> {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			return await fn(await getScopePage(email, scope));
		} catch (err) {
			pagesByScope.delete(scopeKey(email, scope));
			if (attempt === 1) throw err;
		}
	}
	throw new Error("unreachable");
}

/** 释放某会话的浏览器 Context（后台会话跑完回收时调用；活跃会话不受影响） */
export function releaseBrowserScope(email: string, scope: string) {
	const key = scopeKey(email, scope);
	const cached = pagesByScope.get(key);
	if (!cached) return;
	pagesByScope.delete(key);
	void cached.then(
		(page) => void page.context().close().catch(() => {}),
		() => {},
	);
}

function textResult(text: string, isError = false) {
	return {
		content: [{ type: "text" as const, text }],
		details: {},
		...(isError ? { isError } : {}),
	};
}

function clip(text: string, max: number) {
	return text.length > max ? `${text.slice(0, max)}\n\n[...输出过长，已截断]` : text;
}

/**
 * 为指定用户构建一套浏览器工具（依赖 email + scope 定位其专属 page；
 * scope 为会话文件路径：多会话并行时各用各的 Context，同会话重建（技能变更）时登录态保留）
 */
export function makeBrowserTools(email: string, scope: string) {
	const browserNavigateTool = defineTool({
		name: "browser_navigate",
		label: "浏览器打开",
		description:
			"在无头浏览器中打开网页（支持 JS 渲染站点）。适合 fetch_web 抓不到正文的站点、" +
			"需要点击/滚动交互、或需要登录态后的页面。打开后用 browser_snapshot 查看结构、" +
			"browser_console 执行 JS 提取正文。",
		parameters: Type.Object({
			url: Type.String({ description: "完整网址，必须含 http:// 或 https:// 前缀" }),
		}),
		execute: async (_id, { url }) =>
			withScopePage(email, scope, async (page) => {
				let parsed: URL;
				try {
					parsed = new URL(url);
				} catch {
					return textResult(`URL 无效：${url}`, true);
				}
				if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
					return textResult("仅支持 http/https 地址", true);
				}
				const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
				return textResult(
					`已打开：${page.url()}「${await page.title()}」${resp ? `（HTTP ${resp.status()}）` : ""}\n` +
						"接下来可用 browser_snapshot 查看页面结构树，或用 browser_console 执行 JS 取正文。",
				);
			}).catch((err: unknown) =>
				textResult(`打开失败：${err instanceof Error ? err.message : String(err)}`, true),
			),
	});

	const browserSnapshotTool = defineTool({
		name: "browser_snapshot",
		label: "浏览器快照",
		description: "读取当前浏览器页面的无障碍结构树（YAML）：元素角色、名称、层级。用于了解页面结构、找按钮链接，或正文较短时直接阅读。",
		parameters: Type.Object({}),
		execute: async () =>
			withScopePage(email, scope, async (page) => {
				const snap = await page.locator("body").ariaSnapshot();
				return textResult(clip(snap || "（页面无可见内容）", SNAPSHOT_MAX_CHARS));
			}).catch((err: unknown) =>
				textResult(`快照失败：${err instanceof Error ? err.message : String(err)}（是否尚未 browser_navigate？）`, true),
			),
	});

	const browserConsoleTool = defineTool({
		name: "browser_console",
		label: "浏览器执行JS",
		description:
			"在当前浏览器页面内执行任意 JavaScript 表达式并返回结果。提取长文正文的惯用法：" +
			'document.body.innerText 或定位文章容器如 document.querySelector("#js_content")?.innerText，' +
			"配合 .slice(0, 20000) 控制长度。",
		parameters: Type.Object({
			expression: Type.String({ description: '要执行的 JS 表达式，如 "document.body.innerText.slice(0, 20000)"' }),
		}),
		execute: async (_id, { expression }) =>
			withScopePage(email, scope, async (page) => {
				const value = await page.evaluate(expression);
				let out: string;
				if (typeof value === "string") {
					out = value;
				} else {
					try {
						out = JSON.stringify(value, null, 2) ?? String(value);
					} catch {
						out = String(value);
					}
				}
				if (!out.trim()) return textResult("表达式执行成功，但返回值为空（注意 innerText 只含可见文本；canvas 渲染的表格内容不在 DOM 中）");
				return textResult(clip(out, CONSOLE_MAX_CHARS));
			}).catch((err: unknown) =>
				textResult(`执行失败：${err instanceof Error ? err.message : String(err)}（是否尚未 browser_navigate？）`, true),
			),
	});

	return [browserNavigateTool, browserSnapshotTool, browserConsoleTool];
}
