import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./theme.css";
import "./styles.css";
import { applyTheme } from "./theme";
import { api, type User } from "./api";
import { LoginView } from "./LoginView";
import { Shell } from "./Shell";

// 首帧前应用主题偏好，避免暗/亮闪烁
applyTheme();

function App() {
	const [user, setUser] = useState<User | null | "loading">("loading");
	const [error, setError] = useState("");

	useEffect(() => {
		// 401（未登录）是正常状态：显示登录页而不是报错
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
	return (
		<Shell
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
		<App />
	</StrictMode>,
);
