import { useEffect, useRef, useState } from "react";
import { api, type ModelState } from "./api";

/** 思考档位中文标签（medium 为各模型默认档，显示「默认」对齐占位期文案；不同模型档位集不同，如 k3 为 low/high/max） */
const LEVEL_LABEL: Record<string, string> = { off: "关闭", minimal: "极简", low: "低", medium: "默认", high: "高", "xhigh": "超高", max: "最高" };
const LEVEL_DESC: Record<string, string> = {
	off: "不思考，直接回答",
	minimal: "极少推理，最快响应",
	low: "快速思考，兼顾速度",
	medium: "该模型的默认档位",
	high: "深度思考，效果最好",
	xhigh: "更深度的思考",
	max: "最高强度思考",
};
const levelLabel = (l: string) => LEVEL_LABEL[l] ?? l;

/** 简单 SVG：下拉/右向箭头与选中勾（描边风格） */
const ChevronDown = ({ up }: { up?: boolean }) => (
	<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden style={{ transform: up ? "rotate(180deg)" : undefined }}>
		<path d="M3.5 5.5 L7 9 L10.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
	</svg>
);
const ChevronRight = () => (
	<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden>
		<path d="M5.5 3.5 L9 7 L5.5 10.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
	</svg>
);
const Check = () => (
	<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
		<path d="M3.5 8.5 L6.5 11.5 L12.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
	</svg>
);

/** 菜单显示层级：根（模型/思考两行入口）或其一下级列表 */
type Pane = "root" | "model" | "effort";

/**
 * 模型与思考档位选择器（复刻 dsh ModelSelect）：触发钮「模型名 · 档位」，
 * 两级菜单——根 pane 两行入口，模型/思考各 drill 进列表，选中即应用。
 * 数据为会话级：切会话（session-opened）后自动重取。
 */
export function ModelSelect() {
	const [state, setState] = useState<ModelState | null>(null);
	const [open, setOpen] = useState(false);
	const [pane, setPane] = useState<Pane>("root");
	const [err, setErr] = useState<string | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);

	const refresh = () => {
		api.model().then(setState).catch(() => {}); // 后端未启动时静默
	};
	useEffect(refresh, []);
	// 切会话后档位/模型随会话变（档位写入转录持久），重取刷新 chip
	useEffect(() => {
		window.addEventListener("session-opened", refresh);
		return () => window.removeEventListener("session-opened", refresh);
	}, []);

	// 外点关闭
	useEffect(() => {
		if (!open) return;
		const onDown = (e: MouseEvent) => {
			if (!rootRef.current?.contains(e.target as Node)) {
				setOpen(false);
				setPane("root");
			}
		};
		document.addEventListener("mousedown", onDown);
		return () => document.removeEventListener("mousedown", onDown);
	}, [open]);

	// Esc 逐级后退：先退回根 pane 再关闭
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			if (pane !== "root") setPane("root");
			else setOpen(false);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open, pane]);

	const apply = (patch: { model?: string; thinkingLevel?: string }) => {
		api
			.setModel(patch)
			.then((s) => {
				setState(s);
				setErr(null);
				setOpen(false);
				setPane("root");
			})
			.catch((e) => setErr(e instanceof Error ? e.message : String(e)));
	};

	if (!state) {
		// 数据未到时保持占位形态，避免 chip 闪空
		return (
			<button type="button" className="chip-btn" title="模型选择">
				Kimi · 默认
			</button>
		);
	}

	const effortLabel = state.supportsThinking ? levelLabel(state.thinkingLevel) : undefined;

	return (
		<div className="ms-root" ref={rootRef}>
			<button
				type="button"
				className="ms-trigger"
				title="模型与思考档位"
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={() => {
					if (open) {
						setOpen(false);
						setPane("root");
					} else {
						setPane("root");
						setOpen(true);
					}
				}}
			>
				<span className="ms-trigger-label">{state.model.name}</span>
				{effortLabel !== undefined && <span className="ms-trigger-effort">· {effortLabel}</span>}
				<span className="ms-chevron">
					<ChevronDown up={open} />
				</span>
			</button>

			{open && (
				<div className="ms-menu" role="menu">
					{pane === "root" && (
						<>
							<button type="button" className="ms-cell" onClick={() => setPane("model")}>
								<span className="ms-cell-label">模型</span>
								<span className="ms-cell-value">{state.model.name}</span>
								<ChevronRight />
							</button>
							{state.supportsThinking && (
								<button type="button" className="ms-cell" onClick={() => setPane("effort")}>
									<span className="ms-cell-label">思考强度</span>
									<span className="ms-cell-value">{effortLabel}</span>
									<ChevronRight />
								</button>
							)}
						</>
					)}

					{pane === "model" &&
						state.models.map((m) => {
							const selected = m.id === state.model.id;
							return (
								<button
									type="button"
									key={m.id}
									className={"ms-option" + (selected ? " selected" : "")}
									onClick={() => (selected ? (setOpen(false), setPane("root")) : apply({ model: m.id }))}
								>
									<span className="ms-option-copy">
										<span className="ms-option-name">{m.name}</span>
									</span>
									{selected && (
										<span className="ms-check">
											<Check />
										</span>
									)}
								</button>
							);
						})}

					{pane === "effort" &&
						state.levels.map((l) => {
							const selected = l === state.thinkingLevel;
							return (
								<button
									type="button"
									key={l}
									className={"ms-option" + (selected ? " selected" : "")}
									onClick={() => (selected ? (setOpen(false), setPane("root")) : apply({ thinkingLevel: l }))}
								>
									<span className="ms-option-copy">
										<span className="ms-option-name">{levelLabel(l)}</span>
										<span className="ms-option-desc">{LEVEL_DESC[l] ?? ""}</span>
									</span>
									{selected && (
										<span className="ms-check">
											<Check />
										</span>
									)}
								</button>
							);
						})}

					{err && <div className="ms-error">{err}</div>}
				</div>
			)}
		</div>
	);
}
