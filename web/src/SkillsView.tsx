import { useEffect, useState } from "react";
import { api, type SkillItem, type SkillLocations } from "./api";

function SkillEditor({ name, initial, onSaved, onCancel }: { name: string; initial: string; onSaved: () => void; onCancel: () => void }) {
	const [content, setContent] = useState(initial);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	return (
		<div className="skill-editor">
			<textarea value={content} onChange={(e) => setContent(e.target.value)} rows={12} spellCheck={false} />
			<div className="skill-editor-actions">
				<button
					type="button"
					className="primary"
					disabled={busy}
					onClick={async () => {
						setBusy(true);
						setError("");
						try {
							await api.saveSkillContent(name, content);
							onSaved();
						} catch (e) {
							setError(e instanceof Error ? e.message : String(e));
						} finally {
							setBusy(false);
						}
					}}
				>
					{busy ? "保存中…" : "保存并生效"}
				</button>
				<button type="button" onClick={onCancel}>
					取消
				</button>
				{error && <span className="form-error">{error}</span>}
			</div>
		</div>
	);
}

function CreateSkillForm({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [content, setContent] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	return (
		<div className="skill-editor">
			<input value={name} onChange={(e) => setName(e.target.value)} placeholder="技能名（小写字母/数字/连字符，如 order-review）" />
			<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="描述（决定 agent 何时使用该技能，要具体）" />
			<textarea value={content} onChange={(e) => setContent(e.target.value)} rows={10} spellCheck={false} placeholder={"# 技能正文\n\n操作流程、规范、参考……（frontmatter 会自动生成）"} />
			<div className="skill-editor-actions">
				<button
					type="button"
					className="primary"
					disabled={busy}
					onClick={async () => {
						setBusy(true);
						setError("");
						try {
							await api.createSkill(name, description, content);
							onCreated();
						} catch (e) {
							setError(e instanceof Error ? e.message : String(e));
						} finally {
							setBusy(false);
						}
					}}
				>
					{busy ? "创建中…" : "创建技能"}
				</button>
				<button type="button" onClick={onCancel}>
					取消
				</button>
				{error && <span className="form-error">{error}</span>}
			</div>
		</div>
	);
}

export function SkillsView() {
	const [skills, setSkills] = useState<SkillItem[] | null>(null);
	const [locations, setLocations] = useState<SkillLocations | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [editing, setEditing] = useState<string | null>(null);
	const [editContent, setEditContent] = useState("");
	const [creating, setCreating] = useState(false);

	const refresh = async () => {
		try {
			const d = await api.skills();
			setSkills(d.skills);
			setLocations(d.locations);
			setError("");
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		}
	};

	useEffect(() => {
		refresh();
	}, []);

	const toggle = async (s: SkillItem) => {
		setBusy(s.name);
		try {
			await api.toggleSkill(s.name, !s.enabled);
			await refresh();
		} catch (e) {
			alert(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(null);
		}
	};

	const startEdit = async (name: string) => {
		const d = await api.skillContent(name);
		setEditContent(d.content);
		setEditing(name);
	};

	return (
		<>
			<header>
				<h1>技能（Skills）</h1>
				<span>SKILL.md 定义的业务规范，按需激活注入 agent 上下文</span>
			</header>
			<div id="skillsBody">
				{error && <div className="msg error">⚠ {error}</div>}
				<div className="skills-toolbar">
					<button type="button" className="primary" onClick={() => setCreating(true)}>
						＋ 新建技能
					</button>
				</div>

				{creating && (
					<div className="skill-card editor-holder">
						<CreateSkillForm
							onCreated={() => {
								setCreating(false);
								refresh();
							}}
							onCancel={() => setCreating(false)}
						/>
					</div>
				)}

				{skills === null ? (
					<div className="hint">加载中…</div>
				) : skills.length === 0 ? (
					<div className="hint">未发现任何技能，点上方"新建技能"创建一个</div>
				) : (
					<div id="skillList">
						{skills.map((s) => (
							<div key={s.name} className={"skill-card" + (s.enabled ? " on" : "")}>
								<div className="skill-head">
									<strong>{s.name}</strong>
									<span className={"scope " + s.scope}>{s.scope === "project" ? "项目" : "全局"}</span>
									<button type="button" className="link-btn" onClick={() => startEdit(s.name)}>
										编辑
									</button>
									<button
										type="button"
										className={"toggle " + (s.enabled ? "on" : "")}
										disabled={busy === s.name}
										onClick={() => toggle(s)}
										title={s.enabled ? "点击停用（不注入 agent 上下文）" : "点击激活（注入 agent 上下文）"}
									>
										{busy === s.name ? "…" : s.enabled ? "已激活" : "已停用"}
									</button>
								</div>
								<p className="desc">{s.description}</p>
								<p className="path" title={s.filePath}>
									📄 {s.filePath}
								</p>
								{editing === s.name && (
									<SkillEditor
										name={s.name}
										initial={editContent}
										onSaved={() => {
											setEditing(null);
											refresh();
										}}
										onCancel={() => setEditing(null)}
									/>
								)}
							</div>
						))}
					</div>
				)}

				{locations && (
					<div className="skill-locations">
						<h3>发现位置（放置 SKILL.md 即被自动发现）</h3>
						<p>
							项目级：
							{locations.project.map((p) => (
								<code key={p}>{p}</code>
							))}
						</p>
						<p>
							全局：
							{locations.global.map((p) => (
								<code key={p}>{p}</code>
							))}
						</p>
					</div>
				)}
			</div>
		</>
	);
}
