import { useEffect, useState } from "react";
import { api, reportFileUrl, type ReportTask } from "./api";

const STATUS_LABEL: Record<ReportTask["status"], string> = {
	queued: "排队中",
	running: "执行中",
	done: "已完成",
	failed: "失败",
};

function TaskCard({ t }: { t: ReportTask }) {
	return (
		<div className="task">
			<div className="task-head">
				<span className="task-title">
					{t.id} · {t.title}
				</span>
				<span className={"badge " + t.status}>
					{t.status === "queued" ? `排队中 #${t.position ?? "-"}` : STATUS_LABEL[t.status]}
				</span>
			</div>
			<ul className="steps">
				{t.steps.map((s, i) => (
					<li key={i}>› {s}</li>
				))}
			</ul>
			{t.fileUrl && (
				<a className="download" href={reportFileUrl(t.fileUrl)} download>
					⬇ 下载 {t.fileUrl.split("/").pop()}
				</a>
			)}
			{t.error && <div className="error">⚠ {t.error}</div>}
		</div>
	);
}

export function ReportCenter() {
	const [tasks, setTasks] = useState<ReportTask[] | null>(null);
	const [title, setTitle] = useState("");
	const [submitting, setSubmitting] = useState(false);

	const refresh = async () => {
		try {
			setTasks(await api.tasks());
		} catch {
			/* 报表后端未启动时静默 */
		}
	};

	useEffect(() => {
		refresh();
		// SSE 触发刷新（低延迟），轮询兜底（后端未起/SSE 断开）
		const es = new EventSource("/report-api/events");
		es.onmessage = refresh;
		const timer = setInterval(refresh, 3000);
		return () => {
			es.close();
			clearInterval(timer);
		};
	}, []);

	return (
		<>
			<header>
				<h1>报表任务中心</h1>
				<span>内存队列 + 2 worker · agent 取数分析 · 确定性生成 xlsx/pptx</span>
			</header>
			<div id="reportBody">
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						const t = title.trim();
						if (!t || submitting) return;
						setSubmitting(true);
						setTitle("");
						try {
							await api.submitTask(t);
							await refresh();
						} catch (err) {
							alert(err instanceof Error ? err.message : String(err));
						} finally {
							setSubmitting(false);
						}
					}}
				>
					<input
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						placeholder="报表要求，如：按产品线汇总近3个月销售额，标出环比变化最大的一条"
					/>
					<button type="submit" disabled={submitting}>
						提交任务
					</button>
				</form>
				<div id="tasks">
					{tasks === null ? (
						<div className="hint">
							{tasks === null && "连接报表后端中…（确认已运行 npm run report）"}
						</div>
					) : tasks.length === 0 ? (
						<div className="hint">还没有任务，提交一个试试</div>
					) : (
						[...tasks].reverse().map((t) => <TaskCard key={t.id} t={t} />)
					)}
				</div>
			</div>
		</>
	);
}
