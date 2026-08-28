/**
 * 最小 SDK 示例：创建会话、订阅流式输出、发送 prompt
 *
 * 运行（需先配置 API key）：
 *   npm run ask -- "用一句话介绍你自己"
 *   npm run ask            # 默认问题
 */
import { createAgentSession, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";

const question = process.argv[2] ?? "当前目录下有哪些文件？";

const modelRuntime = await ModelRuntime.create();
const { session } = await createAgentSession({
	// 内存会话，不落盘；换成 SessionManager.create(process.cwd()) 可持久化
	sessionManager: SessionManager.inMemory(),
	modelRuntime,
	// 不指定 model 时：从 settings 取默认，否则取第一个可用模型
});

try {
	session.subscribe((event) => {
		if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
			process.stdout.write(event.assistantMessageEvent.delta);
		}
	});

	console.log(`问题：${question}\n回答：`);
	await session.prompt(question);
	console.log("\n");
} finally {
	session.dispose();
}
