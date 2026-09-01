import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, type ChatMessage, type ContextUsageInfo, type QueuedChat, type TodoItem, type UploadedFile } from "./api";
import { ModelSelect } from "./ModelSelect";

/** Markdown 渲染：/api/files 产物路径转成下载链接后交给 react-markdown（GFM 表格/删除线等） */
function Markdown({ text }: { text: string }) {
	const md = text.replace(
		/(^|[^[(])(\/api\/files\/[\w.-]+(?:\.xlsx|\.pptx|\.docx|\.pdf|\.html|\.md|\.txt))/g,
		(_, prefix, url) => `${prefix}[⬇ 下载 ${url.split("/").pop()}](${url})`,
	);
	return (
		<div className="md">
			<ReactMarkdown remarkPlugins={[remarkGfm]}>{md}</ReactMarkdown>
		</div>
	);
}

/** 进行中的一轮：思考、工具卡片、流式文本、排队消息、产物文件 */
interface Streaming {
	thinking: string;
	text: string;
	tools: Array<{ id?: string; name: string; summary: string; done: boolean; fail: boolean; result?: string }>;
	queue: QueuedChat[];
	files: Array<{ name: string; url: string }>;
	/** 本轮开始时刻（毫秒），turn_end 落袋时随消息带走 */
	ts: number;
	/** 用户点了停止：流式气泡立即显示"已中断"，turn_end 封口时带入消息 */
	interrupted: boolean;
	/** 切回仍在后台生成的会话：只显示占位状态，完成时整段从服务端重取（错过切走前的增量） */
	background?: boolean;
}

/** 工具折叠卡片：折叠态一行（状态图标+工具名+参数摘要），展开看结果预览；历史消息无数据仍用徽标行 */
function ToolRow({ t }: { t: Streaming["tools"][number] }) {
	const [open, setOpen] = useState(false);
	return (
		<div className={"tool-card" + (t.fail ? " fail" : "")}>
			<button type="button" className="tool-card-head" onClick={() => setOpen(!open)}>
				<span className={"tool-ico " + (t.fail ? "fail" : t.done ? "done" : "running")}>
					{t.fail ? "✕" : t.done ? "✓" : "◌"}
				</span>
				<span className="tool-name">{t.name}</span>
				{t.summary && <span className="tool-summary">{t.summary}</span>}
				{t.result && <span className="tool-chev">{open ? "▲" : "▼"}</span>}
			</button>
			{open && t.result && <div className="tool-result">{t.result}</div>}
		</div>
	);
}

/** 30 秒一跳的时钟：驱动相对时间标签刷新（挂整个消息列表，一次重渲染） */
function useNow(): number {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(t);
	}, []);
	return now;
}

/** 相对时间：刚刚 / N 分钟前 / 今天 HH:mm / 昨天 HH:mm / M月d日 HH:mm */
function relTime(ts: number, now: number): string {
	const diff = now - ts;
	if (diff < 60_000) return "刚刚";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
	const d = new Date(ts);
	const hm = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
	if (d.toDateString() === new Date(now).toDateString()) return hm;
	if (d.toDateString() === new Date(now - 86_400_000).toDateString()) return `昨天 ${hm}`;
	return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** 复制文本：优先异步 clipboard API，webview 拒绝时退回隐藏 textarea + execCommand */
async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		const ta = document.createElement("textarea");
		ta.value = text;
		ta.style.position = "fixed";
		ta.style.opacity = "0";
		document.body.appendChild(ta);
		ta.select();
		try {
			return document.execCommand("copy");
		} catch {
			return false;
		} finally {
			ta.remove();
		}
	}
}

/** 复制按钮：点击后 1.5s 内显示"已复制/复制失败"反馈（clipboard 需安全上下文，localhost 满足） */
function CopyBtn({ text }: { text: string }) {
	const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
	return (
		<button
			type="button"
			className="copy-btn"
			title="复制消息原文"
			onClick={async () => {
				const ok = await copyText(text);
				setState(ok ? "ok" : "fail");
				setTimeout(() => setState("idle"), 1500);
			}}
		>
			{state === "ok" ? "✓ 已复制" : state === "fail" ? "⚠ 复制失败" : "⧉ 复制"}
		</button>
	);
}

