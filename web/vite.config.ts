import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// 代理规则：
//   /api → 聊天后端（04-web-server，默认 3000）
// 多页入口：
//   index.html  → 用户端（聊天）
//   admin.html  → 配置客户端（技能/系统设置，仅 ADMIN_USERS 名单内的管理员可用）
const page = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
	plugins: [react()],
	build: {
		rollupOptions: {
			input: {
				index: page("./index.html"),
				admin: page("./admin.html"),
			},
		},
	},
	server: {
		port: 5173,
		proxy: {
			"/api": {
				target: process.env.CHAT_BACKEND ?? "http://localhost:3000",
				changeOrigin: true,
			},
		},
	},
});
