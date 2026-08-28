// 抓请求体取证：patch globalThis.fetch，加载用户历史 + k3 + max 档发一条请求，
// 打印发往 api.kimi.com 的请求体中 thinking / output_config / 消息规模（不打印正文全文）
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const SRC = "D:/.opensource/pi-sdk-demo/.pi-sessions/qq252549200@gmail.com/2026-08-28T02-26-39-483Z_01a04630-d0fb-7743-b403-ae34013e5f36.jsonl";
const dir = await mkdtemp(join(tmpdir(), "pi-k3-repro-"));
const file = join(dir, "session.jsonl");
await cp(SRC, file);

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
	const url = String(input instanceof Request ? input.url : input);
	if (url.includes("api.kimi.com") && init?.body) {
		try {
			const body = JSON.parse(String(init.body));
			const hist = body.messages ?? [];
			const blockTypes = new Map();
			for (const m of hist) for (const b of m.content ?? []) {
				const k = `${m.role}:${typeof b === "string" ? "str" : b.type}`;
				blockTypes.set(k, (blockTypes.get(k) ?? 0) + 1);
			}
			console.log("[REQ]", url);
			console.log("  model:", body.model, "| thinking:", JSON.stringify(body.thinking), "| output_config:", JSON.stringify(body.output_config));
			console.log("  max_tokens:", body.max_tokens, "| 历史消息数:", hist.length);
			console.log("  历史块统计:", JSON.stringify([...blockTypes]));
		} catch {}
	}
	return realFetch(input, init);
};

try {
	const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir() });
	const modelRuntime = await ModelRuntime.create();
	const manager = SessionManager.open(file, dir, process.cwd());
	const { session } = await createAgentSession({ tools: ["read"], resourceLoader: loader, sessionManager: manager, modelRuntime });
	console.log("模型:", session.model.id, "| 档位:", session.thinkingLevel);
	const events = [];
	const unsub = session.subscribe((ev) => {
		if (ev.type === "message_update") events.push(ev.assistantMessageEvent.type);
	});
	await session.prompt("收到。请只回复两个字：好的");
	unsub();
	console.log("事件:", events.join(" → "));
	console.log("新块:", session.messages.at(-1)?.content?.map((b) => b.type).join("+"));
	session.dispose();
} finally {
	await rm(dir, { recursive: true, force: true });
}
