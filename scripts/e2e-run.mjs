/**
 * e2e 驱动：发一条真实任务消息，捕获 SSE 事件流直到 turn_end，
 * 产出人类可读时间线（工具调用顺序/摘要/结果预览/最终回复）与原始事件 JSONL。
 * 用法：node scripts/e2e-run.mjs <名字> <消息JSON文件> [--new-session] [--port 3220] [--timeout 900]
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";

const args = process.argv.slice(2);
const name = args[0];
const msgFile = args[1];
const newSession = args.includes("--new-session");
const openPath = args.find((a) => a.startsWith("--open="))?.slice(7);
const port = Number(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 3220);
const timeoutSec = Number(args.find((a) => a.startsWith("--timeout="))?.slice(10) ?? 900);
const outDir = args.find((a) => a.startsWith("--out="))?.slice(6) ?? "../产物/zcode/e2e";

if (!name || !msgFile) {
	console.error("用法: node scripts/e2e-run.mjs <名字> <消息JSON文件> [--new-session] [--port=3220]");
	process.exit(2);
}
const BASE = `http://127.0.0.1:${port}`;
const message = String(JSON.parse(await readFile(msgFile, "utf8")).message);

await mkdir(outDir, { recursive: true });

// 1) 可选新会话 / 打开既有会话（延续上下文的链式用例）
let sid = "";
if (newSession) {
	const r = await fetch(`${BASE}/api/sessions/new`, { method: "POST" });
	const j = await r.json();
	sid = j.sessionFile ?? "";
	console.log(`[session] new: ${sid}`);
} else if (openPath) {
	const r = await fetch(`${BASE}/api/sessions/open`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ path: openPath }),
	});
	const j = await r.json();
	if (!j.ok) {
		console.error(`[session] open 失败:`, j);
		process.exit(1);
	}
	sid = openPath;
	console.log(`[session] opened: ${sid}`);
}

// 2) 订阅事件流（buffer 手工解析 data: 行）
const events = [];
const textParts = [];
const tools = [];
const files = [];
let done;
let settleTimer = null;
const finished = new Promise((r) => (done = r));
const ac = new AbortController();
const timer = setTimeout(() => {
	console.error(`[timeout] ${timeoutSec}s 未收到 turn_end`);
	ac.abort();
	done();
}, timeoutSec * 1000);

/** turn_end 到手后须静默 2.5s 才算回合真结束：SDK 追加用户条目时会广播
 *  turn_end+agent_start 轮次分界对（假信号），期间还有后续事件则继续听 */
function onSettle() {
	clearTimeout(settleTimer);
	settleTimer = setTimeout(() => {
		clearTimeout(timer);
		done();
	}, 2500);
}

(async () => {
	const res = await fetch(`${BASE}/api/events`, { signal: ac.signal });
	const reader = res.body.getReader();
	const dec = new TextDecoder();
	let buf = "";
	try {
		for (;;) {
			const { value, done: d } = await reader.read();
			if (d) break;
			buf += dec.decode(value, { stream: true });
			let idx;
			while ((idx = buf.indexOf("\n\n")) >= 0) {
				const chunk = buf.slice(0, idx);
				buf = buf.slice(idx + 2);
				for (const line of chunk.split("\n")) {
					if (!line.startsWith("data: ")) continue;
					try {
						const ev = JSON.parse(line.slice(6));
						events.push(ev);
						if (ev.sid && sid && ev.sid !== sid) continue;
						if (ev.type === "text_delta") textParts.push(ev.delta);
						else if (ev.type === "tool_start") tools.push({ id: ev.id, tool: ev.tool, summary: ev.summary, status: "running" });
						else if (ev.type === "tool_end") {
							const t = tools.find((x) => x.id === ev.id);
							if (t) {
								t.status = ev.isError ? "error" : "ok";
								t.result = ev.result;
							}
						} else if (ev.type === "file") files.push(ev.url);
						else if (ev.type === "error") console.error(`[agent-error]`, ev.message ?? ev);
						clearTimeout(settleTimer); // 任何事件都重置静默计时
						if (ev.type === "turn_end" && (!sid || ev.sid === sid)) onSettle();
					} catch {}
				}
			}
		}
	} catch {}
})();

// 3) 发消息
await new Promise((r) => setTimeout(r, 300)); // 等 SSE 连接建立
const cr = await fetch(`${BASE}/api/chat`, {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({ message }),
});
console.log(`[chat] ${cr.status}`, (await cr.json()));
if (!sid) {
	// 未开新会话时从事件流里学 sid（第一个 tool/text 事件的归属）
}

await finished;
await new Promise((r) => setTimeout(r, 300));
ac.abort();

// 4) 留档
const reply = textParts.join("");
const lines = [];
lines.push(`# ${name}`, "", `## 任务输入`, "", "```", message, "```", "", `## 工具时间线（${tools.length} 次调用）`, "");
for (const t of tools) {
	lines.push(`- ${t.status === "ok" ? "✓" : t.status === "error" ? "✕" : "◌"} **${t.tool}** ${t.summary ?? ""}`);
	if (t.result) lines.push(`  - 结果: ${String(t.result).slice(0, 300).replace(/\n/g, " ")}`);
}
if (files.length) lines.push("", "## 产物文件", "", ...files.map((u) => `- ${u}`));
lines.push("", "## 最终回复", "", reply || "（无文本回复）", "");
await writeFile(`${outDir}/${name}.md`, lines.join("\n"), "utf8");
await writeFile(`${outDir}/${name}.events.jsonl`, events.map((e) => JSON.stringify(e)).join("\n"), "utf8");
console.log(`[done] tools=${tools.length} files=${files.length} reply=${reply.length} 字`);
console.log(`[saved] ${outDir}/${name}.md`);
