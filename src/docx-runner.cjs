/**
 * Word 代码沙箱执行器（子进程侧，CJS）：render_docx_code 工具的执行体
 *
 * 协议：stdin 收完整 JS 代码 → node:vm 中执行（上下文展开 docx 库全部文档构建 API，
 * 另提供 loadImage / save / console / setTimeout）→ stdout 末行输出结果标记，父进程解析：
 *   @@DOCX_OK@@{"base64":"..."}
 *   @@DOCX_FAIL@@<错误堆栈（截断）>
 *
 * 安全边界：vm 上下文无 require/process/fs/网络（docx 包 306 个导出均为纯构建类/枚举/度量工具，
 * 无 I/O 面）；配合父进程超时强杀。console.log 重定向到 stderr，避免模型调试输出污染 stdout 协议。
 */
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const docx = require("docx");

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
	const sandbox = {
		...docx,
		loadImage,
		save: (doc) => {
			saved = doc;
		},
		console: {
			log: (...a) => process.stderr.write(a.map(String).join(" ") + "\n"),
			error: (...a) => process.stderr.write(a.map(String).join(" ") + "\n"),
		},
		setTimeout,
		clearTimeout,
	};
	try {
		vm.createContext(sandbox);
		// vm 的 timeout 只约束同步执行段；异步阶段靠父进程整体超时
		await vm.runInContext(code, sandbox, { timeout: 25_000, displayErrors: true });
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
