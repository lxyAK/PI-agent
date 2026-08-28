// 只读探针：列出 ModelRuntime 可用模型与关键字段（不发 LLM 请求）
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

const rt = await ModelRuntime.create();
const models = rt.getModels();
console.log("count:", models.length);
for (const m of models) {
	console.log(JSON.stringify({
		providerId: m.providerId ?? m.provider,
		id: m.id ?? m.modelId,
		name: m.name,
		keys: Object.keys(m).slice(0, 20),
	}));
}
