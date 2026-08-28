import { useEffect, useState } from "react";
import { api, type SessionItem, type User } from "./api";
import { ChatView } from "./ChatView";
import { ReportCenter } from "./ReportCenter";
import { getThemePref, setThemePref, type ThemePref } from "./theme";

type Page = "chat" | "report";

export interface ShellProps {
	user: User;
	onLogout: () => void;
}

/** 侧栏刷新钩子：ChatView 在 turn_end 后刷新会话列表；running 为正在生成（含后台）的会话路径 */
export function useSessions() {
	const [sessions, setSessions] = useState<SessionItem[]>([]);
	const [current, setCurrent] = useState<string | null>(null);
	const [running, setRunning] = useState<string[]>([]);
	const refresh = async () => {
		try {
			const d = await api.sessions();
			setSessions(d.sessions);
			setCurrent(d.current);
			setRunning(d.running ?? []);
		} catch {
			/* 后端未启动时静默 */
		}
	};
	useEffect(() => {
		refresh();
	}, []);
	return { sessions, current, running, refresh };
}

/** 相对时间（会话列表行尾）：刚刚 / N分钟 / N小时 / N天 / 日期 */
function ago(iso: string): string {
	const diff = Date.now() - new Date(iso).getTime();
	if (diff < 60_000) return "刚刚";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时`;
	if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}天`;
	return new Date(iso).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function Shell({ user, onLogout }: ShellProps) {
	const [page, setPage] = useState<Page>("chat");
	const [collapsed, setCollapsed] = useState(false);

	return (
		<div id="app" className={collapsed ? "sb-collapsed" : ""}>
			{collapsed ? (
				<button type="button" className="sb-expand" title="展开侧边栏" onClick={() => setCollapsed(false)}>
					»
				</button>
			) : (
				<aside>
					<div className="sb-top">
						<button
							type="button"
							className="sb-new"
							title="新建会话"
							onClick={() => window.dispatchEvent(new Event("new-session-request"))}
						>
							＋ 新建会话
						</button>
						<button type="button" className="sb-collapse" title="收起侧边栏" onClick={() => setCollapsed(true)}>
							«
						</button>
					</div>
					{page === "chat" ? <SessionSidebar onOpenReport={() => setPage("report")} /> : <ReportNav onBack={() => setPage("chat")} />}
					<ThemeSettings user={user} onLogout={onLogout} />
				</aside>
			)}
			<main>
				{page === "chat" ? <ChatView /> : <ReportCenter />}
			</main>
		</div>
	);
}

/** 报表页侧栏（简化：返回聊天） */
function ReportNav({ onBack }: { onBack: () => void }) {
	return (
		<div className="sb-workarea">
			<div className="sb-work-head">
				<span className="sb-work-label">工作区</span>
			</div>
			<div className="sb-tree">
				<button type="button" className="sb-node" onClick={onBack}>
					<span className="sb-group">▾ 💬 聊天</span>
				</button>
			</div>
		</div>
	);
}

function SessionSidebar({ onOpenReport }: { onOpenReport: () => void }) {
	const { sessions, current, running, refresh } = useSessions();
	const [busy, setBusy] = useState(false);
	const [query, setQuery] = useState("");
	// 「＋ 新建会话」按钮与树解耦：Shell 顶部按钮发出请求事件，这里执行并广播 session-opened
	useEffect(() => {
		const h = async () => {
			if (busy) return;
			setBusy(true);
			try {
				const d = await api.newSession();
				window.dispatchEvent(new CustomEvent("session-opened", { detail: { messages: [], sid: d.sessionFile ?? "" } }));
				refresh();
			} finally {
				setBusy(false);
			}
		};
		window.addEventListener("new-session-request", h);
		return () => window.removeEventListener("new-session-request", h);
	}, [busy, refresh]);
	// 聊天相关事件后刷新（ChatView 通过自定义事件通知）
	useEffect(() => {
		const h = () => refresh();
		window.addEventListener("sessions-changed", h);
		return () => window.removeEventListener("sessions-changed", h);
	}, [refresh]);

	const filtered = query.trim() ? sessions.filter((s) => (s.name ?? "").toLowerCase().includes(query.trim().toLowerCase())) : sessions;

	return (
		<div className="sb-workarea">
			<div className="sb-work-head">
				<span className="sb-work-label">工作区</span>
				<span className="sb-work-title">DeepSeek</span>
			</div>
			<div className="sb-search">
				<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索会话…" />
			</div>
			<div className="sb-tree">
				<button type="button" className="sb-node" onClick={onOpenReport}>
					<span className="sb-group">▾ 📊 报表任务中心</span>
				</button>
				{(filtered.length > 0 || !query.trim()) && (
					<div className="sb-group-items">
						{filtered.map((s) => (
							<div
								key={s.path}
								className={"sb-sess" + (s.path === current ? " active" : "")}
								onClick={async () => {
									if (busy) return;
									setBusy(true);
									try {
										const d = await api.openSession(s.path);
										window.dispatchEvent(
											new CustomEvent("session-opened", {
												detail: { messages: d.messages, running: !!d.running, sid: s.path },
											}),
										);
										refresh();
									} catch (e) {
										alert(String(e instanceof Error ? e.message : e));
									} finally {
										setBusy(false);
									}
								}}
							>
								<span className="sb-sess-name">
									{running.includes(s.path) && (
										<span className="run-dot" title="后台生成中">
											●
										</span>
									)}
									{s.name || "(空会话)"}
								</span>
								<span className="sb-sess-time">{ago(s.modified)}</span>
							</div>
						))}
						{query.trim() && filtered.length === 0 && <div className="sb-sess-empty">无匹配会话</div>}
					</div>
				)}
			</div>
		</div>
	);
}

/** 侧栏底部：设置（外观）+ 品牌页脚 + 用户行（对齐 dsh 侧栏底部结构） */
function ThemeSettings({ user, onLogout }: { user: User; onLogout: () => void }) {
	const [open, setOpen] = useState(false);
	const [pref, setPref] = useState<ThemePref>(getThemePref());
	const cubes: Array<{ id: ThemePref; icon: string; label: string }> = [
		{ id: "light", icon: "☀️", label: "浅色" },
		{ id: "dark", icon: "🌙", label: "深色" },
		{ id: "system", icon: "🖥️", label: "跟随系统" },
	];
	return (
		<div className="theme-settings">
			{open && (
				<div className="theme-pop">
					<div className="theme-pop-title">设置 · 外观</div>
					<div className="theme-cubes">
						{cubes.map((c) => (
							<button
								key={c.id}
								type="button"
								className={"theme-cube" + (pref === c.id ? " selected" : "")}
								onClick={() => {
									setThemePref(c.id);
									setPref(c.id);
								}}
							>
								<span className="theme-cube-icon">{c.icon}</span>
								<span>{c.label}</span>
							</button>
						))}
					</div>
				</div>
			)}
			<div className="sb-user">
				<div className="avatar">{(user.name || "?")[0].toUpperCase()}</div>
				<div className="sb-user-info">
					<span className="sb-user-name">{user.name}</span>
					<span className="sb-user-sub">{user.email}</span>
				</div>
				{!user.dev && (
					<button type="button" className="sb-logout" title="退出登录" onClick={onLogout}>
						⏻
					</button>
				)}
			</div>
			<button type="button" className="settings-btn" onClick={() => setOpen(!open)}>
				⚙ 设置
			</button>
			<div className="sb-slogan">让 AI 替你干活 · 预览版</div>
		</div>
	);
}
