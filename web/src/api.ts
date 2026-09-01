// 后端 API 封装：聊天走 /api（代理到 04 服务）

export interface User {
	email: string;
	name: string;
	dev?: boolean;
	/** admin 才显示后台管理入口（技能/设置），由后端按 ADMIN_USERS 名单下发 */
	role?: "admin" | "user";
}

export interface ChatMessage {
	role: "user" | "assistant";
	text: string;
	/** 该条消息关联的工具调用名（历史里的工具调用轮没有正文，只有工具名） */
	tools?: string[];
	/** 该条消息产出的可下载文件（SSE file 事件实时收集；历史消息暂不回填） */
	files?: Array<{ name: string; url: string }>;
	/** 客户端打戳（发送/封口时刻，毫秒）；历史消息不带 */
	ts?: number;
	/** 用户点了停止：气泡带"已中断"标记（服务端 abort 后 agent_end 照常触发，turn_end 落袋时携带） */
	interrupted?: boolean;
}

export interface SessionItem {
	path: string;
	name: string;
	modified: string;
	messageCount: number;
	/** 置顶标记（meta 存储，列表置顶组在前） */
	pinned?: boolean;
}

/** 模型与思考档位（会话级：档位由 SDK 写入会话转录持久） */
export interface ModelState {
	model: { id: string; name: string };
	supportsThinking: boolean;
	thinkingLevel: string;
	levels: string[];
	models: Array<{ id: string; name: string }>;
}

/** 上下文占用（SDK getContextUsage）：圆环与弹层面板的数据源 */
export interface ContextUsageInfo {
	used: number;
	total: number;
	percent: number;
}

/** 计划面板条目（dsh TodoItem 同构：todo_write 工具的 replace-all 快照） */
export interface TodoItem {
	content: string;
	status: "pending" | "in_progress" | "completed";
}

export interface SkillItem {
	name: string;
	description: string;
	filePath: string;
	scope: "project" | "global";
	enabled: boolean;
}

export interface SkillLocations {
	project: string[];
	global: string[];
}

export interface UploadedFile {
	/** 展示用原始文件名 */
	name: string;
	/** agent 可读文本副本的项目相对路径；图片类为空 */
	readable: string;
	note?: string;
}

export interface QueuedChat {
	id: string;
	text: string;
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init);
	const data = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok) throw new Error(data.error ?? `请求失败 (${res.status})`);
	return data;
}

const post = (body?: unknown): RequestInit => ({
	method: "POST",
	headers: { "content-type": "application/json" },
	body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
	me: () => json<{ user: User | null }>("/api/auth/me"),
	logout: () => fetch("/api/auth/logout", { method: "POST" }),

	sessions: () => json<{ current: string | null; running: string[]; sessions: SessionItem[] }>("/api/sessions"),
	newSession: () => json<{ ok: boolean; sessionFile?: string }>("/api/sessions/new", post()),
	openSession: (path: string) =>
		json<{ ok: boolean; messages: ChatMessage[]; running?: boolean; usage?: ContextUsageInfo; todos?: TodoItem[] | null }>("/api/sessions/open", post({ path })),
	renameSession: (path: string, name: string) => json<{ ok: boolean; name: string }>("/api/sessions/rename", post({ path, name })),
	pinSession: (path: string, pinned: boolean) => json<{ ok: boolean }>("/api/sessions/pin", post({ path, pinned })),
	deleteSession: (path: string) => json<{ ok: boolean }>("/api/sessions/delete", post({ path })),
	messages: () => json<{ messages: ChatMessage[]; usage?: ContextUsageInfo; todos?: TodoItem[] | null }>("/api/messages"),
	model: () => json<ModelState>("/api/model"),
	setModel: (patch: { model?: string; thinkingLevel?: string }) => json<ModelState>("/api/model", post(patch)),
	chat: (message: string) => json<{ ok: boolean; queued?: boolean; id?: string }>("/api/chat", post({ message })),
	stop: () => json<{ ok: boolean }>("/api/stop", post({})),

	// 排队消息操作：立即执行（steer 插入或新轮）/ 全部插话 / 修改文本 / 取消排队
	queuePromote: (id: string) => json<{ ok: boolean }>("/api/queue/promote", post({ id })),
	queuePromoteAll: () => json<{ ok: boolean; count: number }>("/api/queue/promote-all", post({})),
	queueUpdate: (id: string, text: string) => json<{ ok: boolean }>("/api/queue/update", post({ id, text })),
	queueRemove: (id: string) => json<{ ok: boolean }>("/api/queue/remove", post({ id })),

	upload: async (form: FormData) => {
		const res = await fetch("/api/uploads", { method: "POST", body: form });
		const data = (await res.json().catch(() => ({}))) as { files?: UploadedFile[]; errors?: string[]; error?: string };
		if (!res.ok) throw new Error(data.error ?? `上传失败 (${res.status})`);
		return { files: data.files ?? [], errors: data.errors ?? [] };
	},

	skills: () => json<{ skills: SkillItem[]; locations: SkillLocations }>("/api/skills"),
	toggleSkill: (name: string, enabled: boolean) =>
		json<{ ok: boolean }>("/api/skills/toggle", post({ name, enabled })),

	register: (username: string, password: string) =>
		json<{ ok: boolean }>("/api/auth/register", post({ username, password })),
	login: (username: string, password: string) =>
		json<{ ok: boolean }>("/api/auth/login", post({ username, password })),

	prompt: () => json<{ custom: string; isDefault: boolean }>("/api/settings/prompt"),
	savePrompt: (custom: string) =>
		json<{ ok: boolean }>("/api/settings/prompt", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ custom }),
		}),
	skillContent: (name: string) => json<{ name: string; content: string }>(`/api/skills/${name}/content`),
	saveSkillContent: (name: string, content: string) =>
		json<{ ok: boolean }>(`/api/skills/${name}/content`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ content }),
		}),
	createSkill: (name: string, description: string, content: string) =>
		json<{ ok: boolean }>("/api/skills/create", post({ name, description, content })),
};
