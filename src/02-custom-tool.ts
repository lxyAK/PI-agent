/**
 * 自定义工具示例：内置工具 + defineTool 自定义工具组合
 *
 * 运行（需先配置 API key）：
 *   npm run tool
 */
import { Type } from "typebox";
import {
	createAgentSession,
	defineTool,
	ModelRuntime,
	SessionManager,
} from "@earendil-works/pi-coding-agent";

// 用 typebox 定义参数 schema，defineTool 定义自定义工具
const systemStatusTool = defineTool({
	name: "system_status",
	label: "System Status",
	description: "获取当前 Node 进程的运行状态（运行时长、内存占用）",
	parameters: Type.Object({}),
	execute: async () => ({
		content: [
			{
				type: "text",
				text: `运行时长: ${Math.round(process.uptime())}s, 内存占用: ${Math.round(process.memoryUsage().rss / 1024 / 1024)}MB`,
			},
		],
		details: {},
	}),
});

const modelRuntime = await ModelRuntime.create();
const { session } = await createAgentSession({
	// 工具白名单：只保留只读内置工具 + 自定义工具（名字也要加进来）
	tools: ["read", "grep", "find", "ls", "system_status"],
	customTools: [systemStatusTool],
	sessionManager: SessionManager.inMemory(),
	modelRuntime,
});

try {
	session.subscribe((event) => {
		switch (event.type) {
			case "message_update":
				if (event.assistantMessageEvent.type === "text_delta") {
					process.stdout.write(event.assistantMessageEvent.delta);
				}
				break;
			case "tool_execution_start":
				console.log(`\n[调用工具] ${event.toolName}`);
				break;
			case "tool_execution_end":
				console.log(`[工具结果] ${event.isError ? "失败" : "成功"}`);
				break;
		}
	});

	console.log("回答：");
	await session.prompt("先查一下系统状态，再列出当前目录里的文件");
	console.log("\n");
} finally {
	session.dispose();
}
