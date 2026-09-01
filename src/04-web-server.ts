/**
 * Web 界面服务器（路由分发壳）：SSE 流式聊天 + 持久化历史会话 + Google OAuth 登录
 *
 * 路由：
 *   GET  /                       302 到前端（FRONTEND_URL，默认 Vite dev 5173）
 *   GET  /api/auth/google        跳转 Google 授权页
 *   GET  /api/auth/callback      OAuth 回调（换 token、种登录 cookie）
 *   GET  /api/auth/me            当前登录用户
 *   POST /api/auth/register      本地账号注册
 *   POST /api/auth/login         本地账号登录
 *   POST /api/auth/logout        退出登录
 *   GET  /api/sessions           历史会话列表
 *   POST /api/sessions/new       新建会话
 *   POST /api/sessions/open      打开指定会话（恢复上下文）
 *   GET  /api/model              模型与思考档位（会话级）
 *   GET  /api/messages           当前会话的消息历史
 *   GET  /api/events             SSE 事件流
 *   POST /api/chat               发送消息
 *   POST /api/queue/*            排队消息操作（立即/插话/编辑/取消）
 *   POST /api/uploads            附件上传
 *   GET  /api/files/:name        下载报表产物
 *   /api/skills*、/api/settings*  后台管理接口（仅管理员）
 *
 * 权限：聊天/会话类接口需登录；后台管理接口仅 ADMIN_USERS 名单内的账号（.env 配置）可用，普通用户返回 403
 *
 * 业务逻辑在 src/server/：sessions（会话/队列/SSE）、skills（技能/提示词）、auth（认证/账号）、helpers（通用件）
 * 运行：npm run web（后端 API :3000）；前端在 web/ 目录：npm run dev（:5173，/api 代理到本服务）
 */
import { createServer, type ServerResponse, type IncomingMessage } from "node:http";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { join, basename } from "node:path";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { fetch as undiciFetch } from "undici";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { OUTPUT_DIR, FILE_EXT_PATTERN, FILE_MIME } from "./report-tools";
import { saveAttachment } from "./attachments";
import { readBody } from "./server/helpers";
import {
	GOOGLE_CLIENT_ID,
	GOOGLE_CLIENT_SECRET,
	currentUser,
	isAdmin,
	makeUserCookie,
	verifyPassword,
	accounts,
	saveAccounts,
	oauthStates,
	proxyAgent,
} from "./server/auth";
import {
	disabledSkills,
	saveSkillState,
	BLOCKED_SKILLS,
	allSkills,
	refreshSkills,
	applyFirstRunDefaults,
	getCustomPromptState,
	updateCustomPrompt,
} from "./server/skills";
import {
	type UserSession,
	modelRuntime,
	sessionsByKey,
	activeKeyByUser,
	sessionKeyOf,
	userSessionDir,
	resolveUserSessionPath,
	disposeEntry,
	readSessionMeta,
	writeSessionMeta,
	createSessionEntry,
	getOrCreateEntry,
	rebuildEntry,
	setActiveEntry,
	ensureUserSession,
	chatQueueBySid,
	broadcastTo,
	broadcastPromptError,
	clientsByUser,
	messageHistory,
	usageOf,
	todoOfSession,
	rebuildAllSessions,
} from "./server/sessions";
import busboy from "busboy";

const PORT = Number(process.env.PORT ?? 3000);
// OAuth 成功后的跳转目标：默认指向 Vite 前端（5173）；若改为后端静态服务 web/dist，改成 "/" 即可
const FRONTEND_URL = process.env.FRONTEND_URL ?? "http://localhost:5173";

await refreshSkills();
await applyFirstRunDefaults();

