/**
 * todo_write 工具回归：toTodoList 值约束（dsh 语义——trim 非空/内容去重/串行单 active）、
 * todoOf 会话条目折叠（last-write-wins、新回合清空）。真会话用 SessionManager.inMemory。
 */
import { describe, expect, it } from "vitest";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { todoOf, toTodoList, TODO_ENTRY_TYPE } from "../src/todo-tools";

describe("toTodoList（dsh 值约束）", () => {
	it("正常列表：trim 内容、保持顺序", () => {
		const out = toTodoList([
			{ content: "  读文件  ", status: "completed" },
			{ content: "写报告", status: "in_progress" },
			{ content: "交付", status: "pending" },
		]);
		expect(out).toEqual([
			{ content: "读文件", status: "completed" },
			{ content: "写报告", status: "in_progress" },
			{ content: "交付", status: "pending" },
		]);
	});

	it("空内容（含纯空白）拒绝", () => {
		expect(() => toTodoList([{ content: "   ", status: "pending" }])).toThrow(/non-empty/);
	});

	it("重复内容拒绝", () => {
		expect(() =>
			toTodoList([
				{ content: "同一件事", status: "completed" },
				{ content: "同一件事", status: "pending" },
			]),
		).toThrow(/duplicate content/);
	});

	it("串行纪律：多个 in_progress 拒绝（无并行部署）", () => {
		expect(() =>
			toTodoList([
				{ content: "a", status: "in_progress" },
				{ content: "b", status: "in_progress" },
			]),
		).toThrow(/at most one task may be in_progress/);
	});

	it("单 in_progress 合法", () => {
		expect(() =>
			toTodoList([
				{ content: "a", status: "in_progress" },
				{ content: "b", status: "pending" },
			]),
		).not.toThrow();
	});
});

describe("todoOf 会话折叠（真 SessionManager）", () => {
	const cwd = process.cwd();
	function newSession() {
		// 探针同款：inMemory 会话不落盘、不发模型请求
		return SessionManager.inMemory(cwd);
	}

	it("无 todo 条目时为 null", () => {
		expect(todoOf(newSession().getEntries())).toBeNull();
	});

	it("写入快照后返回最后一次（last-write-wins）", () => {
		const m = newSession();
		m.appendCustomEntry(TODO_ENTRY_TYPE, { todos: [{ content: "旧", status: "pending" }] });
		m.appendCustomEntry(TODO_ENTRY_TYPE, { todos: [{ content: "新", status: "completed" }] });
		expect(todoOf(m.getEntries())).toEqual([{ content: "新", status: "completed" }]);
	});

	it("快照之后出现 user 消息（新回合开始）→ 清空为 null", () => {
		const m = newSession();
		m.appendCustomEntry(TODO_ENTRY_TYPE, { todos: [{ content: "计划", status: "completed" }] });
		m.appendMessage({ role: "user", content: "再干一票", timestamp: Date.now() } as never);
		expect(todoOf(m.getEntries())).toBeNull();
	});

	it("快照之前的 user 消息不影响（回合内的持续更新可见）", () => {
		const m = newSession();
		m.appendMessage({ role: "user", content: "干活", timestamp: Date.now() } as never);
		m.appendCustomEntry(TODO_ENTRY_TYPE, { todos: [{ content: "计划", status: "in_progress" }] });
		expect(todoOf(m.getEntries())).toEqual([{ content: "计划", status: "in_progress" }]);
	});
});