/** 气泡底部一行：中断标记 + 相对时间 + 复制按钮（无内容可展示时整行不渲染） */
function MsgFoot({ m, now }: { m: ChatMessage; now: number }) {
	if (!m.text && !m.ts && !m.interrupted) return null;
	return (
		<div className="msg-foot">
			{m.interrupted && <span className="interrupt-mark">⛔ 已中断</span>}
			{m.ts ? <span className="msg-time">{relTime(m.ts, now)}</span> : null}
			{m.text && <CopyBtn text={m.text} />}
		</div>
	);
}

/** 产物文件芯片行：点击即下载（url 为后端 /api/files 直链） */
function FileChips({ files }: { files?: Array<{ name: string; url: string }> }) {
	if (!files?.length) return null;
	return (
		<div className="file-chips">
			{files.map((f) => (
				<a key={f.url} className="file-chip" href={f.url} download>
					⬇ {f.name}
				</a>
			))}
		</div>
	);
}

function MessageBubble({ m, now }: { m: ChatMessage; now: number }) {
	// 用户消息保持纯文本（所见即所得），assistant 消息按 Markdown 渲染
	if (m.role === "user")
		return (
			<div className="msg user">
				{m.text}
				<MsgFoot m={m} now={now} />
			</div>
		);
	// 工具调用轮：无正文只有工具名，渲染为徽标行（与流式工具徽标同款样式）
	const tools = m.tools ?? [];
	if (!m.text && tools.length === 0 && (m.files?.length ?? 0) === 0 && !m.interrupted) return null;
	return (
		<div className="msg assistant">
			{tools.length > 0 && (
				<div className="tools">
					{tools.map((name, i) => (
						<span key={i} className="tool done">
							⚙ {name}
						</span>
					))}
				</div>
			)}
			{m.text && <Markdown text={m.text} />}
			<FileChips files={m.files} />
			<MsgFoot m={m} now={now} />
		</div>
	);
}

/** 思考过程：默认折叠，流式时标题旁滚动显示末行让进度可见，点击展开查看 */
function ThinkingBlock({ text, streaming }: { text: string; streaming: boolean }) {
	const [open, setOpen] = useState(false);
	const tail = streaming && !open ? lastLine(text) : "";
	return (
		<div className="thinking-wrap">
			<button type="button" className="thinking-header" onClick={() => setOpen(!open)}>
				<span className={"thinking-label" + (streaming ? " pulsing" : "")}>
					{streaming ? "🧠 思考中…" : "🧠 思考过程"}
				</span>
				{tail && <span className="thinking-tail">{tail}</span>}
				<span className="thinking-toggle">{open ? "收起 ▲" : "展开 ▼"}</span>
			</button>
			{open && <div className="thinking">{text}</div>}
		</div>
	);
}

/** 思考末行：最后一个非空行，超长取尾部 60 字符（展示"此刻在想什么"） */
function lastLine(text: string): string {
	const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
	const last = lines[lines.length - 1] ?? "";
	return last.length > 60 ? "…" + last.slice(-60) : last;
}

/** 排队消息卡片：⏳ 内容 + ⚡立即 / ✏️编辑 / ×取消；编辑为行内 textarea */
function QueuedItem({ item }: { item: QueuedChat }) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(item.text);
	if (editing)
		return (
			<div className="queue-item editing">
				<textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} autoFocus />
				<div className="q-edit-actions">
					<button
						type="button"
						className="primary"
						onClick={async () => {
							await api.queueUpdate(item.id, draft);
							setEditing(false);
						}}
					>
						保存
					</button>
					<button
						type="button"
						onClick={() => {
							setDraft(item.text);
							setEditing(false);
						}}
					>
						取消
					</button>
				</div>
			</div>
		);
	return (
		<div className="queue-item">
			<span className="q-mark">⊕</span>
			<span className="q-text">{item.text}</span>
			<span className="q-actions">
				<button type="button" title="立即执行（插话打断当前回复优先处理）" onClick={() => void api.queuePromote(item.id)}>
					↑
				</button>
				<button type="button" title="修改排队内容" onClick={() => setEditing(true)}>
					✏️
				</button>
				<button type="button" title="从队列移除" onClick={() => void api.queueRemove(item.id)}>
					🗑️
				</button>
			</span>
		</div>
	);
}

