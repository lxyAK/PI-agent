// 只读探针：逐个切换模型，报告每个模型支持的思考档位集（不发 LLM 请求）
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir() });
const manager = SessionManager.inMemory(process.cwd());
const modelRuntime = await ModelRuntime.create();
const { session } = await createAgentSession({ tools: ["read"], resourceLoader: loader, sessionManager: manager, modelRuntime });

for (const m of modelRuntime.getModels(session.model.provider)) {
	await session.setModel(m);
	console.log(`${m.name} (${m.id}) →`, JSON.stringify(session.getAvailableThinkingLevels()), "钳制后当前档:", session.thinkingLevel);
}
session.dispose();
