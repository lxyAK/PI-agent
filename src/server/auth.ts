/**
 * 认证与账号：HMAC 签名 cookie、OAuth state/代理、本地账号库（demo 级 JSON 存储 + scrypt）、
 * 角色判定（ADMIN_USERS 名单）。由 04-web-server 抽出。
 *
 * cookie 签名密钥为进程级随机：重启后旧 cookie 失效（demo 可接受）。
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { ProxyAgent } from "undici";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? "";
export const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET ?? "";
// 开发模式：DEV_LOGIN=1 时跳过登录（适合没配 Google 凭据时的本地体验/联调）
export const DEV_LOGIN = process.env.DEV_LOGIN === "1";
export const devUser = { email: "dev@local", name: "开发模式", dev: true } as const;

// 角色控制：ADMIN_USERS 名单内（逗号分隔完整邮箱；本地账号写作 用户名@local）才可进后台管理，
// 未配名单时所有真实用户都是普通用户；DEV_LOGIN 的开发账号始终视为管理员便于调试
const ADMIN_USERS = new Set(
	(process.env.ADMIN_USERS ?? "")
		.split(",")
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean),
);
export function isAdmin(user: { email: string; dev?: boolean }) {
	return user.dev === true || ADMIN_USERS.has(user.email.toLowerCase());
}

// ---- 登录态：HMAC 签名 cookie ----
const AUTH_SECRET = randomBytes(32);
function sign(value: string) {
	return createHmac("sha256", AUTH_SECRET).update(value).digest("base64url");
}
export function makeUserCookie(payload: { email: string; name: string }) {
	const value = Buffer.from(JSON.stringify(payload)).toString("base64url");
	return `pi_user=${value}.${sign(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`;
}
export function readUser(req: IncomingMessage): { email: string; name: string } | null {
	const raw = /pi_user=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
	if (!raw) return null;
	const [value, sig] = raw.split(".");
	if (!value || !sig || sign(value) !== sig) return null;
	try {
		const parsed = JSON.parse(Buffer.from(value, "base64url").toString());
		return typeof parsed.email === "string" ? parsed : null;
	} catch {
		return null;
	}
}

/** 当前用户：优先 cookie，开发模式回落到 dev 账号（供所有需登录路由统一取用户） */
export function currentUser(req: IncomingMessage) {
	return readUser(req) ?? (DEV_LOGIN ? devUser : null);
}

// ---- OAuth state 防 CSRF ----
export const oauthStates = new Map<string, number>();

// token 交换需访问 Google（国内网络需走代理；Node fetch 默认不读代理环境变量，须显式指定）
const OAUTH_PROXY = process.env.OAUTH_PROXY ?? process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? "";
export const proxyAgent = OAUTH_PROXY ? new ProxyAgent(OAUTH_PROXY) : undefined;

// ---- 本地账号密码（demo 级：JSON 文件存储 + scrypt 哈希）----
export interface LocalAccount {
	salt: string;
	hash: string;
	name: string;
}
const USERS_FILE = join(__dirname, "../../.pi-users.json");
export const accounts = new Map<string, LocalAccount>(
	Object.entries(JSON.parse(await readFile(USERS_FILE, "utf8").catch(() => "{}")) as Record<string, LocalAccount>),
);
export async function saveAccounts() {
	const obj: Record<string, LocalAccount> = {};
	for (const [k, v] of accounts) obj[k] = v;
	await writeFile(USERS_FILE, JSON.stringify(obj, null, "\t"));
}
export function verifyPassword(account: LocalAccount, password: string): boolean {
	const hash = scryptSync(password, account.salt, 64);
	const stored = Buffer.from(account.hash, "hex");
	return hash.length === stored.length && timingSafeEqual(hash, stored);
}
