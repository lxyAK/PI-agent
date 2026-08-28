import { useState } from "react";
import { api } from "./api";

export function LoginView() {
	const [mode, setMode] = useState<"login" | "register">("login");
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			await (mode === "login" ? api.login(username, password) : api.register(username, password));
			location.reload(); // 登录成功后重载进入主界面
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div id="login">
			<h1>Pi SDK Web Demo</h1>
			<p>@earendil-works/pi-coding-agent · 历史会话 · 报表生成</p>

			<form onSubmit={submit}>
				<input
					value={username}
					onChange={(e) => setUsername(e.target.value)}
					placeholder="用户名"
					autoComplete="username"
				/>
				<input
					type="password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					placeholder="密码"
					autoComplete={mode === "login" ? "current-password" : "new-password"}
				/>
				<button type="submit" disabled={busy}>
					{busy ? "…" : mode === "login" ? "登录" : "注册并登录"}
				</button>
			</form>

			<div className="form-aux">
				{error && <span className="form-error">{error}</span>}
				<a
					onClick={() => {
						setMode(mode === "login" ? "register" : "login");
						setError("");
					}}
				>
					{mode === "login" ? "没有账号？注册一个" : "已有账号？去登录"}
				</a>
			</div>

			<div className="divider">
				<span>或</span>
			</div>

			<button id="googleBtn" onClick={() => (location.href = "/api/auth/google")}>
				<svg width="18" height="18" viewBox="0 0 48 48">
					<path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.5 2.4 30.1 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.2 17.6 9.5 24 9.5z" />
					<path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
					<path fill="#FBBC05" d="M10.4 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C.9 16.3 0 20 0 24s.9 7.7 2.6 10.8l7.8-6.1z" />
					<path fill="#34A853" d="M24 48c6.1 0 11.3-2 15.4-5.5l-7.5-5.8c-2.1 1.4-4.8 2.3-7.9 2.3-6.4 0-11.7-3.7-13.6-9l-7.8 6.1C6.5 42.6 14.6 48 24 48z" />
				</svg>
				使用 Google 账号登录
			</button>
			<p className="sub-note">Google 登录需在 .env 配置客户端凭据（见 README）</p>
		</div>
	);
}
