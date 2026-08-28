// 只读探针：session.model 运行时字段形状 + getModels 按 provider 过滤验证
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir() });
const manager = SessionManager.inMemory(process.cwd());
const modelRuntime = await ModelRuntime.create();
const { session } = await createAgentSession({ tools: ["read"], resourceLoader: loader, sessionManager: manager, modelRuntime });
const m = session.model;
console.log("model fields:", JSON.stringify(Object.keys(m)));
console.log("providerId:", m.providerId, "| provider:", m.provider, "| id:", m.id, "| modelId:", m.modelId, "| name:", m.name);
const providerId = m.providerId ?? m.provider;
const same = modelRuntime.getModels(providerId).map((x) => `${x.id}=${x.name}`);
console.log("getModels(providerId):", JSON.stringify(same));
console.log("levels:", JSON.stringify(session.getAvailableThinkingLevels()), "current:", session.thinkingLevel);
session.dispose();
