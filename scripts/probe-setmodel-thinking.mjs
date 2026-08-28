// 假设验证：K2.7 会话中途 setModel 切 k3 后，思考是否丢失（模拟用户操作路径）
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir() });
const modelRuntime = await ModelRuntime.create();
const manager = SessionManager.inMemory(process.cwd());
const { session } = await createAgentSession({ tools: [], resourceLoader: loader, sessionManager: manager, modelRuntime });

const show = (tag) => {
	const m = session.messages.at(-1);
	const blocks = m?.content?.map((b) => b.type).join(" + ") ?? "(无)";
	const text = m?.content?.find((b) => b.type === "text")?.text ?? "";
	console.log(tag, "块:", blocks, "| text头:", JSON.stringify(text.slice(0, 80)));
};

await session.prompt("用一句话介绍西安");
show("[1] K2.7 首轮:");

await session.setModel(modelRuntime.getModels("kimi-coding").find((m) => m.id === "k3"));
console.log("已切 k3，当前档位:", session.thinkingLevel, "可用档:", JSON.stringify(session.getAvailableThinkingLevels()));
await session.prompt("再用一句话介绍兵马俑");
show("[2] k3 切换后:");

await session.setThinkingLevel("max");
await session.prompt("用一句话介绍大雁塔");
show("[3] k3 max 档:");
session.dispose();
