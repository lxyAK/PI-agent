import { useState } from "react";
import type { User } from "./api";
import { SkillsView } from "./SkillsView";
import { SettingsView } from "./SettingsView";

type AdminPage = "skills" | "settings";

export interface AdminShellProps {
	user: User;
	onLogout: () => void;
}

/** 配置客户端壳：仅含后台管理页（技能/系统设置），普通用户的聊天客户端不打包这些代码 */
export function AdminShell({ user, onLogout }: AdminShellProps) {
	const [page, setPage] = useState<AdminPage>("skills");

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
				<nav className="nav">
					<button className={page === "skills" ? "active" : ""} onClick={() => setPage("skills")}>
						🧩 技能管理
					</button>
					<button className={page === "settings" ? "active" : ""} onClick={() => setPage("settings")}>
						⚙️ 系统设置
					</button>
					<a className="back-link" href="/">
						💬 返回聊天客户端
					</a>
				</nav>
			</aside>
			<main>{page === "skills" ? <SkillsView /> : <SettingsView />}</main>
		</div>
	);
}
