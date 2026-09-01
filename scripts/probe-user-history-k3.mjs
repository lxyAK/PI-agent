// 终极复现：加载用户会话完整历史（K2.7 thinking 块 + 图片 toolResult），切 k3 后发最小请求
// 转录已复制到 tmp，绝不写回用户文件
// 用法：node --env-file=.env scripts/probe-user-history-k3.mjs <会话jsonl绝对路径>
//   （历史调试用的个人会话路径不再硬编码，须显式传入，其他环境可复用）
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const SRC = process.argv[2];
if (!SRC || !SRC.endsWith(".jsonl")) {
	console.error("用法: node --env-file=.env scripts/probe-user-history-k3.mjs <会话jsonl绝对路径>");
	process.exit(2);
}
const dir = await mkdtemp(join(tmpdir(), "pi-k3-repro-"));
const file = join(dir, "session.jsonl");
await cp(SRC, file);

try {
	const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir() });
	const modelRuntime = await ModelRuntime.create();
	const manager = SessionManager.open(file, dir, process.cwd());
	const { session } = await createAgentSession({ tools: ["read"], resourceLoader: loader, sessionManager: modelRuntime ? manager : manager });
	// 挂 payload 钩子须在 createAgentSession 之前——改为构造后通过 session 底层？改用 createAgentSession 选项


	console.log("加载历史消息数:", session.messages.length);
	console.log("当前模型:", session.model.id, "| 档位:", session.thinkingLevel);
	// 历史 k3 消息在文件里的块结构（读原文件已知：text 无 thinking）
	const lastK3 = session.messages.filter((m) => m.role === "assistant").at(-1);
	console.log("会话内最后一条 assistant 块:", lastK3?.content?.map((b) => b.type).join("+"));

	// 当前会话已是 k3（转录里持久化了）——直接发最小请求
	const events = [];
	const unsub = session.subscribe((ev) => {
		if (ev.type === "message_update") events.push(ev.assistantMessageEvent.type);
	});
	await session.prompt("收到。请只回复两个字：好的");
	unsub();
	const m = session.messages.at(-1);
	console.log("事件序列:", events.slice(0, 8).join(" → "), "... 共", events.length);
	console.log("新消息块:", m?.content?.map((b) => b.type).join(" + "));
	const text = m?.content?.find((b) => b.type === "text")?.text ?? "";
	console.log("text 内容:", JSON.stringify(text.slice(0, 200)));
	session.dispose();
} finally {
	await rm(dir, { recursive: true, force: true });
}
