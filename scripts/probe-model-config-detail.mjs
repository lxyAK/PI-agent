// 只读探针：对比 kimi-coding 各模型的 api/baseUrl/reasoning/compat 配置（不发请求）
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

const rt = await ModelRuntime.create();
for (const id of ["k3", "kimi-for-coding"]) {
	const m = rt.getModels("kimi-coding").find((x) => x.id === id);
	if (!m) continue;
	const { id: _, name: __, ...rest } = m;
	console.log(`=== ${id} ===`);
	console.log(JSON.stringify(rest, null, 1).slice(0, 1200));
}
