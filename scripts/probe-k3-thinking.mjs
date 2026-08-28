// 事件流探针：分别用 k3(max档) 和 kimi-for-coding 发一条最小请求，打印 assistantMessageEvent 类型序列
// 对比思考是否走 thinking_delta 通道（费用 <0.01 分：几十 token）
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir() });
const modelRuntime = await ModelRuntime.create();

async function probe(modelId, level) {
	const manager = SessionManager.inMemory(process.cwd());
	const { session } = await createAgentSession({ tools: [], resourceLoader: loader, sessionManager: manager, modelRuntime });
	const target = modelRuntime.getModels("kimi-coding").find((m) => m.id === modelId);
	await session.setModel(target);
	if (level) session.setThinkingLevel(level);
	const events = [];
	const unsub = session.subscribe((event) => {
		if (event.type === "message_update") {
			events.push(event.assistantMessageEvent.type);
		}
	});
	await session.prompt("用一句话回答：1+1等于几？");
	unsub();
	// 转录终态块结构
	const blocks = session.messages.at(-1)?.content?.map((b) => b.type) ?? [];
	console.log(`\n=== ${modelId} (${level ?? "default"}) ===`);
	console.log("事件序列:", events.join(" → "));
	console.log("终态块:", blocks.join(" + "));
	const text = session.messages.at(-1)?.content?.find((b) => b.type === "text")?.text ?? "";
	console.log("text 块内容:", JSON.stringify(text.slice(0, 300)));
	session.dispose();
}

await probe("kimi-for-coding", "high");
await probe("k3", "max");
await probe("k3", null);
