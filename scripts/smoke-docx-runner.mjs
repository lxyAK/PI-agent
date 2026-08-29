/**
 * docx 沙箱冒烟：三分支（正常含图/无 save/语法错）+ 产物 zip 魔数与 mammoth 回读验证。
 * 运行：node scripts/smoke-docx-runner.mjs（产物留档 tmp-smoke-docx.docx 供人工打开检查）
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import mammoth from "mammoth";

const RUNNER = join(process.cwd(), "src", "docx-runner.cjs");
const OK_MARK = "@@DOCX_OK@@";
const FAIL_MARK = "@@DOCX_FAIL@@";

// 1x1 测试 PNG（验证 loadImage + ImageRun 链路）
const tmpAssets = join(process.cwd(), "tmp-docx-assets");
mkdirSync(tmpAssets, { recursive: true });
writeFileSync(
	join(tmpAssets, "dot.png"),
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
		"base64",
	),
);

function run(code, withAssets = true) {
	const r = spawnSync(process.execPath, [RUNNER], {
		input: code,
		encoding: "utf8",
		env: { NODE_OPTIONS: "", ...(withAssets ? { DOCX_ASSETS_DIR: tmpAssets } : {}) },
	});
	return { stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

let failed = 0;
function check(name, cond) {
	console.log((cond ? "PASS" : "FAIL") + " - " + name);
	if (!cond) failed++;
}

// 用例 1：正常执行（技能骨架范式全要素：默认样式/标题 helper/正文/表格/页眉页脚/配图）
const okCode = `
const h1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240, after: 120 },
  children: [new TextRun({ text: t, bold: true, size: 28, font: "SimHei" })] });
const para = (t) => new Paragraph({ spacing: { line: 360 }, children: [new TextRun({ text: t })] });
const table = new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  columnWidths: [40, 30, 30],
  rows: [
    new TableRow({ tableHeader: true,
      children: ["指标","本期","环比"].map((h) => new TableCell({
        shading: { fill: "E7E6E6" },
        children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })] })) }),
    new TableRow({ children: ["销售额","120 万","+8%"].map((c) => new TableCell({
      children: [new Paragraph({ children: [new TextRun({ text: c })] })] })) }),
  ],
});
const doc = new Document({
  styles: { default: { document: { run: { font: "SimSun", size: 24 } } } },
  sections: [{
    properties: { page: { margin: {
      top: convertMillimetersToTwip(25), bottom: convertMillimetersToTwip(25),
      left: convertMillimetersToTwip(28), right: convertMillimetersToTwip(28) } } },
    headers: { default: new Header({ children: [new Paragraph({
      children: [new TextRun({ text: "周报", size: 18, color: "666666" })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ children: [PageNumber.CURRENT] })] })] }) },
    children: [
      h1("销售周报"),
      para("本周整体表现平稳。"),
      table,
      new Paragraph(""),
      new Paragraph({ alignment: AlignmentType.CENTER,
        children: [new ImageRun({ ...loadImage("dot.png"), transformation: { width: 200, height: 100 } })] }),
    ],
  }],
});
save(doc);
`;
const r1 = run(okCode);
const okIdx = r1.stdout.indexOf(OK_MARK);
check("用例1 正常执行返回 OK 标记", okIdx >= 0);
if (okIdx >= 0) {
	const { base64 } = JSON.parse(r1.stdout.slice(okIdx + OK_MARK.length).trim());
	const buf = Buffer.from(base64, "base64");
	check("用例1 产物为 zip 容器（PK 魔数）", buf.subarray(0, 2).toString("latin1") === "PK");
	const md = await mammoth.convertToMarkdown({ buffer: buf });
	check("用例1 mammoth 回读含标题文本", md.value.includes("销售周报"));
	check("用例1 mammoth 回读含表格内容", md.value.includes("120 万"));
	writeFileSync(join(process.cwd(), "tmp-smoke-docx.docx"), buf);
} else {
	console.error("stderr:", r1.stderr.slice(0, 400), "\nstdout:", r1.stdout.slice(0, 400));
}

// 用例 2：未调用 save
const r2 = run(`const doc = new Document({ sections: [{ children: [new Paragraph("x")] }] });`);
check("用例2 无 save 返回 FAIL 且提示明确", r2.stdout.includes(FAIL_MARK) && r2.stdout.includes("未调用 save"));

// 用例 3：语法错误
const r3 = run(`const x = {`);
check("用例3 语法错返回 FAIL", r3.stdout.includes(FAIL_MARK));
check("用例3 错误文本无堆栈帧泄漏", !/\n\s*at /.test(r3.stdout));

rmSync(tmpAssets, { recursive: true, force: true });
console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
