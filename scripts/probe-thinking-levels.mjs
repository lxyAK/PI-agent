// 只读探针：创建临时会话实例（不发 LLM 请求），报告默认模型与其思考档位
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const dir = await mkdtemp(join(tmpdir(), "pi-probe-"));
try {
	const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir: getAgentDir() });
	const manager = SessionManager.inMemory(process.cwd());
	const modelRuntime = await ModelRuntime.create();
	const { session } = await createAgentSession({
		tools: ["read"],
		resourceLoader: loader,
		sessionManager: manager,
		modelRuntime,
	});
	const m = session.model;
	console.log("model:", m?.providerId ?? m?.provider, "/", m?.id ?? m?.modelId);
	console.log("supportsThinking:", session.supportsThinking());
	console.log("thinkingLevel(当前):", session.thinkingLevel);
	console.log("availableThinkingLevels:", JSON.stringify(session.getAvailableThinkingLevels()));
	session.dispose();
} finally {
	await rm(dir, { recursive: true, force: true });
}
