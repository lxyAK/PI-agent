/**
 * todo_write 工具：前后端整体移植自 dsh tool-todo（MIT，Copyright 2026 DeepSeek），
 * 语义保持一致——replace-all（每次提交完整列表）、串行纪律（至多一个 in_progress）、
 * 快照写入会话转录（pi 的 appendCustomEntry("todo/write") 不进 LLM 上下文，等价
 * dsh 的 session.append('todo/write')），回放=事件折叠 last-write-wins（见 todoOf）。
 *
 * 与 dsh 的架构差异仅一处：pi 工具 execute 的 ctx.sessionManager 为只读，写入经
 * attach() 后置绑定的会话引用（createSessionEntry 创建会话后立即 attach）。
 */
import { Type } from "typebox";
import { defineTool, type AgentSession, type SessionEntry } from "@earendil-works/pi-coding-agent";

/** 单条待办（dsh TodoItem 同构） */
export interface TodoItem {
	content: string;
	status: "pending" | "in_progress" | "completed";
}

/** 转录条目 customType（读写共用，todoOf 折叠按此识别） */
export const TODO_ENTRY_TYPE = "todo/write";

const DESCRIPTION_HEAD =
	"Record and update a structured task list for the current work. Send the ENTIRE "
	+ "list every call — it REPLACES the previous list (there are no partial updates, "
	+ "no per-item edits). Use it to plan multi-step work and show progress: add one "
	+ "todo per concrete step before you start. ";

// 串行部署：同一时间至多一个 in_progress（dsh DESCRIPTION_SINGLE）
const DESCRIPTION_SINGLE =
	"Keep AT MOST ONE todo `in_progress` at a "
	+ "time; while work remains, exactly one active task should be `in_progress`. ";

const DESCRIPTION_TAIL =
	"Mark a todo "
	+ "`completed` the moment it is done (do not batch completions), and allow no "
	+ "`in_progress` item only once all work is complete. Skip the list for trivial "
	+ "single-step tasks. Statuses: `pending` (not started), `in_progress` (being "
	+ "worked on now), `completed` (finished).";

/** dsh toTodoList：值约束校验（schema 层只保证形状）并构造规范列表 */
export function toTodoList(raw: { content: string; status: string }[]): TodoItem[] {
	const todos: TodoItem[] = [];
	const seen = new Set<string>();
	let active = 0;
	for (const item of raw) {
		const content = item.content.trim();
		if (content.length === 0) {
			throw new Error("invalid todo: `content` must be a non-empty string");
		}
		if (seen.has(content)) {
			throw new Error(`invalid todos: duplicate content ${JSON.stringify(content)}`);
		}
		seen.add(content);
		if (item.status === "in_progress") active++;
		todos.push({ content, status: item.status as TodoItem["status"] });
	}
	if (active > 1) {
		throw new Error(`invalid todos: at most one task may be in_progress (got ${active})`);
	}
	return todos;
}

/** SSE 广播函数签名（由 server/sessions 提供，避免反向依赖） */
type Broadcast = (email: string, payload: Record<string, unknown>) => void;

/**
 * todo_write 工具工厂。attach 必须在会话创建后立即调用（工具写转录需要会话引用）。
 * 广播 {type:"todo", sid, todos} 由工具内直接发出（不依赖 entry_appended 触发假设）。
 */
export function makeTodoWriteTool(email: string, sessionFile: string, broadcast: Broadcast) {
	// createAgentSession 的 customTools 先于会话存在，写入引用后置绑定
	let session: AgentSession | undefined;

	const tool = defineTool({
		name: "todo_write",
		label: "Todo List",
		description: DESCRIPTION_HEAD + DESCRIPTION_SINGLE + DESCRIPTION_TAIL,
		parameters: Type.Object({
			todos: Type.Array(
				Type.Object({
					content: Type.String({ description: "What the task is — a short imperative line." }),
					status: Type.Union([Type.Literal("pending"), Type.Literal("in_progress"), Type.Literal("completed")], {
						description: "pending (not started) | in_progress (now) | completed (done).",
					}),
				}),
				{ description: "The COMPLETE task list, replacing any previous list." },
			),
		}),
		execute: async (_id, params) => {
			const todos = toTodoList(params.todos);
			if (!session) throw new Error("todo_write requires an owning agent session");
			session.sessionManager.appendCustomEntry(TODO_ENTRY_TYPE, { todos });
			broadcast(email, { type: "todo", sid: sessionFile, todos });
			const count = (status: TodoItem["status"]) => todos.filter((t) => t.status === status).length;
			return {
				content: [
					{
						type: "text",
						text: `Updated todo list: ${count("pending")} pending, ${count("in_progress")} in progress, ${count("completed")} completed.`,
					},
				],
				details: {},
			};
		},
	});

	return {
		tool,
		attach: (s: AgentSession) => {
			session = s;
		},
	};
}

/**
 * 从会话条目流折叠当前 todo 状态（dsh 投影规则的离线版）：
 * 倒序扫描——先遇到 todo/write 快照返回它；先遇到 user 消息（新回合已开始）
 * 返回 null（dsh fold：turn/start 清空，回合结束后清单保留可见）。
 */
export function todoOf(entries: SessionEntry[]): TodoItem[] | null {
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i] as { type: string; customType?: string; data?: unknown; message?: { role?: string } };
		if (e.type === "custom" && e.customType === TODO_ENTRY_TYPE) {
			const data = e.data as { todos?: TodoItem[] } | undefined;
			return data?.todos ?? null;
		}
		if (e.type === "message" && e.message?.role === "user") {
			return null;
		}
	}
	return null;
}
