// 配置客户端入口（/admin.html）：技能、系统提示词等后台管理，与用户端（main.tsx）分离。
// 鉴权：未登录 → 登录页；已登录但不在 ADMIN_USERS 名单 → 无权限页；只有管理员可见管理界面。
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { api, type User } from "./api";
import { LoginView } from "./LoginView";
import { AdminShell } from "./AdminShell";

function AdminApp() {
	const [user, setUser] = useState<User | null | "loading">("loading");
	const [error, setError] = useState("");

	useEffect(() => {
		fetch("/api/auth/me")
			.then(async (res) => {
				if (res.status === 401) {
					setUser(null);
					return;
				}
				if (!res.ok) throw new Error(`请求失败 (${res.status})`);
				const d = (await res.json()) as { user: User | null };
				setUser(d.user ?? null);
			})
			.catch((e) => setError(String(e)));
	}, []);

	if (error) return <div className="center-note">加载失败：{error}</div>;
	if (user === "loading") return <div className="center-note">加载中…</div>;
	if (!user) return <LoginView />;
	if (user.role !== "admin")
		return (
			<div className="center-note">
				当前账号（{user.name}）没有管理员权限。
				<br />
				<a href="/">← 返回聊天</a>
			</div>
		);
	return (
		<AdminShell
			user={user}
			onLogout={async () => {
				await api.logout();
				location.reload();
			}}
		/>
	);
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<AdminApp />
	</StrictMode>,
);
