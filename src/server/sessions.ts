/**
 * 会话管理核心：按用户隔离的会话实例（创建/恢复/重建/回收）、SDK 事件订阅转发、
 * 自管聊天队列、SSE 按用户广播。由 04-web-server 抽出。
 *
 * B 方案（任务后台继续）：切换会话不再打断进行中的回合——旧会话若在流式中则留在后台继续跑，
 * 事件全部带 sid（会话文件路径）由前端按活跃会话过滤；后台会话跑完且队列排空后自动回收。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import type { ServerResponse } from "node:http";
import {
	createAgentSession,
	ModelRuntime,
	SessionManager,
	type AgentSession,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { erpQuerySalesTool, generateReportTool } from "../report-tools";
import { fetchWebTool } from "../fetch-web-tool";
import { makeRenderPptxCodeTool } from "../render-pptx-code-tool";
import { makeRenderDocxCodeTool } from "../render-docx-code-tool";
import { makeRenderHtmlPdfTool } from "../html-pdf-tool";
import { makeImageTools } from "../image-tools";
import { makeFileTools } from "../file-tools";
import { makeBrowserTools, releaseBrowserScope } from "../browser-tools";
import { makeTodoWriteTool, todoOf as foldTodos, type TodoItem } from "../todo-tools";
import { systemStatusTool, toolSummary, resultPreview } from "./helpers";
import { buildLoader } from "./skills";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SESSION_DIR = join(__dirname, "../../.pi-sessions"); // 本项目专属会话目录
await mkdir(SESSION_DIR, { recursive: true });

export const modelRuntime = await ModelRuntime.create();

export interface UserSession {
	email: string;
	session: AgentSession;
	unsubscribe: () => void;
	/** 会话标识（sid）：会话文件绝对路径，SSE 事件与队列都按它路由 */
	sessionFile: string;
	lastActive: number;
}
export const sessionsByKey = new Map<string, UserSession>(); // key = email + "\n" + sessionFile
export const activeKeyByUser = new Map<string, string>(); // email → 当前打开会话的 key
const MAX_IDLE_SESSIONS = 8; // 每用户非活跃、非流式会话的缓存上限（LRU 回收，文件不受影响）

export function sessionKeyOf(email: string, file: string) {
	return email + "\n" + file;
}

/** SessionManager.sessionFile 在类型层标记为 private（运行时可读），经此仅取路径字符串 */
export function sessionFileOf(manager: SessionManager): string {
	return (manager as unknown as { sessionFile?: string }).sessionFile ?? "";
}

/** 用户专属会话目录（email 仅含 @ . - _ 等文件名安全字符，其余替换） */
export function userSessionDir(email: string) {
	return join(SESSION_DIR, email.replace(/[^a-zA-Z0-9@._-]/g, "_"));
}

/** 校验会话路径落在本用户自己的会话目录内（防越权打开/删除他人会话）。
 * 须以 dir+分隔符 为前缀：裸 startsWith 会放过同前缀目录（如 dir=dev@local 时
 * 另一用户 dev@localx 的文件也匹配）。非法返回 null，合法返回 {dir, file}。 */
export function resolveUserSessionPath(email: string, path: string): { dir: string; file: string } | null {
	const dir = userSessionDir(email);
	const normDir = dir.replaceAll("\\", "/");
	const norm = String(path ?? "").replaceAll("\\", "/");
	if (!norm.startsWith(normDir + "/")) return null;
	return { dir, file: String(path) };
}

// ---- 会话侧元数据（置顶等 SDK 不管理的标记）：.pi-sessions/<email>/.meta.json ----
// key=会话文件名（basename）；.meta.json 不以 .jsonl 结尾，SessionManager.list 不会误扫
export interface SessionMetaEntry {
	pinned?: boolean;
	pinnedAt?: number;
}
export type SessionMeta = Record<string, SessionMetaEntry>;
const META_FILE = ".meta.json";

export async function readSessionMeta(email: string): Promise<SessionMeta> {
	try {
		return JSON.parse(await readFile(join(userSessionDir(email), META_FILE), "utf8")) as SessionMeta;
	} catch {
		return {};
	}
}