/** 计划面板（复刻 dsh TodoPanel）：12px 卡 + 三态图标行；数据=todo_write 快照（SSE todo 事件/打开会话回带） */
function TodoPanel({ todos }: { todos: TodoItem[] }) {
	const [open, setOpen] = useState(true);
	if (todos.length === 0) return null;
	const done = todos.filter((t) => t.status === "completed").length;
	return (
		<div className="todo-panel">
			<div className="todo-body">
				<button type="button" className="todo-header" onClick={() => setOpen(!open)}>
					<span className="todo-lead">▤</span>
					<span className="todo-title">计划</span>
					<span className="todo-progress">
						{done}/{todos.length} 已完成
					</span>
					<span className="todo-chev">{open ? "▾" : "▸"}</span>
				</button>
				{open && (
					<ul className="todo-list">
						{todos.map((t, i) => (
							<li key={i} className="todo-item">
								<span className={"todo-glyph " + t.status}>{t.status === "completed" ? "✓" : t.status === "in_progress" ? "◌" : "○"}</span>
								<span className="todo-content">{t.content}</span>
							</li>
						))}
					</ul>
				)}
			</div>
		</div>
	);
}

/** 会话统计行（复刻 dsh StatsLine）：三级灰小字居中；数据待 usage 事件接入 */
function StatsLine({ stats }: { stats: { tokens: string; cost: string; context: string } | null }) {
	if (!stats) return null;
	return (
		<div className="stats-line">
			{stats.tokens} tokens<span className="sep">·</span>累计 {stats.cost}
			<span className="sep">·</span>上下文 {stats.context}
		</div>
	);
}

/** token 数紧凑格式（dsh StatsLine.formatTokens）：<1K 原值 / <1M x.xK / ≥1M x.xM */
function formatTokens(n: number): string {
	const scaled = (v: number): string => (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
	if (n < 1_000) return String(n);
	if (n < 1_000_000) return `${scaled(n / 1_000)}K`;
	return `${scaled(n / 1_000_000)}M`;
}

/** 圆环几何（dsh ContextMeter）：14px 视窗、2px 描边、r=5.5 */
const CTX_RADIUS = 5.5;
const CTX_CIRCUMFERENCE = 2 * Math.PI * CTX_RADIUS;

/** 上下文容量圆环（复刻 dsh ContextMeter）：发送钮旁 14px 圆环按占用填充，点击弹占用面板 */
function ContextMeter({ usage }: { usage?: ContextUsageInfo }) {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLSpanElement | null>(null);
	// 数据消失（切会话/模型或压缩后暂无估值）时收起面板
	useEffect(() => {
		if (!usage && open) setOpen(false);
	}, [usage, open]);
	// 面板外点击 / Esc 关闭
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			if (e.target instanceof Node && rootRef.current?.contains(e.target) === true) return;
			setOpen(false);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);
	if (!usage) return null;
	const percent = Math.min(100, Math.round(usage.percent));
	return (
		<span ref={rootRef} className="ctx-meter">
			<button
				type="button"
				className="ctx-trigger"
				title={`上下文已用 ${percent}%`}
				aria-label={`上下文已用 ${percent}%`}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
					<circle className="ctx-track" cx="7" cy="7" r={CTX_RADIUS} />
					<circle
						className="ctx-fill"
						cx="7"
						cy="7"
						r={CTX_RADIUS}
						strokeDasharray={`${(CTX_CIRCUMFERENCE * percent) / 100} ${CTX_CIRCUMFERENCE}`}
						transform="rotate(-90 7 7)"
					/>
				</svg>
			</button>
			{open && (
				<div className="ctx-panel" role="dialog" aria-label="上下文用量">
					<div className="ctx-panel-header">
						<span>上下文已用</span>
						<span className="ctx-percent">{percent}%</span>
						<span className="ctx-figures">
							~{formatTokens(usage.used)} / {formatTokens(usage.total)}
						</span>
					</div>
					<div className="ctx-bar">
						<div className="ctx-segment" style={{ width: `${percent}%` }} />
					</div>
				</div>
			)}
		</span>
	);
}

