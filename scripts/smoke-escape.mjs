/**
 * 沙箱逃逸回归冒烟（docx + pptx runner）：验证两层防线
 *   1) 桥接层：注入函数的 constructor 链终止于 vm realm（公开 PoC 失效）
 *   2) 进程收缩层：即便经宿主库对象拿到 process，require 入口/网络/杀伤原语已收走
 * 同时验证正常功能不受影响（save 产出 + console 可用）。
 * 运行：node scripts/smoke-escape.mjs
 */
import { spawn } from "node:child_process";
import { join } from "node:path";

const RUNNERS = {
	docx: {
		file: join(process.cwd(), "src", "docx-runner.cjs"),
		ok: "@@DOCX_OK@@",
		prelude: "",
		build: 'save(new Document({ sections: [{ children: [new Paragraph("ok")] }] }));',
		lib: "Document",
	},
	pptx: {
		file: join(process.cwd(), "src", "pptx-runner.cjs"),
		ok: "@@PPTX_OK@@",
		prelude: "",
		build: 'const pptx = new PptxGenJS(); pptx.addSlide().addText("ok", { x: 1, y: 1 }); save(pptx);',
		lib: "PptxGenJS",
	},
};

function run(kind, code) {
	const r = RUNNERS[kind];
	return new Promise((resolve) => {
		const child = spawn(process.execPath, [r.file], { stdio: ["pipe", "pipe", "pipe"], env: { NODE_OPTIONS: "" } });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (c) => (stdout += c));
		child.stderr.on("data", (c) => (stderr += c));
		child.on("close", () => resolve({ stdout, stderr }));
		child.stdin.write(code);
		child.stdin.end();
	});
}

let failed = 0;
function check(name, cond, detail = "") {
	console.log((cond ? "PASS" : "FAIL") + " - " + name + (cond || !detail ? "" : `  [ ${String(detail).slice(0, 200)} ]`));
	if (!cond) failed++;
}

for (const kind of Object.keys(RUNNERS)) {
	const r = RUNNERS[kind];
	// 用例 1：公开 PoC（注入函数 constructor 取宿主 Function/process）应失效——
	// 桥接后 constructor 链终止于 vm realm，"return process" 解析不到宿主全局，代码在此报错
	const poc = `const p = loadImage.constructor("return process")(); if (p) throw new Error("ESCAPE-BRIDGE: " + p.pid);
${r.build}`;
	const r1 = await run(kind, poc);
	check(
		`${kind}: 公开 PoC（loadImage.constructor 取 process）失效`,
		r1.stdout.includes("@@DOCX_FAIL@@") || r1.stdout.includes("@@PPTX_FAIL@@"),
	);
	check(`${kind}: PoC 死因是 vm realm 无 process（而非其他错误）`, /process is not defined/.test(r1.stdout), r1.stdout);

	// 用例 2：经宿主库对象逃逸到 process 后，高价值原语必须已收走
	const probe = `const F = ${r.lib}.constructor; const p = F("return process")();
if (!p) throw new Error("NO-PROCESS（桥接意外挡住了库对象？）");
if (p.mainModule !== undefined) throw new Error("ESCAPE-MAINMODULE-ALIVE");
if (typeof p.binding === "function" || typeof p._linkedBinding === "function") throw new Error("ESCAPE-BINDING-ALIVE");
if (typeof p.dlopen === "function") throw new Error("ESCAPE-DLOPEN-ALIVE");
if (typeof p.kill === "function") throw new Error("ESCAPE-KILL-ALIVE");
if (p.report) throw new Error("ESCAPE-REPORT-ALIVE");
if (F("return typeof fetch")() !== "undefined") throw new Error("ESCAPE-FETCH-ALIVE");
if (F("return typeof WebSocket")() !== "undefined") throw new Error("ESCAPE-WEBSOCKET-ALIVE");
console.log("escape-surface-neutralized");
${r.build}`;
	const r2 = await run(kind, probe);
	check(`${kind}: 逃逸到 process 后 require/网络/杀伤原语已收走`, r2.stdout.includes(r.ok), r2.stdout);
	check(`${kind}: 沙箱内 console 仍可用（stderr 可见探针输出）`, r2.stderr.includes("escape-surface-neutralized"), r2.stderr);

	// 用例 3：正常功能不受影响
	const r3 = await run(kind, `console.log("hello");\n${r.build}`);
	check(`${kind}: 正常构建链路完好`, r3.stdout.includes(r.ok), r3.stdout);
	check(`${kind}: console.log 走 stderr 不污染协议`, r3.stderr.includes("hello") && !r3.stdout.includes("hello"), r3.stderr);
}

console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