export async function writeSessionMeta(email: string, meta: SessionMeta) {
	await mkdir(userSessionDir(email), { recursive: true });
	await writeFile(join(userSessionDir(email), META_FILE), JSON.stringify(meta, null, "\t"), "utf8");
}

/** 回收会话实例（可选连同浏览器 Context；文件已落盘，重开时从文件恢复） */
export function disposeEntry(entry: UserSession, releaseBrowser: boolean) {
	entry.unsubscribe();
	entry.session.dispose();
	sessionsByKey.delete(sessionKeyOf(entry.email, entry.sessionFile));
	if (releaseBrowser) releaseBrowserScope(entry.email, entry.sessionFile);
}

/** 每用户闲置会话 LRU：超过上限时回收最久未用的非活跃、非流式会话 */
function pruneIdleSessions(email: string) {
	const idle = [...sessionsByKey.values()]
		.filter((e) => e.email === email && sessionKeyOf(email, e.sessionFile) !== activeKeyByUser.get(email) && !e.session.isStreaming)
		.sort((a, b) => a.lastActive - b.lastActive);
	for (const entry of idle.slice(0, Math.max(0, idle.length - MAX_IDLE_SESSIONS))) disposeEntry(entry, true);
}

export async function createSessionEntry(email: string, manager: SessionManager): Promise<UserSession> {
	const loader = await buildLoader();
	const imageTools = makeImageTools(email);
	const fileTools = makeFileTools(email);
	const sessionFile = sessionFileOf(manager);
	const key = sessionKeyOf(email, sessionFile);
	// todo_write 的转录写入需要会话引用，创建后立即 attach（见 todo-tools）
	const todo = makeTodoWriteTool(email, sessionFile, broadcastTo);
	const { session } = await createAgentSession({
		tools: [
			"read",
			"grep",
			"find",
			"ls",
			// write/edit 由 customTools 提供围栏版（同名覆盖内置）；不列入则会话里根本不出现
			"write",
			"edit",
			"system_status",
			"erp_query_sales",
			"generate_report",
			"render_pptx_code",
			"render_docx_code",
			"render_html_pdf",
			"search_images",
			"fetch_image",
			"fetch_web",
			"todo_write",
			"browser_navigate",
			"browser_snapshot",
			"browser_console",
		],
		// 浏览器三件套/图片管线/PPT 渲染均按用户实例化（闭包绑定 email），保证各用户的页面/登录态/素材互不可见；
		// 浏览器 Context 再按会话隔离（scope=sessionFile）：同一用户多个会话并行跑时不会共用页面互相踩
		// （SDK 的 customTools 泛型不变，具体工具定义统一断言到宽类型；运行时无差异）
		customTools: [
			systemStatusTool,
			erpQuerySalesTool,
			generateReportTool,
			fileTools.writeTool,
			fileTools.editTool,
			fileTools.readTool,
			fileTools.grepTool,
			fileTools.findTool,
			fileTools.lsTool,
			makeRenderPptxCodeTool(imageTools.assetsDir),
			makeRenderDocxCodeTool(imageTools.assetsDir),
			makeRenderHtmlPdfTool(email),
			imageTools.searchImagesTool,
			imageTools.fetchImageTool,
			fetchWebTool,
			todo.tool,
			...makeBrowserTools(email, sessionFile),
		] as unknown as ToolDefinition[],
	resourceLoader: loader,
	sessionManager: manager,
	modelRuntime,
});
	todo.attach(session);
	const unsubscribe = session.subscribe((event) => {
		const sid = sessionFile;
		switch (event.type) {
			case "message_update":
				if (event.assistantMessageEvent.type === "text_delta") {
					broadcastTo(email, { type: "text_delta", sid, delta: event.assistantMessageEvent.delta });
				} else if (event.assistantMessageEvent.type === "thinking_delta") {
					broadcastTo(email, { type: "thinking_delta", sid, delta: event.assistantMessageEvent.delta });
				}
				break;
			case "tool_execution_start":
				// summary 为压缩后的一行摘要（原 args 可能是整段 PPT 代码，不再透传）
				broadcastTo(email, {
					type: "tool_start",
					sid,
					id: event.toolCallId,
					tool: event.toolName,
					summary: toolSummary(event.toolName, event.args),
				});
				break;
				case "tool_execution_end": {
					broadcastTo(email, {
						type: "tool_end",
						sid,
						id: event.toolCallId,
						tool: event.toolName,
						isError: event.isError,
						result: resultPreview(event.result),
					});
					// 产物类工具的结果里带 /api/files/ 下载地址：提取为结构化 file 事件，
					// 前端渲染下载芯片（不再依赖模型在正文贴链接）
					if (!event.isError && (event.toolName === "generate_report" || event.toolName === "render_pptx_code" || event.toolName === "render_docx_code" || event.toolName === "render_html_pdf")) {
						const resultText = ((event.result?.content ?? []) as Array<{ type?: string; text?: string }>)
							.filter((c) => c.type === "text")
							.map((c) => c.text ?? "")
							.join("");
						for (const url of resultText.match(/\/api\/files\/[\w.-]+/g) ?? []) {
							broadcastTo(email, { type: "file", sid, url, name: url.split("/").pop() });
						}
					}
					break;
				}
			case "queue_update":
				// SDK 内部队列事件（steer/followUp）：聊天排队已改为服务端自管队列（见 chatQueueBySid），
				// 此处不再透传，避免与自管队列的 {queue:[...]} 广播格式冲突
				break;
			case "entry_appended":
				// 排队消息开始执行时 SDK 会追加 user 消息条目——以此作为轮次分界：
				// 收尾上一段气泡、开启新气泡，否则排队轮与上一轮会挤进同一段流（agent_end 只在队列排空时发一次）
				if ((event.entry as { message?: { role?: string } })?.message?.role === "user") {
					broadcastTo(email, { type: "turn_end", sid });
					broadcastTo(email, { type: "agent_start", sid });
				}
				break;
			case "agent_end":
				// 回合真正结束——由事件驱动而非 HTTP handler；随后泵该会话自己的排队消息
				broadcastTo(email, { type: "turn_end", sid, usage: usageOf(session) });
				void pumpQueue(key);
				break;
		}
	});
	const entry: UserSession = { email, session, unsubscribe, sessionFile, lastActive: Date.now() };
	sessionsByKey.set(key, entry);
	return entry;
}

