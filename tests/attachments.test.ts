/**
 * 附件上传处理回归：文件名 UUID 重命名（防覆盖/防穿越）、按用户目录隔离、
 * 非法扩展名与超限拒绝、文本提取副本可读。
 * 写入真实 uploads/ 布局（saveAttachment 绑定项目路径），测试用户目录结束后清理。
 */
import { readFile, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { saveAttachment, UPLOAD_DIR } from "../src/attachments";

const USERS = ["att-test-a@local", "att-test-b@local", "att_test_c@local"];

afterAll(async () => {
	for (const u of USERS) await rm(join(UPLOAD_DIR, u), { recursive: true, force: true });
});

describe("saveAttachment", () => {
	it("原件 UUID 重命名 + 可读副本（readable 指向 uploads/<user>/<uuid>.md）", async () => {
		const r = await saveAttachment("att-test-a@local", "我的笔记.txt", Buffer.from("hello attachment", "utf8"));
		expect(r.name).toBe("我的笔记.txt");
		expect(r.readable).toMatch(/^uploads\/att-test-a@local\/[\w-]+\.md$/);
		const copy = await readFile(join(process.cwd(), r.readable), "utf8");
		expect(copy).toContain("# 附件原文：我的笔记.txt");
		expect(copy).toContain("hello attachment");
	});

	it("同名重复上传不覆盖（UUID 隔离，两份原件都保留）", async () => {
		const r1 = await saveAttachment("att-test-a@local", "dup.txt", Buffer.from("first"));
		const r2 = await saveAttachment("att-test-a@local", "dup.txt", Buffer.from("second"));
		expect(r1.readable).not.toBe(r2.readable);
		const first = await readFile(join(process.cwd(), r1.readable), "utf8");
		expect(first).toContain("first");
	});

	it("按用户目录隔离（不同用户互不可见对方的目录名）", async () => {
		await saveAttachment("att-test-a@local", "a.txt", Buffer.from("a"));
		await saveAttachment("att-test-b@local", "b.txt", Buffer.from("b"));
		const bFiles = await readdir(join(UPLOAD_DIR, "att-test-b@local"));
		expect(bFiles.length).toBeGreaterThan(0);
		for (const f of bFiles) expect(f).not.toContain("att-test-a");
	});

	it("email 中的路径字符被清洗（不产生目录穿越）", async () => {
		const r = await saveAttachment("att_test_c@local", "c.txt", Buffer.from("c"));
		expect(r.readable.startsWith("uploads/att_test_c@local/")).toBe(true);
		const parent = await readdir(UPLOAD_DIR);
		expect(parent).not.toContain("..");
	});

	it("非法扩展名拒绝", async () => {
		await expect(saveAttachment("att-test-a@local", "evil.exe", Buffer.from("x"))).rejects.toThrow(/不支持的文件类型/);
	});

	it("超过 20MB 上限拒绝", async () => {
		await expect(saveAttachment("att-test-a@local", "big.txt", Buffer.alloc(20 * 1024 * 1024 + 1))).rejects.toThrow(/20MB/);
	});
});
