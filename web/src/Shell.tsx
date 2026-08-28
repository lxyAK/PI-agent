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

export function Shell({ user, onLogout }: ShellProps) {
	const [page, setPage] = useState<Page>("chat");

	return (
		<div id="app">
			<aside>
				<div className="user">
					<div className="avatar">{(user.name || "?")[0].toUpperCase()}</div>
					<span className="who">{user.name}</span>
					{!user.dev && (
						<a
							onClick={(e) => {
								e.preventDefault();
								onLogout();
							}}
						>
							退出
						</a>
					)}
				</div>
				{/* 用户端只含聊天与报表；技能/设置在独立的配置客户端（/admin.html），普通用户不可见 */}
				<nav className="nav">
					<button className={page === "chat" ? "active" : ""} onClick={() => setPage("chat")}>
						💬 聊天
					</button>
					<button className={page === "report" ? "active" : ""} onClick={() => setPage("report")}>
						📊 报表任务中心
					</button>
				</nav>
				{page === "chat" && <SessionSidebar />}
				<ThemeSettings />
			</aside>
			<main>
				{page === "chat" ? <ChatView /> : <ReportCenter />}
			</main>
		</div>
	);
}

/** 侧栏底部设置入口：外观（主题）三选项，样式对齐 dsh AppearanceRow 的选择块 */
function ThemeSettings() {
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
					<div className="theme-pop-title">外观</div>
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
			<button type="button" className="settings-btn" onClick={() => setOpen(!open)}>
				⚙ 设置
			</button>
		</div>
	);
}

function SessionSidebar() {
	const { sessions, current, running, refresh } = useSessions();
	const [busy, setBusy] = useState(false);
	const [, force] = useState(0);
	// 聊天相关事件后刷新（ChatView 通过自定义事件通知）
	useEffect(() => {
		const h = () => refresh();
		window.addEventListener("sessions-changed", h);
		return () => window.removeEventListener("sessions-changed", h);
	}, []);

	return (
		<>
			<button
				id="newChat"
				disabled={busy}
				onClick={async () => {
					setBusy(true);
					try {
						const d = await api.newSession();
						window.dispatchEvent(
							new CustomEvent("session-opened", { detail: { messages: [], sid: d.sessionFile ?? "" } }),
						);
						refresh();
					} finally {
						setBusy(false);
					}
				}}
			>
				＋ 新会话
			</button>
			<div id="sessionList">
				{sessions.map((s) => (
					<div
						key={s.path}
						className={"sess" + (s.path === current ? " active" : "")}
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
								force((n) => n + 1);
							}
						}}
					>
						<span className="t">
							{running.includes(s.path) && (
								<span className="run-dot" title="后台生成中">
									●
								</span>
							)}
							{s.name || "(空会话)"}
						</span>
						<span className="d">
							{new Date(s.modified).toLocaleString()} · {s.messageCount} 条
						</span>
					</div>
				))}
			</div>
		</>
	);
}