/** 取或建指定会话文件的实例（打开历史会话/切回后台会话共用） */
export async function getOrCreateEntry(email: string, manager: SessionManager) {
	const file = sessionFileOf(manager);
	const key = sessionKeyOf(email, file);
	const existing = sessionsByKey.get(key);
	if (existing) return existing;
	return createSessionEntry(email, manager);
}

/** 技能/提示词配置变更后按原会话文件重建实例（保留对话上下文与浏览器登录态） */
export async function rebuildEntry(email: string, manager: SessionManager) {
	const file = sessionFileOf(manager);
	const existing = sessionsByKey.get(sessionKeyOf(email, file));
	if (existing) disposeEntry(existing, false);
	return createSessionEntry(email, manager);
}

/** 切换活跃会话（旧会话不停：流式中的转入后台继续跑） */
export function setActiveEntry(email: string, entry: UserSession) {
	entry.lastActive = Date.now();
	activeKeyByUser.set(email, sessionKeyOf(email, entry.sessionFile));
	pruneIdleSessions(email);
}

/** 惰性获取用户当前活跃会话（首次访问时新建） */
export async function ensureUserSession(email: string) {
	const activeKey = activeKeyByUser.get(email);
	const active = activeKey ? sessionsByKey.get(activeKey) : undefined;
	if (active) {
		active.lastActive = Date.now();
		return active;
	}
	const entry = await createSessionEntry(email, SessionManager.create(process.cwd(), userSessionDir(email)));
	setActiveEntry(email, entry);
	return entry;
}

// ---- 自管聊天队列（按会话路由）：生成中的消息排队（支持编辑/立即执行/取消；SDK 内置队列只读，故自行管理）----
export interface QueuedChat {
	id: string;
	text: string;
}
export const chatQueueBySid = new Map<string, QueuedChat[]>(); // key = sessionKeyOf(email, sessionFile)
const queuePumping = new Set<string>();

