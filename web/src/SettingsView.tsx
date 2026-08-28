import { useEffect, useState } from "react";
import { api } from "./api";

export function SettingsView() {
	const [custom, setCustom] = useState("");
	const [isDefault, setIsDefault] = useState(false);
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState("");

	useEffect(() => {
		api
			.prompt()
			.then((d) => {
				setCustom(d.custom);
				setIsDefault(d.isDefault);
			})
			.catch((e) => setMsg(String(e)));
	}, []);

	const save = async (text: string) => {
		setBusy(true);
		setMsg("");
		try {
			await api.savePrompt(text);
			setIsDefault(false);
			setMsg("✓ 已保存并热重建所有会话，立即生效");
		} catch (e) {
			setMsg("⚠ " + (e instanceof Error ? e.message : String(e)));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<header>
				<h1>设置</h1>
				<span>系统提示词 · 全局行为配置</span>
			</header>
			<div id="settingsBody">
				<div className="settings-section">
					<h3>自定义系统提示词</h3>
					<p className="settings-desc">
						追加在 Pi 默认系统提示之后（人设、工具使用规范、业务约束）。保存后立即热重建所有用户的活跃会话，
						无需重启服务。清空内容 = 不追加任何自定义段。
					</p>
					<textarea
						value={custom}
						onChange={(e) => setCustom(e.target.value)}
						rows={16}
						spellCheck={false}
						placeholder="## 你的自定义规范&#10;- 例如：回复保持简洁；涉及金额必须核对两次…"
					/>
					<div className="settings-actions">
						<button type="button" className="primary" disabled={busy} onClick={() => save(custom)}>
							{busy ? "保存中…" : "保存并生效"}
						</button>
						<button type="button" disabled={busy || isDefault} onClick={() => save("")}>
							清空自定义
						</button>
						{msg && <span className="settings-msg">{msg}</span>}
					</div>
				</div>
			</div>
		</>
	);
}