function StreamingBubble({ s }: { s: Streaming }) {
	return (
		<div className="msg assistant">
			{s.thinking && <ThinkingBlock text={s.thinking} streaming={true} />}
			{s.tools.length > 0 && (
				<div className="tools cards">
					{s.tools.map((t, i) => (
						<ToolRow key={t.id ?? i} t={t} />
					))}
				</div>
			)}
			{s.queue.length > 0 && (
				<div className="queue-list">
					{s.queue.map((q) => (
						<QueuedItem key={q.id} item={q} />
					))}
					<button
						type="button"
						className="q-promote-all"
						title="Ctrl+Enter 插话发送全部排队消息"
						onClick={() => void api.queuePromoteAll()}
					>
						↑ 全部插话发送（{s.queue.length}）
					</button>
				</div>
			)}
			{s.text ? (
				<Markdown text={s.text} />
			) : (
				<span className="cursor" />
			)}
			{s.text && <span className="cursor" />}
			{s.background && !s.text && !s.thinking && s.tools.length === 0 && (
				<div className="bg-running">⤿ 本会话正在后台生成，完成后自动展示…</div>
			)}
			{s.interrupted && (
				<div className="msg-foot">
					<span className="interrupt-mark">⛔ 已中断，等待收尾…</span>
				</div>
			)}
			<FileChips files={s.files} />
		</div>
	);
}

