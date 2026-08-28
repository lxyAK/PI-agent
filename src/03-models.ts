/**
 * 列出所有提供商的认证状态和当前可用的模型
 *
 * 无需 API key 即可运行，用于验证安装：
 *   npm run models
 */
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

const modelRuntime = await ModelRuntime.create();

console.log("== 提供商认证状态 ==");
for (const provider of modelRuntime.getProviders()) {
	const status = await modelRuntime.checkAuth(provider.id);
	const ok = status ? "已认证" : "未认证";
	// provider.auth 形如 { apiKey: { name: "..." } }，列出支持的认证方式
	const authTypes = Object.keys(provider.auth ?? {}).join("/") || "-";
	console.log(`${provider.name.padEnd(24)} ${authTypes.padEnd(12)} ${ok}`);
}

console.log("\n== 可用模型（已配置认证）==");
const available = await modelRuntime.getAvailable();
if (available.length === 0) {
	console.log("（空）请先配置 API key，参见 README.md");
} else {
	for (const model of available) {
		console.log(`${model.provider}/${model.id}`);
	}
}
