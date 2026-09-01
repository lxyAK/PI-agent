/**
 * Word 代码沙箱执行器（子进程侧，CJS）：render_docx_code 工具的执行体
 *
 * 协议：stdin 收完整 JS 代码 → node:vm 中执行（上下文展开 docx 库全部文档构建 API，
 * 另提供 loadImage / save / console / setTimeout）→ stdout 末行输出结果标记，父进程解析：
 *   @@DOCX_OK@@{"base64":"..."}
 *   @@DOCX_FAIL@@<错误堆栈（截断）>
 *
 * 安全边界（分层）：
 * 1. node:vm 官方明示不是硬隔离——宿主库对象（Document 等）的 constructor 链理论上可达
 *    宿主 Function。因此不做"vm 保证不出逃"的假设，而是把子进程的高价值原语收走
 *    （见 neuterProcess）：require 入口、native 绑定、进程杀伤、诊断报告写盘、
 *    直连网络（fetch/WebSocket）。逃逸者最多得到一个无密钥（env 已清空）、无文件系统、
 *    无网络的进程，可自毁（父进程按执行器无输出报错，模型重试）。
 * 2. 我们注入的宿主函数（loadImage/save/计时器/console 输出）全部经 vm realm 内
 *    生成的桥接函数包装，.constructor 链终止于 vm realm——已公开的
 *    `loadImage.constructor("return process")()` 类 PoC 在此层即失效。
 * 3. 父进程 30s 超时强杀（docx 包 306 个导出为纯构建类/枚举/度量工具，无 I/O 面）。
 * console.log 重定向到 stderr，避免模型调试输出污染 stdout 协议。
 */
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const docx = require("docx");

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
const ASSETS_DIR = process.env.DOCX_ASSETS_DIR || "";
const IMAGE_TYPES = { ".jpg": "jpg", ".jpeg": "jpg", ".png": "png", ".gif": "gif", ".bmp": "bmp" };
/** 返回 { type, data }，供展开进 ImageRun：new ImageRun({ ...loadImage("x.png"), transformation: {...} }) */
function loadImage(name) {
	if (!ASSETS_DIR) throw new Error("本环境未配置图片素材目录，不能使用 ImageRun");
	if (!/^[\w.-]+$/.test(String(name))) throw new Error(`非法素材名：${name}（loadImage 只接受 fetch_image 下载的文件名）`);
	const file = path.join(ASSETS_DIR, String(name));
	const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
	if (!type) throw new Error(`不支持的图片格式：${name}（支持 jpg/png/gif/bmp）`);
	if (!fs.existsSync(file)) throw new Error(`素材不存在：${name}（先调用 fetch_image 下载）`);
	return { type, data: fs.readFileSync(file) };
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
			...docx,
			loadImage: mkBridge(loadImage),
			save: mkBridge((doc) => {
				saved = doc;
			}),
			setTimeout: mkBridge(setTimeout),
			clearTimeout: mkBridge(clearTimeout),
		});
		// console 在 vm 内组装（对象本身也不能是宿主对象）：先在脚本作用域捕获 __hostOut，
		// 再删全局——闭包解析的是词法绑定而非全局，删全局后依然可用
		ctx.__hostOut = mkBridge((s) => process.stderr.write(s));
		vm.runInContext(
			"const __out = __hostOut;" +
				"globalThis.console = { log: (...a) => __out(a.map(String).join(' ') + '\\n'), error: (...a) => __out(a.map(String).join(' ') + '\\n') };" +
				"delete globalThis.__hostOut;",
			ctx,
		);
		// vm 的 timeout 只约束同步执行段；异步阶段靠父进程整体超时
		await vm.runInContext(code, ctx, { timeout: 25_000, displayErrors: true });
		if (!saved) throw new Error("代码未调用 save(doc)：构建完 Document 后必须调用 save(doc)");
		const buffer = await docx.Packer.toBuffer(saved);
		process.stdout.write("@@DOCX_OK@@" + JSON.stringify({ base64: buffer.toString("base64") }));
	} catch (err) {
		const text = err && err.stack ? String(err.stack) : String(err);
		// 堆栈帧（"    at …"）对模型无用且泄漏执行器路径，只留错误头与代码帧
		const clean = text.split("\n").filter((l) => !l.trimStart().startsWith("at ")).join("\n");
		process.stdout.write("@@DOCX_FAIL@@" + clean.slice(0, 2000));
	}
	process.exit(0);
});