export function ChatView() {
	const [messages, setMessages] = useState<ChatMessage[] | "loading">("loading");
	const [streaming, setStreaming] = useState<Streaming | null>(null);
	const [busy, setBusy] = useState(false);
	const [connected, setConnected] = useState(false);
	const [errors, setErrors] = useState<string[]>([]);
	// 当前会话标识（后端 sessionFile 绝对路径，含按用户隔离的目录），草稿按它分存；
	// 同时是 SSE 事件的会话路由键（sid）——非本会话的事件（后台运行的其它会话）不入当前视图
	const [sessionKey, setSessionKey] = useState("");
	const sidRef = useRef("");
	const now = useNow();
	const chatRef = useRef<HTMLDivElement>(null);
	// TODO 计划面板：数据=todo_write 快照（SSE todo 事件实时替换/打开会话回带，新回合 agent_start 清空——dsh 投影语义）；?demo 用占位数据预览
	const [todos, setTodos] = useState<TodoItem[]>([]);
	const [stats, setStats] = useState<{ tokens: string; cost: string; context: string } | null>(null);
	// 上下文占用（输入栏圆环）：初始加载/切换会话/回合结束三处更新
	const [usage, setUsage] = useState<ContextUsageInfo | undefined>(undefined);
	useEffect(() => {
		if (!new URLSearchParams(location.search).has("demo")) return;
		setTodos([
			{ content: "读取 package.json 与 tsconfig.json", status: "completed" },
			{ content: "汇总两个文件的配置要点", status: "in_progress" },
			{ content: "输出对比结论", status: "pending" },
		]);
		setStats({ tokens: "12.4k", cost: "¥0.018", context: "8%" });
	}, []);
	// 智能滚动：贴底（<32px）才跟随，用户上滚即停跟并露出"回到底部"按钮；force 时强制落底
	const autoFollowRef = useRef(true);
	const [showJump, setShowJump] = useState(false);
	const onChatScroll = () => {
		const el = chatRef.current;
		if (!el) return;
		const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
		autoFollowRef.current = nearBottom;
		setShowJump(!nearBottom);
	};
	const scroll = (force = false) =>
		requestAnimationFrame(() => {
			const el = chatRef.current;
			if (el && (force || autoFollowRef.current)) el.scrollTop = el.scrollHeight;
		});

	// 初始加载当前会话历史，并取当前会话标识（草稿键 + SSE 过滤键）与上下文占用
	useEffect(() => {
		api.messages().then((d) => {
			setMessages(d.messages);
			setUsage(d.usage);
			setTodos(d.todos ?? []);
		});
		api.sessions()
			.then((d) => {
				sidRef.current = d.current ?? "";
				setSessionKey(d.current ?? "");
			})
			.catch(() => {});
	}, []);

	// 侧栏切换会话的通知（携带新会话的历史消息、后台运行状态与会话 sid——同步更新过滤键防竞态）
	useEffect(() => {
		const h = (e: Event) => {
			setErrors([]);
			const detail = (e as CustomEvent).detail as
				| { messages?: ChatMessage[]; running?: boolean; sid?: string; usage?: ContextUsageInfo; todos?: TodoItem[] | null }
				| undefined;
			setMessages(detail?.messages ?? []);
			setUsage(detail?.usage);
			setTodos(detail?.todos ?? []);
			// 丢弃旧会话的流式残留，重置忙碌态；新会话若后台仍在生成则显示占位气泡
			streamingRef.current = null;
			setStreaming(null);
			setBusy(false);
			if (typeof detail?.sid === "string") {
				sidRef.current = detail.sid;
				setSessionKey(detail.sid);
			}
			if (detail?.running) {
				setBusy(true);
				streamingRef.current = { thinking: "", text: "", tools: [], queue: [], files: [], ts: Date.now(), interrupted: false, background: true };
				setStreaming(streamingRef.current);
			}
			scroll(true);
		};
		window.addEventListener("session-opened", h);
		return () => window.removeEventListener("session-opened", h);
	}, []);

	// SSE 事件流：streamingRef 为唯一数据源（setStreaming 仅触发渲染），
	// 避免在 setState updater 里做副作用——StrictMode 会双调用 updater 导致重复追加消息
	const streamingRef = useRef<Streaming | null>(null);
	useEffect(() => {
		const es = new EventSource("/api/events");
		es.onopen = () => setConnected(true);
		es.onerror = () => setConnected(false);
		es.onmessage = (e) => {
			const ev = JSON.parse(e.data);
			// 会话路由：后台运行的其它会话事件不入当前视图（其 turn_end 仅触发侧栏刷新）
			const sid = typeof ev.sid === "string" ? ev.sid : "";
			if (sid && sidRef.current && sid !== sidRef.current) {
				if (ev.type === "turn_end" || ev.type === "sessions-changed") window.dispatchEvent(new Event("sessions-changed"));
				return;
			}
			// 会话列表变化（重命名/删除）：无论哪个会话触发都刷新侧栏（多标签同步同款）
			if (ev.type === "sessions-changed") {
				window.dispatchEvent(new Event("sessions-changed"));
				return;
			}
			// 懒初始化：排队消息触发的新一轮没有 agent_start（无 HTTP 请求挂载），流式事件到达时自建气泡
			const ensure = () => {
				streamingRef.current ??= { thinking: "", text: "", tools: [], queue: [], files: [], ts: Date.now(), interrupted: false };
				return streamingRef.current;
			};
			switch (ev.type) {
				case "agent_start":
					streamingRef.current = {
						thinking: "",
						text: "",
						tools: [],
						queue: streamingRef.current?.queue ?? [],
						files: [],
						ts: Date.now(),
						interrupted: false,
					};
					setStreaming(streamingRef.current);
					setBusy(true);
					// 新回合开始清空上一回合的计划清单（dsh 投影语义：turn/start → null）
					setTodos([]);
					break;
				case "todo": {
					// todo_write 快照实时替换（replace-all，带 sid 路由到活跃会话）
					setTodos(Array.isArray(ev.todos) ? (ev.todos as TodoItem[]) : []);
					break;
				}
				case "thinking_delta": {
					const cur = ensure();
					streamingRef.current = { ...cur, thinking: cur.thinking + ev.delta };
					setStreaming(streamingRef.current);
					scroll();
					break;
				}
				case "text_delta": {
					const cur = ensure();
					streamingRef.current = { ...cur, text: cur.text + ev.delta };
					setStreaming(streamingRef.current);
					scroll();
					break;
				}
				case "tool_start": {
					const cur = ensure();
					streamingRef.current = {
						...cur,
						tools: [
							...cur.tools,
							{
								id: typeof ev.id === "string" ? ev.id : undefined,
								name: ev.tool,
								summary: typeof ev.summary === "string" ? ev.summary : "",
								done: false,
								fail: false,
							},
						],
					};
					setStreaming(streamingRef.current);
					scroll();
					break;
				}
				case "tool_end": {
					const cur = ensure();
					// 优先按 toolCallId 精确匹配（同名并行调用不串），无 id 时回退按名字找未完成的
					let idx = typeof ev.id === "string" ? cur.tools.findIndex((x) => x.id === ev.id) : -1;
					if (idx === -1) idx = cur.tools.findLastIndex((x) => x.name === ev.tool && !x.done);
					if (idx !== -1) {
						streamingRef.current = {
							...cur,
							tools: cur.tools.map((t, i) =>
								i === idx
									? { ...t, done: true, fail: !!ev.isError, ...(typeof ev.result === "string" && ev.result ? { result: ev.result } : {}) }
									: t,
							),
						};
						setStreaming(streamingRef.current);
					}
					break;
				}
				case "queue_update": {
					const cur = ensure();
					streamingRef.current = { ...cur, queue: ev.queue ?? [] };
					setStreaming(streamingRef.current);
					setBusy(true);
					break;
				}
				case "file": {
					// 产物文件：后端从工具结果提取的下载地址，收集进当前流式气泡
					const cur = ensure();
					if (typeof ev.url === "string" && !cur.files.some((f) => f.url === ev.url)) {
						streamingRef.current = {
							...cur,
							files: [...cur.files, { name: String(ev.name ?? ev.url.split("/").pop()), url: ev.url }],
						};
						setStreaming(streamingRef.current);
					}
					break;
				}
				case "error":
					setErrors((l) => [...l, ev.message]);
					break;
				case "turn_end": {
					if (typeof ev.usage === "object" && ev.usage !== null) setUsage(ev.usage as ContextUsageInfo);
					const s = streamingRef.current;
					streamingRef.current = null;
					setStreaming(null);
					if (s?.background) {
						// 后台切回的会话：切走前累积的增量不在本地，整段从服务端重取完整历史
						api.messages().then((d) => setMessages(d.messages)).catch(() => {});
					} else if (s && (s.text || s.files.length > 0 || s.interrupted)) {
						setMessages((m) => [
							...(Array.isArray(m) ? m : []),
							{
								role: "assistant",
								text: s.text,
								ts: s.ts,
								...(s.files.length > 0 ? { files: s.files } : {}),
								...(s.interrupted ? { interrupted: true } : {}),
							},
						]);
					}
					setBusy(false);
					window.dispatchEvent(new Event("sessions-changed"));
					break;
				}
			}
		};
		return () => es.close();
	}, []);

	// 排队封口：SDK 把排队轮并入同一个 agent run（agent_end 只发一次、无 user entry 事件），
	// 无法从事件流区分轮次；好在排队发送时服务端返回 queued:true，此刻把已累积的流式文本
	// 落袋为一条独立消息，后续排队轮的输出自然成为新的一段
	const sealStreaming = () => {
		const cur = streamingRef.current;
		if (cur && (cur.text || cur.files.length > 0)) {
			setMessages((m) => [
				...(Array.isArray(m) ? m : []),
				{ role: "assistant", text: cur.text, ts: cur.ts, ...(cur.files.length > 0 ? { files: cur.files } : {}) },
			]);
			// 排队轮的开端从这里重新计时，中断标记只属于被打断的那一段
			streamingRef.current = { ...cur, text: "", files: [], ts: Date.now(), interrupted: false };
			setStreaming(streamingRef.current);
		}
	};

	/** 停止：先在流式气泡即时亮"已中断"（abort 后 agent_end 照常触发，turn_end 会带标记落袋） */
	const stop = () => {
		void api.stop();
		const cur = streamingRef.current;
		if (cur) {
			streamingRef.current = { ...cur, interrupted: true };
			setStreaming(streamingRef.current);
		}
	};

	const submit = async (text: string) => {
		setMessages((m) => [...(Array.isArray(m) ? m : []), { role: "user", text, ts: Date.now() }]);
		// 新用户消息：恢复跟随并强制落底
		autoFollowRef.current = true;
		setShowJump(false);
		scroll(true);
		try {
			const d = await api.chat(text);
			if (d.queued) sealStreaming();
		} catch (e) {
			setErrors((l) => [...l, e instanceof Error ? e.message : String(e)]);
		}
	};

	const empty = messages !== "loading" && messages.length === 0 && !streaming;
	return (
		<div className={"chat-shell" + (empty ? " empty" : "")}>
			<span className={"conn-dot" + (connected ? " on" : "")} title={connected ? "已连接" : "重连中…"}>
				{connected ? "" : "重连中"}
			</span>
			{empty ? (
				<div className="hero">
					<div className="hero-title">有什么可以帮你？</div>
					<div className="hero-hint">报表 / 数据 / 文档任务会自动调用工具完成</div>
					<InputForm busy={busy} usage={usage} onSubmit={submit} onStop={stop} sessionKey={sessionKey} />
				</div>
			) : (
				<>
					<div id="chat" ref={chatRef} onScroll={onChatScroll}>
						{messages === "loading" ? (
							<div className="hint">加载中…</div>
						) : (
							<>
								{messages.map((m, i) => (
									<MessageBubble key={i} m={m} now={now} />
								))}
								{streaming && <StreamingBubble s={streaming} />}
								{errors.map((e, i) => (
									<div key={i} className="msg error">
										⚠ {e}
									</div>
								))}
								<StatsLine stats={stats} />
							</>
						)}
						{showJump && (
							<button
								type="button"
								className="jump-bottom"
								onClick={() => {
									autoFollowRef.current = true;
									setShowJump(false);
									scroll(true);
								}}
							>
								↓ 回到底部
							</button>
						)}
					</div>
					<div className="dock">
						<TodoPanel todos={todos} />
						<InputForm busy={busy} usage={usage} onSubmit={submit} onStop={stop} sessionKey={sessionKey} />
					</div>
				</>
			)}
		</div>
	);
}

