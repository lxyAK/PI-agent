/**
 * server/ 模块纯函数回归：cookie 签名防篡改、本地账号口令校验、
 * 用户会话目录清洗（防越权路径）、会话 key 路由、角色判定。
 */
import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";
import { randomBytes, scryptSync } from "node:crypto";
import { makeUserCookie, readUser, verifyPassword, isAdmin, devUser, type LocalAccount } from "../src/server/auth";
import { sessionKeyOf, userSessionDir } from "../src/server/sessions";

function reqWithCookie(cookie: string): IncomingMessage {
	return { headers: { cookie } } as unknown as IncomingMessage;
}

describe("登录 cookie（HMAC 签名）", () => {
	it("合法 cookie 能解出用户", () => {
		const cookie = makeUserCookie({ email: "a@local", name: "A" });
		const user = readUser(reqWithCookie(cookie));
		expect(user).toEqual({ email: "a@local", name: "A" });
	});

	it("篡改 payload 后签名校验失败（返回 null）", () => {
		const cookie = makeUserCookie({ email: "a@local", name: "A" });
		const [value] = cookie.match(/pi_user=([^;]+)/)![1].split(".");
		const forged = Buffer.from(JSON.stringify({ email: "admin@local", name: "Admin" })).toString("base64url");
		const tampered = `pi_user=${forged}.${Buffer.from(value).toString("base64url")}`;
		expect(readUser(reqWithCookie(tampered))).toBeNull();
	});

	it("无 cookie / 垃圾 cookie 返回 null", () => {
		expect(readUser(reqWithCookie(""))).toBeNull();
		expect(readUser(reqWithCookie("pi_user=garbage"))).toBeNull();
	});
});

describe("本地账号口令（scrypt）", () => {
	const account: LocalAccount = (() => {
		const salt = randomBytes(16).toString("hex");
		return { salt, hash: scryptSync("s3cret", salt, 64).toString("hex"), name: "t" };
	})();

	it("正确密码通过", () => {
		expect(verifyPassword(account, "s3cret")).toBe(true);
	});

	it("错误密码拒绝", () => {
		expect(verifyPassword(account, "wrong")).toBe(false);
	});
});

describe("用户会话目录与 key", () => {
	it("email 中的路径字符被清洗（目录 resolve 后仍在 .pi-sessions 内）", () => {
		const dir = userSessionDir("../evil@x");
		// 清洗后 email 段不含路径分隔符（".." 保留但已无穿越能力，只是普通目录名）
		const seg = dir.replaceAll("\\", "/").split("/").pop()!;
		expect(seg).not.toMatch(/[/\\]/);
		expect(dir.replaceAll("\\", "/")).toMatch(/\.pi-sessions\/[^/]+$/);
	});

	it("email 空格等非法字符替换为下划线", () => {
		expect(userSessionDir("a b@local").endsWith("a_b@local")).toBe(true);
	});

	it("sessionKeyOf 按 email+会话文件拼接（SSE/队列路由用）", () => {
		expect(sessionKeyOf("a@local", "C:/s.jsonl")).toBe("a@local\nC:/s.jsonl");
	});
});

describe("角色判定", () => {
	it("DEV_LOGIN 开发账号始终是管理员", () => {
		expect(isAdmin(devUser)).toBe(true);
	});

	it("未配 ADMIN_USERS 名单时普通用户不是管理员", () => {
		expect(isAdmin({ email: "someone@gmail.com" })).toBe(false);
	});
});