// ---- HTTP ----
const server = createServer(async (req, res) => {
	const url = req.url ?? "/";
	const json = (code: number, data: unknown, headers: Record<string, string> = {}) => {
		res.writeHead(code, { "content-type": "application/json; charset=utf-8", ...headers });
		res.end(JSON.stringify(data));
	};
	try {
		await handle(req, res, url, json);
	} catch (err) {
		// 兜底：任何路由漏网的异常只作废当前请求，不炸多用户共享的进程
		console.error("请求处理异常:", err);
		if (!res.headersSent) json(500, { error: `服务器内部错误: ${err instanceof Error ? err.message : String(err)}` });
		else res.end();
	}
});

async function handle(
	req: IncomingMessage,
	res: ServerResponse,
	url: string,
	json: (code: number, data: unknown, headers?: Record<string, string>) => void,
) {

	if (req.method === "GET" && (url === "/" || url === "/index.html")) {
		// 前端已迁至 web/（Vite 客户端），这里只做入口跳转；旧单文件聊天页（public/index.html）已下线
		res.writeHead(302, { location: FRONTEND_URL });
		res.end();
		return;
	}

	// ---- 认证路由（无需登录）----
	if (req.method === "GET" && url === "/api/auth/google") {
		if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
			// 未配置时返回友好提示页（浏览器直接导航过来，JSON 看不了）
			res.writeHead(503, { "content-type": "text/html; charset=utf-8" });
			return res.end(`<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;background:#0f1117;color:#e6e9f0;display:flex;min-height:100vh;align-items:center;justify-content:center">
<div style="max-width:520px;text-align:center">
<h2>Google 登录尚未配置</h2>
<p style="color:#8b93a7;line-height:1.8">请在项目 <code>.env</code> 中填写 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET（申请方法见 .env 内注释），然后重启服务。<br>或者用开发模式启动跳过登录：<code>DEV_LOGIN=1 npm run web</code></p>
<a href="/" style="color:#6c8cff">← 返回</a></div></body>`);
		}
		const state = randomBytes(16).toString("hex");
		oauthStates.set(state, Date.now() + 10 * 60_000);
		const redirect = new URL("https://accounts.google.com/o/oauth2/v2/auth");
		redirect.searchParams.set("client_id", GOOGLE_CLIENT_ID);
		redirect.searchParams.set("redirect_uri", `http://localhost:${listenPort}/api/auth/callback`);
		redirect.searchParams.set("response_type", "code");
		redirect.searchParams.set("scope", "openid email profile");
		redirect.searchParams.set("state", state);
		res.writeHead(302, { location: redirect.toString() });
		res.end();
		return;
	}

	if (req.method === "GET" && url.startsWith("/api/auth/callback")) {
		const params = new URL(url, "http://x").searchParams;
		const code = params.get("code");
		const state = params.get("state");
		if (!code || !state || !oauthStates.get(state)) {
			res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
			return res.end("无效的登录回调（state 校验失败），请重新登录");
		}
		oauthStates.delete(state);
		try {
			const tokenRes = await undiciFetch("https://oauth2.googleapis.com/token", {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					code,
					client_id: GOOGLE_CLIENT_ID,
					client_secret: GOOGLE_CLIENT_SECRET,
					redirect_uri: `http://localhost:${listenPort}/api/auth/callback`,
					grant_type: "authorization_code",
				}),
				// 国内网络直连 Google 超时，经本地代理换 token（须用 undici 的 fetch+ProxyAgent）
				dispatcher: proxyAgent,
			});
			if (!tokenRes.ok) throw new Error(`token 交换失败: ${tokenRes.status}`);
			const { id_token } = (await tokenRes.json()) as { id_token: string };
			// id_token 来自我们与 Google 之间的 HTTPS 直连，解 payload 取身份即可
			const payload = JSON.parse(Buffer.from(id_token.split(".")[1], "base64url").toString());
			if (!payload.email) throw new Error("id_token 中无 email");
			res.writeHead(302, { location: FRONTEND_URL, "set-cookie": makeUserCookie({ email: payload.email, name: payload.name ?? payload.email }) });
			res.end();
		} catch (err) {
			res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
			res.end(`登录失败: ${err instanceof Error ? err.message : String(err)}`);
		}
		return;
	}

	if (req.method === "GET" && url === "/api/auth/me") {
		const user = currentUser(req);
		// role 由服务端现算（不写入 cookie），前端据此决定是否显示后台管理入口
		return user ? json(200, { user: { ...user, role: isAdmin(user) ? "admin" : "user" } }) : json(401, { user: null });
	}

	// ---- 本地账号注册/登录 ----
	if (req.method === "POST" && (url === "/api/auth/register" || url === "/api/auth/login")) {
		let username = "";
		let password = "";
		try {
			({ username: username, password } = JSON.parse(await readBody(req)));
		} catch {}
		username = String(username ?? "").trim();
		password = String(password ?? "");
		if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) return json(400, { error: "用户名需 2-32 位字母/数字/下划线/横线" });
		if (password.length < 4) return json(400, { error: "密码至少 4 位" });

		if (url === "/api/auth/register") {
			if (accounts.has(username)) return json(409, { error: "用户名已存在" });
			const salt = randomBytes(16).toString("hex");
			accounts.set(username, { salt, hash: scryptSync(password, salt, 64).toString("hex"), name: username });
			await saveAccounts();
			res.writeHead(200, { "content-type": "application/json; charset=utf-8", "set-cookie": makeUserCookie({ email: `${username}@local`, name: username }) });
			return res.end(JSON.stringify({ ok: true, user: { email: `${username}@local`, name: username } }));
		}
		// 登录
		const account = accounts.get(username);
		if (!account || !verifyPassword(account, password)) return json(401, { error: "用户名或密码错误" });
		res.writeHead(200, { "content-type": "application/json; charset=utf-8", "set-cookie": makeUserCookie({ email: `${username}@local`, name: account.name }) });
		return res.end(JSON.stringify({ ok: true, user: { email: `${username}@local`, name: account.name } }));
	}

	if (req.method === "POST" && url === "/api/auth/logout") {
		res.writeHead(200, { "set-cookie": "pi_user=; Path=/; HttpOnly; Max-Age=0" });
		return res.end("{}");
	}

	// ---- 以下接口需要登录 ----
	const user = currentUser(req);
	const needsAuth =
		url.startsWith("/api/chat") ||
		url === "/api/stop" ||
		url.startsWith("/api/sessions") ||
		url.startsWith("/api/messages") ||
		url.startsWith("/api/model") ||
		url.startsWith("/api/uploads") ||
		url.startsWith("/api/queue") ||
		url === "/api/events" ||
		url.startsWith("/api/files"); // 产物含用户业务数据（报表/报告），登录后方可下载
	if (needsAuth && !user) return json(401, { error: "未登录" });

	// ---- 后台管理接口（技能/设置）仅限管理员：前端隐藏入口，这里做真正的权限拦截 ----
	const needsAdmin = url.startsWith("/api/skills") || url.startsWith("/api/settings");
	if (needsAdmin) {
		if (!user) return json(401, { error: "未登录" });
		if (!isAdmin(user)) return json(403, { error: "需要管理员权限" });
	}

	// ---- skill 管理：列出/开关（开关后重建当前会话，保留对话上下文）----
	if (req.method === "GET" && url === "/api/skills") {
		await refreshSkills(); // 每次查询都重新扫描，新放的 SKILL.md 无需重启即可出现
		return json(200, {
			skills: allSkills.map((s) => ({ ...s, enabled: !BLOCKED_SKILLS.has(s.name) && !disabledSkills.has(s.name) })),
			locations: {
				project: [".pi/skills/", ".agents/skills/"],
				global: ["~/.pi/agent/skills/", "~/.agents/skills/"],
			},
		});
	}

	// ---- 后台管理：系统提示词编辑 ----
	if (req.method === "GET" && url === "/api/settings/prompt") {
		return json(200, getCustomPromptState());
	}

	if (req.method === "PUT" && url === "/api/settings/prompt") {
		let custom = "";
		try {
			custom = String(JSON.parse(await readBody(req)).custom ?? "");
		} catch {}
		if (custom.length > 20_000) return json(400, { error: "系统提示词过长（上限 20000 字符）" });
		await updateCustomPrompt(custom);
		await rebuildAllSessions();
		return json(200, { ok: true });
	}

	// ---- 后台管理：技能内容读取/保存/新建 ----
	const skillContentMatch = url.match(/^\/api\/skills\/([\w.-]+)\/content$/);
	if (skillContentMatch) {
		const meta = allSkills.find((s) => s.name === skillContentMatch[1]);
		if (req.method === "GET") {
			if (!meta) return json(404, { error: "技能不存在（刷新列表后重试）" });
			return json(200, { name: meta.name, content: await readFile(meta.filePath, "utf8") });
		}
		if (req.method === "PUT") {
			if (!meta) return json(404, { error: "技能不存在" });
			let content = "";
			try {
				content = String(JSON.parse(await readBody(req)).content ?? "");
			} catch {}
			if (!content.includes("name:") || !content.includes("description:")) {
				return json(400, { error: "SKILL.md 必须保留 frontmatter 的 name 和 description 字段" });
			}
			await writeFile(meta.filePath, content, "utf8");
			await refreshSkills();
			await rebuildAllSessions();
			return json(200, { ok: true });
		}
	}

	if (req.method === "POST" && url === "/api/skills/create") {
		let name = "";
		let description = "";
		let content = "";
		try {
			({ name, description, content } = JSON.parse(await readBody(req)));
		} catch {}
		if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(name)) {
			return json(400, { error: "技能名需为 2-31 位小写字母/数字/连字符（如 order-review）" });
		}
		if (!description?.trim()) return json(400, { error: "描述不能为空（决定 agent 何时使用该技能）" });
		const skillDir = join(process.cwd(), ".pi/skills", name);
		const skillFile = join(skillDir, "SKILL.md");
		try {
			await readFile(skillFile, "utf8");
			return json(409, { error: `技能 ${name} 已存在` });
		} catch {
			// 不存在才继续创建
		}
		await mkdir(skillDir, { recursive: true });
		const frontmatter = `---\nname: ${name}\ndescription: ${description.replace(/\n/g, " ")}\n---\n`;
		await writeFile(skillFile, frontmatter + (content ?? ""), "utf8");
		await refreshSkills();
		return json(200, { ok: true, name });
	}

	if (req.method === "POST" && url === "/api/skills/toggle") {
		const entry = await ensureUserSession(user!.email);
		if (entry.session.isStreaming) return json(409, { error: "当前会话正在回复中，稍后再切换技能" });
		let name = "";
		let enabled = true;
		try {
			({ name, enabled } = JSON.parse(await readBody(req)));
		} catch {}
		if (!name || !allSkills.some((s) => s.name === name)) return json(400, { error: "技能不存在" });
		if (BLOCKED_SKILLS.has(name)) return json(403, { error: `技能 ${name} 因许可证限制禁止在产品中使用` });

		if (enabled) disabledSkills.delete(name);
		else disabledSkills.add(name);
		await saveSkillState();
		await refreshSkills();
		// 以当前会话文件重建活跃会话（保留对话历史与浏览器登录态），新 loader 的 skillsOverride 生效；
		// 后台运行中的会话维持旧技能配置，待下次重建时生效
		const file = entry.sessionFile;
		await rebuildEntry(user!.email, file ? SessionManager.open(file, userSessionDir(user!.email), process.cwd()) : SessionManager.create(process.cwd(), userSessionDir(user!.email)));
		return json(200, { ok: true, name, enabled });
	}

	if (req.method === "GET" && url === "/api/sessions") {
		const list = await SessionManager.list(process.cwd(), userSessionDir(user!.email));
		// running：该用户所有正在生成（含后台）的会话文件路径，前端侧栏画运行标记
		const running = [...sessionsByKey.values()]
			.filter((e) => e.email === user!.email && e.session.isStreaming)
			.map((e) => e.sessionFile);
		// 置顶合并（meta 按文件名存）：置顶组按置顶时间倒序在前，其余按修改时间倒序
		const meta = await readSessionMeta(user!.email);
		const pinnedAtOf = (p: string) => meta[basename(p)]?.pinnedAt ?? 0;
		return json(200, {
			current: (activeKeyByUser.get(user!.email) ? sessionsByKey.get(activeKeyByUser.get(user!.email)!) : undefined)?.sessionFile ?? null,
			running,
			sessions: list
				.sort((a, b) => {
					const pa = pinnedAtOf(a.path) > 0;
					const pb = pinnedAtOf(b.path) > 0;
					if (pa !== pb) return pa ? -1 : 1;
					if (pa && pb) return pinnedAtOf(b.path) - pinnedAtOf(a.path);
					return b.modified.getTime() - a.modified.getTime();
				})
				.map((s) => ({
					path: s.path,
					name: s.name ?? s.firstMessage.slice(0, 40),
					modified: s.modified.toISOString(),
					messageCount: s.messageCount,
					pinned: pinnedAtOf(s.path) > 0,
				})),
		});
	}

	if (req.method === "POST" && url === "/api/sessions/new") {
		// 旧会话若在生成中则转入后台继续跑（不打断），活跃指针切到新会话
		const fresh = await createSessionEntry(user!.email, SessionManager.create(process.cwd(), userSessionDir(user!.email)));
		setActiveEntry(user!.email, fresh);
		return json(200, { ok: true, sessionFile: fresh.sessionFile, running: false });
	}

	if (req.method === "POST" && url === "/api/sessions/open") {
		let path = "";
		try {
			path = String(JSON.parse(await readBody(req)).path ?? "");
		} catch {}
		// 路径必须落在当前用户自己的会话目录内（防越权打开他人会话）
		const resolved = resolveUserSessionPath(user!.email, path);
		if (!resolved) return json(400, { error: "会话路径非法" });
		try {
			// 旧会话若在生成中则转入后台继续跑；目标会话若后台仍在生成，running 告知前端显示"生成中"
			const entry = await getOrCreateEntry(user!.email, SessionManager.open(resolved.file, resolved.dir, process.cwd()));
			setActiveEntry(user!.email, entry);
			return json(200, {
				ok: true,
				messages: messageHistory(entry.session),
				running: entry.session.isStreaming,
				usage: usageOf(entry.session),
				todos: todoOfSession(entry.session),
			});
		} catch (err) {
			return json(400, { error: `打开会话失败: ${err instanceof Error ? err.message : String(err)}` });
		}
	}

	// ---- 会话操作（「···」菜单）：重命名 / 置顶 / 删除；路径校验同 open ----
	if (req.method === "POST" && (url === "/api/sessions/rename" || url === "/api/sessions/pin" || url === "/api/sessions/delete")) {
		let path = "";
		let name = "";
		let pinned = false;
		try {
			({ path, name, pinned } = JSON.parse(await readBody(req)));
		} catch {}
		const resolved = resolveUserSessionPath(user!.email, String(path ?? ""));
		if (!resolved) return json(400, { error: "会话路径非法" });
		// 活跃实例与文件两套状态：内存中存在则经同一 manager 写（免并发追加），否则直接操作文件
		const key = sessionKeyOf(user!.email, resolved.file);
		const entry = sessionsByKey.get(key);

		try {
			if (url === "/api/sessions/rename") {
				// SDK 自动清洗换行；空名=清除自定义名（列表回落首条消息，SDK 原生语义）
				const clean = String(name ?? "").trim().slice(0, 100);
				if (entry) entry.session.sessionManager.appendSessionInfo(clean);
				else SessionManager.open(resolved.file, resolved.dir, process.cwd()).appendSessionInfo(clean);
				broadcastTo(user!.email, { type: "sessions-changed", sid: resolved.file });
				return json(200, { ok: true, name: clean });
			}

			if (url === "/api/sessions/pin") {
				const meta = await readSessionMeta(user!.email);
				const fileKey = basename(resolved.file);
				if (pinned) meta[fileKey] = { pinned: true, pinnedAt: Date.now() };
				else delete meta[fileKey];
				await writeSessionMeta(user!.email, meta);
				return json(200, { ok: true, pinned });
			}

			// delete：正在生成（含后台）的会话拒绝删除；先回收实例（释放浏览器 Context）再删文件与 meta
			if (entry?.session.isStreaming) return json(409, { error: "会话正在生成中，等完成后再删" });
			if (entry) disposeEntry(entry, true);
			activeKeyByUser.delete(user!.email); // 活跃指针失效，下次访问惰性新建
			await rm(resolved.file, { force: true });
			const meta = await readSessionMeta(user!.email);
			delete meta[basename(resolved.file)];
			await writeSessionMeta(user!.email, meta);
			broadcastTo(user!.email, { type: "sessions-changed", sid: resolved.file });
			return json(200, { ok: true });
		} catch (err) {
			// 文件不存在/损坏（SessionManager.open 校验 header）等：报错给前端而非炸进程
			return json(400, { error: `操作失败: ${err instanceof Error ? err.message : String(err)}` });
		}
	}

	// ---- 模型与思考档位（会话级：档位由 SDK 写入会话转录持久；前端 chip 复刻 dsh ModelSelect）----
	const modelStateOf = (entry: UserSession) => {
		const cur = entry.session.model;
		if (!cur) throw new Error("会话没有可用模型"); // 创建会话时必选模型，运行时不可达
		const models = modelRuntime.getModels(cur.provider);
		return {
			model: { id: cur.id, name: models.find((m) => m.id === cur.id)?.name ?? cur.name ?? cur.id },
			supportsThinking: entry.session.supportsThinking(),
			thinkingLevel: entry.session.thinkingLevel,
			levels: entry.session.getAvailableThinkingLevels(),
			models: models.map((m) => ({ id: m.id, name: m.name })),
		};
	};

	if (req.method === "GET" && url === "/api/model") {
		const entry = await ensureUserSession(user!.email);
		return json(200, modelStateOf(entry));
	}

	if (req.method === "POST" && url === "/api/model") {
		let parsed: { model?: string; thinkingLevel?: string } = {};
		try {
			parsed = JSON.parse(await readBody(req));
		} catch {}
		const entry = await ensureUserSession(user!.email);
		if (parsed.model !== undefined) {
			// 会话创建时必选模型，运行时 model 不会为空
			const target = modelRuntime.getModels(entry.session.model!.provider).find((m) => m.id === parsed.model);
			if (!target) return json(400, { error: "未知模型" });
			try {
				await entry.session.setModel(target);
			} catch (err) {
				return json(400, { error: `切换模型失败: ${err instanceof Error ? err.message : String(err)}` });
			}
		}
		if (parsed.thinkingLevel !== undefined) {
			// setModel 后档位可能被 SDK 钳制，先按当前会话实际可用档位校验
			if (!entry.session.getAvailableThinkingLevels().includes(parsed.thinkingLevel as never)) {
				return json(400, { error: "该模型不支持此思考档位" });
			}
			entry.session.setThinkingLevel(parsed.thinkingLevel as never);
		}
		return json(200, modelStateOf(entry));
	}

	if (req.method === "GET" && url === "/api/messages") {
		const entry = await ensureUserSession(user!.email);
		return json(200, { messages: messageHistory(entry.session), usage: usageOf(entry.session), todos: todoOfSession(entry.session) });
	}

	if (req.method === "GET" && url === "/api/events") {
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		res.write(": connected\n\n");
		// 连接按用户注册，事件只推给本人（broadcastTo）
		const set = clientsByUser.get(user!.email) ?? new Set<ServerResponse>();
		set.add(res);
		clientsByUser.set(user!.email, set);
		req.on("close", () => set.delete(res));
		return;
	}

	// ---- 附件上传：multipart → 保存原件 + 提取可读副本（按用户目录隔离，UUID 重命名）----
	if (req.method === "POST" && url === "/api/uploads") {
		const bb = busboy({ headers: req.headers, limits: { fileSize: 20 * 1024 * 1024, files: 5 } });
		const results: Awaited<ReturnType<typeof saveAttachment>>[] = [];
		const errors: string[] = [];
		const jobs: Promise<void>[] = [];
		bb.on("file", (_field, stream, info) => {
			jobs.push(
				new Promise<void>((resolve) => {
					const chunks: Buffer[] = [];
					let overflow = false;
					stream.on("data", (c: Buffer) => chunks.push(c));
					stream.on("limit", () => {
						overflow = true;
						stream.removeAllListeners("data");
					});
					stream.on("close", async () => {
						try {
							if (overflow) errors.push(`${info.filename} 超过 20MB 上限`);
							else results.push(await saveAttachment(user!.email, info.filename, Buffer.concat(chunks)));
						} catch (e) {
							errors.push(`${info.filename}: ${e instanceof Error ? e.message : String(e)}`);
						}
						resolve();
					});
				}),
			);
		});
		bb.on("error", () => {});
		bb.on("finish", async () => {
			await Promise.all(jobs);
			if (results.length === 0 && errors.length > 0) return json(400, { error: errors.join("; ") });
			json(200, { files: results, ...(errors.length ? { errors } : {}) });
		});
		req.pipe(bb);
		return;
	}

	if (req.method === "POST" && url === "/api/chat") {
		const entry = await ensureUserSession(user!.email);
		const session = entry.session;
		const key = sessionKeyOf(entry.email, entry.sessionFile);
		let message = "";
		try {
			message = String(JSON.parse(await readBody(req)).message ?? "");
		} catch {}
		if (!message.trim()) return json(400, { error: "消息不能为空" });

		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		if (session.isStreaming) {
			// 回复进行中：默认进入自管等待队列（前端可对排队消息执行 立即/编辑/取消）
			const q = chatQueueBySid.get(key) ?? [];
			const item = { id: randomUUID(), text: message.trim() };
			q.push(item);
			chatQueueBySid.set(key, q);
			broadcastTo(user!.email, { type: "queue_update", sid: entry.sessionFile, queue: q });
			res.end(JSON.stringify({ ok: true, queued: true, id: item.id }));
			return;
		}
		res.end(JSON.stringify({ ok: true }));
		broadcastTo(user!.email, { type: "agent_start", sid: entry.sessionFile });
		try {
			await session.prompt(message);
		} catch (err) {
			broadcastPromptError(user!.email, entry.sessionFile, err);
		}
		return;
	}

	// ---- 停止生成：作用于当前活跃会话（清空其等待队列并中止回复；abort 后 agent_end 照常触发）----
	// 后台会话如需停止：切回该会话再点停止
	if (req.method === "POST" && url === "/api/stop") {
		const entry = await ensureUserSession(user!.email);
		const key = sessionKeyOf(entry.email, entry.sessionFile);
		chatQueueBySid.set(key, []);
		broadcastTo(user!.email, { type: "queue_update", sid: entry.sessionFile, queue: [] });
		if (entry.session.isStreaming) await entry.session.abort();
		return json(200, { ok: true });
	}

	// ---- 排队消息操作：立即执行（promote）/ 全部插话（promote-all）/ 编辑（update）/ 取消（remove）----
	const queueMatch = url.match(/^\/api\/queue\/(promote|promote-all|update|remove)$/);
	if (req.method === "POST" && queueMatch) {
		const action = queueMatch[1];
		let id = "";
		let text = "";
		try {
			({ id, text } = JSON.parse(await readBody(req)));
		} catch {}
		const entry = await ensureUserSession(user!.email);
		const key = sessionKeyOf(entry.email, entry.sessionFile);
		const session = entry.session;
		const sid = entry.sessionFile;
		const q = chatQueueBySid.get(key) ?? [];

		// 全部插话：把整个队列合并为一条消息立即投递（Ctrl+Enter）
		if (action === "promote-all") {
			if (q.length === 0) return json(200, { ok: true, count: 0 });
			chatQueueBySid.set(key, []);
			broadcastTo(user!.email, { type: "queue_update", sid, queue: [] });
			const combined =
				q.length === 1
					? q[0].text
					: `【插话】用户补充了 ${q.length} 条消息：\n${q.map((x, i) => `${i + 1}. ${x.text}`).join("\n")}`;
			if (session.isStreaming) {
				await session.prompt(combined, { streamingBehavior: "steer" });
			} else {
				broadcastTo(user!.email, { type: "agent_start", sid });
				try {
					await session.prompt(combined);
				} catch (err) {
					broadcastPromptError(user!.email, sid, err);
				}
			}
			return json(200, { ok: true, count: q.length });
		}

		const idx = q.findIndex((x) => x.id === id);
		if (idx === -1) return json(404, { error: "排队消息不存在（可能已执行）" });

		if (action === "update") {
			if (!String(text).trim()) return json(400, { error: "内容不能为空" });
			q[idx].text = String(text).trim();
		} else {
			const [item] = q.splice(idx, 1);
			broadcastTo(user!.email, { type: "queue_update", sid, queue: q });
			if (action === "promote") {
				// 立即执行：流式中以 steer 插入（当前步骤完成后生效）；空闲则作为新一轮
				if (session.isStreaming) {
					await session.prompt(item.text, { streamingBehavior: "steer" });
				} else {
					broadcastTo(user!.email, { type: "agent_start", sid });
					try {
						await session.prompt(item.text);
					} catch (err) {
						broadcastPromptError(user!.email, sid, err);
					}
				}
				return json(200, { ok: true });
			}
		}
		broadcastTo(user!.email, { type: "queue_update", sid, queue: q });
		return json(200, { ok: true });
	}

	const fileMatch = url.match(new RegExp(`^/api/files/([\\w.-]+\\.(${FILE_EXT_PATTERN}))$`));
	if (req.method === "GET" && fileMatch) {
		try {
			const buf = await readFile(join(OUTPUT_DIR, fileMatch[1]));
			const ext = fileMatch[1].split(".").pop() ?? "";
			res.writeHead(200, {
				"content-type": FILE_MIME[ext] ?? "application/octet-stream",
				"content-disposition": `attachment; filename="${fileMatch[1]}"`,
			});
			res.end(buf);
		} catch {
			res.writeHead(404).end("Not Found");
		}
		return;
	}

	res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
	res.end("Not Found");
}

// 端口占用处理：配置了 Google 登录时端口必须固定（redirect_uri 已注册），漂移必然导致
// redirect_uri_mismatch；未配置 Google 时保持自动漂移（3001-3005）提升可用性
let listenPort = PORT;
let listenAttempts = 5;
server.on("error", (err: NodeJS.ErrnoException) => {
	if (err.code === "EADDRINUSE") {
		if (GOOGLE_CLIENT_ID) {
			console.error(
				`端口 ${listenPort} 被占用。已配置 Google 登录时端口必须固定为 ${PORT}（回调地址已注册），` +
					"请在任务管理器结束残留的 node.exe 后重启。",
			);
			process.exit(1);
		}
		if (listenAttempts > 0) {
			console.warn(`端口 ${listenPort} 已被占用，改用 ${listenPort + 1}…`);
			listenPort++;
			listenAttempts--;
			server.close();
			startListen();
			return;
		}
	}
	throw err;
});
function startListen() {
	server.listen(listenPort, () => {
		console.log(`Pi SDK Web 界面已启动: http://localhost:${listenPort}`);
		if (!GOOGLE_CLIENT_ID) console.log("提示: Google 登录未配置，参见 .env 中注释");
	});
}
startListen();