const ACCEPT = ".md,.txt,.csv,.json,.log,.xml,.yml,.yaml,.html,.js,.ts,.py,.sql,.xlsx,.docx,.pdf,.png,.jpg,.jpeg,.gif,.webp,.bmp";

function InputForm({
	busy,
	usage,
	onSubmit,
	onStop,
	sessionKey,
}: {
	busy: boolean;
	usage?: ContextUsageInfo;
	onSubmit: (t: string) => void;
	onStop: () => void;
	sessionKey: string;
}) {
	const [value, setValue] = useState("");
	const [pending, setPending] = useState<UploadedFile[]>([]);
	const [uploading, setUploading] = useState(false);
	const [uploadError, setUploadError] = useState("");
	const taRef = useRef<HTMLTextAreaElement>(null);
	// 生成中不禁用输入：此时发送默认进入等待队列（可对排队消息 立即/编辑/取消），仅上传中禁用
	const disabled = uploading;

	// 草稿按会话存取（localStorage）：切走再切回、刷新页面都不丢；sessionKey 为后端 sessionFile 绝对路径（含用户目录，天然按用户隔离）
	const draftKey = sessionKey ? "pi-draft:" + sessionKey : "";
	useEffect(() => {
		if (!draftKey) return;
		setValue(localStorage.getItem(draftKey) ?? "");
	}, [draftKey]);
	const editValue = (v: string) => {
		setValue(v);
		if (!draftKey) return;
		if (v) localStorage.setItem(draftKey, v);
		else localStorage.removeItem(draftKey);
	};
	// textarea 自适应高度（上限约 6 行）
	const autoResize = () => {
		const el = taRef.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = Math.min(el.scrollHeight, 160) + "px";
	};

	const pickFiles = async (list: FileList | null) => {
		if (!list?.length || uploading) return;
		setUploading(true);
		setUploadError("");
		try {
			const form = new FormData();
			for (const f of list) form.append("files", f);
			const d = await api.upload(form);
			setPending((p) => [...p, ...d.files]);
			if (d.errors.length) setUploadError(d.errors.join("; "));
		} catch (e) {
			setUploadError(e instanceof Error ? e.message : String(e));
		} finally {
			setUploading(false);
		}
	};

	const send = () => {
		const t = value.trim();
		if (!t || disabled) return;
		// 附件信息注入消息正文：agent 依据可读路径用 read 工具阅读内容
		let message = t;
		if (pending.length > 0) {
			const lines = pending.map((f, i) => `${i + 1}. ${f.name}${f.readable ? ` → 可读文本: ${f.readable}` : "（无可读文本）"}`);
			message = `【用户上传了 ${pending.length} 个附件】\n${lines.join("\n")}\n\n${t}`;
		}
		setValue("");
		if (taRef.current) taRef.current.style.height = "auto";
		setPending([]);
		setUploadError("");
		if (draftKey) localStorage.removeItem(draftKey);
		onSubmit(message);
	};

	return (
		<form
			className="chat-form"
			onSubmit={(e) => {
				e.preventDefault();
				send();
			}}
		>
			{(pending.length > 0 || uploadError) && (
				<div className="chips">
					{pending.map((f, i) => (
						<span key={i} className="chip" title={f.note ?? f.readable}>
							<span className="chip-name">📎 {f.name}</span>
							<button type="button" className="chip-x" aria-label={`移除 ${f.name}`} onClick={() => setPending((p) => p.filter((_, j) => j !== i))}>
								×
							</button>
						</span>
					))}
					{uploadError && <span className="chip error">⚠ {uploadError}</span>}
				</div>
			)}
			<textarea
				ref={taRef}
				rows={1}
				value={value}
				placeholder={busy ? "回复生成中，现在发送将排队等候…" : "描述你想要构建的内容"}
				onInput={(e) => {
					editValue(e.currentTarget.value);
					autoResize();
				}}
				onKeyDown={(e) => {
					// Enter 发送 / Shift+Enter 换行；中文输入法组词中不触发
					if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
						e.preventDefault();
						send();
					}
					// Ctrl/Cmd+Enter：插话发送全部排队消息（生成中有排队时才有意义，空队列后端返回 count:0）
					if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
						e.preventDefault();
						void api.queuePromoteAll();
					}
				}}
			/>
			<div className="composer-bar">
				<label className="attach-btn" title="上传附件（文档/文本/图片，单个 ≤20MB）">
					{uploading ? "…" : "＋"}
					<input
						type="file"
						multiple
						hidden
						accept={ACCEPT}
						onChange={(e) => {
							pickFiles(e.target.files);
							e.target.value = ""; // 允许重复选择同一文件
						}}
					/>
				</label>
				<button type="button" className="chip-btn" title="斜杠命令（即将支持）">
					命令
				</button>
				<button type="button" className="chip-btn" title="访问模式（即将支持）">
					Workspace Write
				</button>
				<ModelSelect />
				<ContextMeter usage={usage} />
				<button
					type="button"
					className="send-circle"
					disabled={!busy && !value.trim()}
					title={busy ? "停止生成" : "发送（Enter）"}
					onClick={() => (busy ? onStop() : send())}
				>
					{busy ? (
						<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
							<rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
						</svg>
					) : (
						<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
							<path
								d="M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z"
								fill="currentColor"
							/>
						</svg>
					)}
				</button>
			</div>
		</form>
	);
}
