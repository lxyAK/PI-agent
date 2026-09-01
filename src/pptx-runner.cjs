/**
 * PPT 代码沙箱执行器（子进程侧，CJS）：render_pptx_code 工具的执行体
 *
 * 协议：stdin 收完整 JS 代码 → node:vm 中执行（上下文仅暴露 PptxGenJS / save / console / setTimeout）
 * → stdout 末行输出结果标记，父进程解析：
 *   @@PPTX_OK@@{"base64":"...","slides":N}
 *   @@PPTX_FAIL@@<错误堆栈（截断）>
 *
 * 安全边界（分层，与 docx-runner 同一套）：
 * 1. node:vm 非硬隔离（官方明示）：宿主对象 constructor 链理论上可达宿主 Function，
 *    因此收走子进程高价值原语（neuterProcess：require 入口/native 绑定/进程杀伤/
 *    诊断写盘/直连网络），逃逸者最多得到无密钥、无 fs、无网络的进程，可自毁。
 * 2. 注入的宿主函数（loadImage/save/计时器/console）经 vm realm 桥接包装，
 *    `loadImage.constructor("return process")()` 类公开 PoC 在此层失效。
 * 3. 父进程超时强杀；产物 base64 由宿主侧调用 write 生成。
 * console.log 重定向到 stderr，避免模型调试输出污染 stdout 协议。
 */
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const PptxGenJS = require("pptxgenjs");

/** 收走本进程的高价值原语：必须在 require 依赖加载完成之后、执行模型代码之前调用 */
function neuterProcess() {
	try {
		delete process.mainModule; // CJS require 入口
	} catch {}
	for (const key of ["binding", "_linkedBinding", "dlopen", "kill", "report"]) {
		try {
			delete process[key];
		} catch {
			try {
				process[key] = undefined;
			} catch {}
		}
	}
	for (const key of ["fetch", "WebSocket"]) {
		try {
			delete globalThis[key];
		} catch {}
	}
}
neuterProcess();

/** 素材目录（父进程经环境变量注入，按用户隔离）；仅允许文件名字符引用，防路径穿越 */
const ASSETS_DIR = process.env.PPTX_ASSETS_DIR || "";
const ASSET_MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif" };
function loadImage(name) {
	if (!ASSETS_DIR) throw new Error("本环境未配置图片素材目录，不能使用 addImage");
	if (!/^[\w.-]+$/.test(String(name))) throw new Error(`非法素材名：${name}（loadImage 只接受 fetch_image 返回的文件名）`);
	const file = path.join(ASSETS_DIR, String(name));
	const mime = ASSET_MIME[path.extname(file).toLowerCase()];
	if (!mime) throw new Error(`不支持的图片格式：${name}（支持 jpg/png/gif）`);
	if (!fs.existsSync(file)) throw new Error(`素材不存在：${name}（先调用 fetch_image 下载）`);
	return `${mime};base64,` + fs.readFileSync(file).toString("base64");
}

let code = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (code += c));
process.stdin.on("end", async () => {
	let saved = null;
	try {
		// 桥接层：在 vm realm 内生成包装函数，宿主函数经它暴露后 constructor 链不再回到宿主
		const ctx = Object.create(null);
		vm.createContext(ctx);
		const mkBridge = vm.runInContext("(hostFn) => function (...args) { return hostFn(...args); }", ctx);
		Object.assign(ctx, {
			PptxGenJS,
			loadImage: mkBridge(loadImage),
			save: mkBridge((pptx) => {
				saved = pptx;
			}),
			setTimeout: mkBridge(setTimeout),
			clearTimeout: mkBridge(clearTimeout),
		});
		ctx.__hostOut = mkBridge((s) => process.stderr.write(s));
		vm.runInContext(
			"const __out = __hostOut;" +
				"globalThis.console = { log: (...a) => __out(a.map(String).join(' ') + '\\n'), error: (...a) => __out(a.map(String).join(' ') + '\\n') };" +
				"delete globalThis.__hostOut;",
			ctx,
		);
		// vm 的 timeout 只约束同步执行段；异步阶段靠父进程整体超时
		await vm.runInContext(code, ctx, { timeout: 25_000, displayErrors: true });
		if (!saved) throw new Error("代码未调用 save(pptx)：请在构建完演示文稿后调用 save(pptx)");
		const base64 = await saved.write({ outputType: "base64" });
		const slides = Array.isArray(saved.slides) ? saved.slides.length : undefined;
		process.stdout.write("@@PPTX_OK@@" + JSON.stringify({ base64, slides }));
	} catch (err) {
		const text = err && err.stack ? String(err.stack) : String(err);
		// 堆栈帧（"    at …"）对模型无用且泄漏执行器路径，只留错误头与代码帧
		const clean = text.split("\n").filter((l) => !l.trimStart().startsWith("at ")).join("\n");
		process.stdout.write("@@PPTX_FAIL@@" + clean.slice(0, 2000));
	}
	process.exit(0);
});
