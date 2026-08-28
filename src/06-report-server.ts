/**
 * 多用户报表任务服务器：内存队列 + 双 worker + xlsx 产物 + SSE 进度 + 下载
 *
 * 演示并发模型的核心结论：
 *   - 一个 AgentSession 同时只能跑一个 prompt
 *   - 并发 = 多个 session 实例（每任务一个，跑完 dispose）
 *   - ModelRuntime 全局共享（创建成本高）
 *   - worker 数（并发上限）= min(LLM API 限额, 预算, 下游承受力)，超出排队
 *
 * 路由：
 *   GET  /                    任务面板页面
 *   POST /api/tasks           提交报表任务 → { taskId }
 *   GET  /api/tasks           任务列表（状态/结果）
 *   GET  /api/events          全局 SSE：所有任务的状态与工具调用事件
 *   GET  /api/files/:name     下载生成的 xlsx
 *
 * 运行：npm run report  →  http://localhost:3100
 */
import { createServer, type ServerResponse } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createAgentSession,
	ModelRuntime,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { erpQuerySalesTool, generateReportTool, OUTPUT_DIR, FILE_EXT_PATTERN, FILE_MIME } from "./report-tools";

const PORT = Number(process.env.PORT2 ?? 3100);
const MAX_CONCURRENCY = 2; // 并发 worker 数：按 LLM 限额/预算调整
const __dirname = dirname(fileURLToPath(import.meta.url));

await mkdir(OUTPUT_DIR, { recursive: true });

// ---- 全局共享的模型运行时（单例，所有任务共用）----
const modelRuntime = await ModelRuntime.create();

// ---- 任务模型与内存队列 ----
interface ReportTask {
	id: string;
	title: string;
	status: "queued" | "running" | "done" | "failed";
	createdAt: number;
	finishedAt?: number;
	error?: string;
	fileUrl?: string;
	steps: string[]; // 执行步骤（工具调用记录）
}

const tasks = new Map<string, ReportTask>();
const pending: ReportTask[] = [];
let runningCount = 0;
let taskSeq = 1;

// ---- SSE 广播 ----
const clients = new Set<ServerResponse>();
function broadcast(task: ReportTask, kind: "status" | "step") {
	if (clients.size === 0) return;
	const frame = `data: ${JSON.stringify({
		taskId: task.id,
		kind,
		status: task.status,
		steps: task.steps,
		fileUrl: task.fileUrl,
		error: task.error,
	})}\n\n`;
	for (const res of clients) {
		try {
			res.write(frame);
		} catch {
			clients.delete(res);
		}
	}
}

// ---- worker：每任务一个独立 session，跑完释放 ----
async function runTask(task: ReportTask) {
	task.status = "running";
	broadcast(task, "status");

	const { session } = await createAgentSession({
		tools: ["erp_query_sales", "generate_report"],
		customTools: [erpQuerySalesTool, generateReportTool],
		sessionManager: SessionManager.inMemory(),
		modelRuntime,
	});

	try {
		session.subscribe((event) => {
			if (event.type === "tool_execution_start") {
				task.steps.push(`${event.toolName} ${JSON.stringify(event.args).slice(0, 80)}`);
				broadcast(task, "step");
			}
		});

		const instruction = [
			`生成销售报表，任务ID：${task.id}。`,
			`报表要求：${task.title}。`,
			"流程：先用 erp_query_sales 查询近3个月数据，再按产品线汇总各月金额与总量、计算环比，",
			"最后调用 generate_report 生成 xlsx（明细一个 sheet、产品线汇总一个 sheet、洞察写入 insights），",
			"完成后告诉用户下载地址。",
		].join("");
		await session.prompt(instruction);

		// 从最后一条 assistant 消息里提取工具返回的文件地址
		const last = [...session.messages].reverse().find((m) => m.role === "assistant");
		const text = last?.content.map((c) => ("text" in c ? c.text : "")).join("") ?? "";
		const match = text.match(new RegExp(`/api/files/[\\w.-]+\\.(${FILE_EXT_PATTERN})`));
		if (!match) throw new Error("agent 未返回报表文件地址");
		task.fileUrl = match[0];
		task.status = "done";
	} catch (err) {
		task.error = err instanceof Error ? err.message : String(err);
		task.status = "failed";
	} finally {
		task.finishedAt = Date.now();
		session.dispose();
		broadcast(task, "status");
		runningCount--;
		dispatch(); // 腾出槽位，让队列中的下一个任务进入
	}
}

function dispatch() {
	while (runningCount < MAX_CONCURRENCY && pending.length > 0) {
		const task = pending.shift()!;
		runningCount++;
		runTask(task);
	}
}

function publicTask(t: ReportTask) {
	return { id: t.id, title: t.title, status: t.status, createdAt: t.createdAt, finishedAt: t.finishedAt, steps: t.steps, fileUrl: t.fileUrl, error: t.error, position: t.status === "queued" ? pending.indexOf(t) + 1 : undefined };
}

// ---- HTTP ----
const server = createServer(async (req, res) => {
	const url = req.url ?? "/";
	const json = (code: number, data: unknown) => {
		res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify(data));
	};

	if (req.method === "GET" && url === "/") {
		const html = await readFile(join(__dirname, "../public/report.html"), "utf8");
		res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
		res.end(html);
		return;
	}

	if (req.method === "POST" && url === "/api/tasks") {
		let body = "";
		for await (const chunk of req) body += chunk;
		let title = "";
		try {
			title = String(JSON.parse(body).title ?? "");
		} catch {}
		if (!title.trim()) return json(400, { error: "报表要求不能为空" });

		const task: ReportTask = {
			id: `RPT-${String(taskSeq++).padStart(3, "0")}`,
			title: title.trim(),
			status: "queued",
			createdAt: Date.now(),
			steps: [],
		};
		tasks.set(task.id, task);
		pending.push(task);
		dispatch();
		return json(200, { taskId: task.id, concurrency: MAX_CONCURRENCY, queued: pending.length });
	}

	if (req.method === "GET" && url === "/api/tasks") {
		return json(200, [...tasks.values()].map(publicTask));
	}

	if (req.method === "GET" && url === "/api/events") {
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		res.write(": connected\n\n");
		clients.add(res);
		req.on("close", () => clients.delete(res));
		return;
	}

	const fileMatch = url.match(new RegExp(`^/api/files/([\\w.-]+\\.(${FILE_EXT_PATTERN}))$`));
	if (req.method === "GET" && fileMatch) {
		try {
			const buf = await readFile(join(OUTPUT_DIR, fileMatch[1]));
			const ext = fileMatch[1].split(".").pop() ?? "";
			res.writeHead(200, { "content-type": FILE_MIME[ext] ?? "application/octet-stream", "content-disposition": `attachment; filename="${fileMatch[1]}"` });
			res.end(buf);
		} catch {
			res.writeHead(404).end("Not Found");
		}
		return;
	}

	res.writeHead(404).end("Not Found");
});

server.listen(PORT, () => {
	console.log(`报表任务服务器: http://localhost:${PORT}`);
	console.log(`并发 worker: ${MAX_CONCURRENCY}，产物目录: ${OUTPUT_DIR}`);
});