/** 本轮回合结束后依次执行该会话的排队消息（每条独立一轮，各自有完整的 agent_end 收尾）；
 *  后台会话（非当前活跃）队列排空后自动回收实例——文件已落盘，重开时从文件恢复 */
export async function pumpQueue(key: string) {
	if (queuePumping.has(key)) return;
	const entry = sessionsByKey.get(key);
	if (!entry || entry.session.isStreaming) return;
	const { email, sessionFile: sid, session } = entry;
	queuePumping.add(key);
	try {
		for (;;) {
			const q = chatQueueBySid.get(key) ?? [];
			const next = q.shift();
			broadcastTo(email, { type: "queue_update", sid, queue: q });
			if (!next || session.isStreaming) break;
			broadcastTo(email, { type: "agent_start", sid });
			try {
				await session.prompt(next.text);
			} catch (err) {
				broadcastPromptError(email, sid, err);
			}
		}
	} finally {
		queuePumping.delete(key);
		// 非活跃会话在后台跑完且无排队：回收实例（活跃会话与浏览器登录态不受影响）
		const cur = sessionsByKey.get(key);
		if (cur && activeKeyByUser.get(email) !== key && !cur.session.isStreaming && (chatQueueBySid.get(key) ?? []).length === 0) {
			disposeEntry(cur, true);
		}
	}
}

/** 技能/提示词配置变更后：重建所有会话实例（保留各自的对话上下文；流式中的后台会话跳过，待其跑完后下次重建生效） */
export async function rebuildAllSessions() {
	for (const entry of [...sessionsByKey.values()]) {
		if (entry.session.isStreaming) continue;
		const file = entry.sessionFile;
		await rebuildEntry(entry.email, file ? SessionManager.open(file, userSessionDir(entry.email), process.cwd()) : SessionManager.create(process.cwd(), userSessionDir(entry.email)));
	}
}

// ---- SSE：按用户分频道，事件只推给本人，不串台 ----
export const clientsByUser = new Map<string, Set<ServerResponse>>();
export function broadcastTo(email: string, payload: Record<string, unknown>) {
	const set = clientsByUser.get(email);
	if (!set || set.size === 0) return;
	const frame = `data: ${JSON.stringify(payload)}\n\n`;
	for (const res of set) {
		try {
			res.write(frame);
		} catch {
			set.delete(res);
		}
	}
}

/** 广播 prompt 执行错误；用户主动停止（abort 类报错）不算错误，不弹横幅 */
export function broadcastPromptError(email: string, sid: string, err: unknown) {
	const message = err instanceof Error ? err.message : String(err);
	if (!/abort|interrupt|cancel/i.test(message)) broadcastTo(email, { type: "error", sid, message });
}

// ---- 消息历史转简结构（前端渲染用）----
export function messageHistory(session: AgentSession) {
	return session.messages
		.filter((m) => m.role === "user" || m.role === "assistant")
		.map((m) => {
			const text =
				typeof m.content === "string"
					? m.content
					: m.content.map((c) => ("text" in c ? c.text : "")).join("");
			// 工具调用轮的 assistant 消息没有正文，带上工具名供前端渲染成徽标行（否则就是空气泡）
			const tools =
				m.role === "assistant"
					? m.content
							.filter((c) => (c as { type?: string }).type === "toolCall")
							.map((c) => String((c as { name?: string }).name ?? "tool"))
					: [];
			return { role: m.role, text, ...(tools.length > 0 ? { tools } : {}) };
		});
}

// ---- 上下文占用（输入栏圆环数据源）----

/** 当前 todo 状态（从会话条目折叠，dsh 投影语义：新回合后为 null）——/api/messages、open 回带 */
export function todoOfSession(session: AgentSession): TodoItem[] | null {
	return foldTodos(session.sessionManager.getEntries());
}

/** SDK getContextUsage 转前端结构；tokens 在压缩后短暂为 null，此时不带回（前端圆环隐藏） */
export function usageOf(session: AgentSession) {
	const u = session.getContextUsage();
	if (!u || u.tokens === null || u.percent === null) return undefined;
	return { used: u.tokens, total: u.contextWindow, percent: u.percent };
}
