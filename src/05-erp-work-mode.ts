/**
 * ERP "work 模式"示例：一条任务指令 → agent 自主多轮调用 ERP 工具 → 结构化产出
 *
 * 模拟 ERP 集成的核心模式：
 *   1. 用 defineTool 把 ERP API 包装成 agent 工具（这里用 mock 数据，实际替换为 ERP 接口调用）
 *   2. 只给 agent 需要的最小工具集（白名单）
 *   3. session.prompt() 一次调用，agent 自主完成整个任务（类似 codex exec / work 模式）
 *   4. 事件流监控进度，结束后从消息历史取最终报告
 *
 * 运行：npm run erp
 */
import { Type } from "typebox";
import {
	createAgentSession,
	defineTool,
	ModelRuntime,
	SessionManager,
} from "@earendil-works/pi-coding-agent";

// ---- 把 ERP API 包装成 agent 工具（生产环境里 execute 内改为 fetch 调 ERP 接口）----
const MOCK_ORDERS: Record<string, { customer: string; amount: number; status: string }> = {
	"SO-2001": { customer: "ACME", amount: 8800.0, status: "已发货" },
	"SO-2002": { customer: "Globex", amount: 1250.5, status: "待审核" },
	"SO-2003": { customer: "Initech", amount: 999.99, status: "已发货" },
};

const getOrderTool = defineTool({
	name: "erp_get_order",
	label: "ERP 查单",
	description: "按订单号查询 ERP 订单详情（客户、金额、状态）",
	parameters: Type.Object({
		orderNo: Type.String({ description: "订单号，如 SO-2001" }),
	}),
	execute: async (_id, { orderNo }) => {
		const order = MOCK_ORDERS[orderNo];
		return {
			content: [{ type: "text", text: order ? JSON.stringify({ orderNo, ...order }) : `订单 ${orderNo} 不存在` }],
			details: {},
			isError: !order,
		};
	},
});

const updateNoteTool = defineTool({
	name: "erp_update_note",
	label: "ERP 备注",
	description: "给订单追加备注（写操作演示，需提供操作原因）",
	parameters: Type.Object({
		orderNo: Type.String(),
		note: Type.String({ description: "备注内容" }),
	}),
	execute: async (_id, { orderNo, note }) => {
		// 生产环境：调用 ERP 写接口，并记录审计日志
		console.log(`\n[ERP 写操作] ${orderNo} <- "${note}"`);
		return {
			content: [{ type: "text", text: `已更新订单 ${orderNo} 的备注` }],
			details: {},
		};
	},
});

// ---- 创建任务会话：只给 ERP 工具，不给文件/bash 等无关工具 ----
const modelRuntime = await ModelRuntime.create();
const { session } = await createAgentSession({
	tools: ["erp_get_order", "erp_update_note"],
	customTools: [getOrderTool, updateNoteTool],
	sessionManager: SessionManager.inMemory(), // 生产环境用 SessionManager.create(cwd) 持久化审计
	modelRuntime,
});

try {
	session.subscribe((event) => {
		if (event.type === "tool_execution_start") {
			console.log(`> 调用 ${event.toolName}`, JSON.stringify(event.args));
		}
	});

	// ---- work 模式：一条任务指令，agent 自主规划、多轮调用工具、产出报告 ----
	const task = [
		"审计本周待处理订单：SO-2001、SO-2002、SO-2003。",
		"规则：金额超过 5000 的已发货订单标记为'大单'；待审核订单要补一条备注'待财务复核'。",
		"最后输出汇总表格和异常清单。",
	].join("");

	console.log(`任务：${task}\n`);
	await session.prompt(task);

	// 取最后一条 assistant 消息作为最终报告（也可在 agent_end 事件里拿 event.messages）
	const last = [...session.messages].reverse().find((m) => m.role === "assistant");
	console.log("\n==== 最终报告 ====");
	console.log(last?.content.map((c) => ("text" in c ? c.text : "")).join(""));
} finally {
	session.dispose();
}
