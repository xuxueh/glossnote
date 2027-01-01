// 单元+集成测试：esbuild 编译 utils/profiles/ai（obsidian 用桩），
// 纯函数断言 + 假 SSE 服务器（node http）跑 streamChat 全链路。
// 运行：npm test
import esbuild from "esbuild";
import assert from "node:assert";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readFileSync, readdirSync } from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const outfile = path.join(here, ".utils.bundle.mjs");
await esbuild.build({
	entryPoints: [path.join(here, "..", "src", "utils.ts")],
	bundle: true,
	format: "esm",
	platform: "node",
	outfile,
});
const utils = await import(outfile);

let passed = 0;
function check(name, fn) {
	fn();
	passed++;
	console.log(`ok - ${name}`);
}

// 标题路径
check("headingPath 基本嵌套", () => {
	const lines = ["# 大标题", "## 原理深挖", "正文", "### 位置编码", "RoPE 的内容", "## 案例"];
	assert.deepStrictEqual(utils.headingPath(lines, 4), ["大标题", "原理深挖", "位置编码"]);
	assert.deepStrictEqual(utils.headingPath(lines, 5), ["大标题", "案例"]);
});
check("headingPath 跳过代码块里的 #", () => {
	const lines = ["## 真标题", "```python", "# 这是注释不是标题", "```", "正文"];
	assert.deepStrictEqual(utils.headingPath(lines, 4), ["真标题"]);
});

// 段落提取
check("paragraphAt 扩展到空行", () => {
	const lines = ["第一段", "", "第二段第一行", "第二段第二行", "", "第三段"];
	const p = utils.paragraphAt(lines, 3);
	assert.strictEqual(p.start, 2);
	assert.strictEqual(p.end, 3);
	assert.strictEqual(p.text, "第二段第一行\n第二段第二行");
});

// Callout 格式化：默认收起 [!glossnote]-，每行带 >
check("formatCallout 默认收起且逐行引用", () => {
	const out = utils.formatCallout(
		"RoPE",
		[{ question: "这是什么？", answer: "第一行\n第二行" }],
		"12-27 17:33"
	);
	// 标题简化：只有 AI Q&A + 时间（英文优先默认），选区移到正文小字
	assert.ok(out.startsWith("> [!glossnote]- AI Q&A · 12-27 17:33"));
	assert.ok(out.includes("> *Selection: RoPE*"));
	assert.ok(!out.split("\n")[0].includes("GlossNote"));
	assert.ok(out.includes("> **Q:** 这是什么？"));
	// zh 版标题/标签
	const zhOut = utils.formatCallout(
		"RoPE",
		[{ question: "这是什么？", answer: "答" }],
		"12-27 17:33",
		"zh"
	);
	assert.ok(zhOut.startsWith("> [!glossnote]- AI问答 · 12-27 17:33"));
	assert.ok(zhOut.includes("> *选区：RoPE*"));
	assert.ok(zhOut.includes("> **问：** 这是什么？"));
	assert.ok(out.includes("> 第一行\n> 第二行"));
	assert.ok(!out.includes("[!glossnote]+"), "不能是默认展开");
});

// 插入定位

// SSE 解析
check("parseSseChunk 基本增量与 DONE", () => {
	const chunk =
		'data: {"choices":[{"delta":{"content":"你"}}]}\n\ndata: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n';
	const r = utils.parseSseChunk(chunk);
	assert.deepStrictEqual(r.deltas, ["你", "好"]);
	assert.strictEqual(r.done, true);
	assert.strictEqual(r.rest, "");
});
check("parseSseChunk 处理被切断的行", () => {
	const part1 = 'data: {"choices":[{"delta":{"content":"你';
	const r1 = utils.parseSseChunk(part1);
	assert.deepStrictEqual(r1.deltas, []);
	assert.strictEqual(r1.rest, part1);
	const r2 = utils.parseSseChunk(r1.rest + '好"}}]}\n');
	assert.deepStrictEqual(r2.deltas, ["你好"]);
});
check("parseSseChunk 跳过坏行不崩", () => {
	const r = utils.parseSseChunk("data: not-json\n: keepalive\n\n");
	assert.deepStrictEqual(r.deltas, []);
	assert.strictEqual(r.done, false);
});

// 第一轮消息组装
check("buildFirstUserMessage 含章节/选区/段落/问题", () => {
	const msg = utils.buildFirstUserMessage({
		selectedText: "RoPE",
		paragraph: "RoPE 是一种位置编码。",
		headingPath: ["原理深挖", "位置编码"],
		question: "为什么用旋转？",
	});
	assert.ok(msg.includes("原理深挖 > 位置编码"));
	assert.ok(msg.includes("[Selected text]\nRoPE"));
	assert.ok(msg.includes("[My question]\n为什么用旋转？"));
});
check("buildFirstUserMessage 整篇截断", () => {
	const msg = utils.buildFirstUserMessage({
		selectedText: "x",
		paragraph: "x",
		headingPath: [],
		question: "q",
		fullNote: "a".repeat(utils.FULL_NOTE_CAP + 100),
	});
	assert.ok(msg.includes("truncated"));
	assert.ok(msg.length < utils.FULL_NOTE_CAP + 500);
});

// 钉回位置选择
const doc = "## 小节A\n\n第一段第一行\n第一段第二行\n\n第二段\n\n### 子节\n\n子节内容\n\n## 小节B\n\nB段";
const anchor = { paragraphText: "第一段第一行\n第一段第二行", paragraphEndLine: 3, selectionLine: 2 };
check("insertAtPosition 段落下方", () => {
	const next = utils.insertAtPosition(doc, "> [!glossnote]- x", "paragraph", anchor);
	assert.ok(next.includes("第一段第二行\n\n> [!glossnote]- x\n\n第二段"));
});
check("insertAtPosition 选区行下方（段落中间）", () => {
	const next = utils.insertAtPosition(doc, "> [!glossnote]- x", "line", anchor);
	assert.ok(next.includes("第一段第一行\n\n> [!glossnote]- x\n\n第一段第二行"));
});
check("insertAtPosition 当前小节末尾（同级标题前）", () => {
	const next = utils.insertAtPosition(doc, "> [!glossnote]- x", "section", anchor);
	// 小节A 含子节，末尾在 ## 小节B 之前
	assert.ok(next.includes("子节内容\n\n> [!glossnote]- x\n\n## 小节B"));
});
check("insertAtPosition 笔记末尾不需定位", () => {
	const next = utils.insertAtPosition(doc, "> [!glossnote]- x", "end", { paragraphText: "不存在" });
	assert.ok(next.endsWith("B段\n\n> [!glossnote]- x\n"));
});
check("insertAtPosition 定位不唯一返回 null", () => {
	assert.strictEqual(
		utils.insertAtPosition("重复\n\n重复", "> [!glossnote]- x", "paragraph", { paragraphText: "重复" }),
		null
	);
});
check("describePinPosition 落点提示", () => {
	assert.ok(utils.describePinPosition(doc, "section", anchor).includes("End of section “小节A”"));
	assert.strictEqual(utils.describePinPosition(doc, "end", anchor), "Will be appended to the end of the note");
	assert.ok(utils.describePinPosition(doc, "paragraph", anchor).includes("after line 4"));
	// zh 落点提示
	assert.strictEqual(
		utils.describePinPosition(doc, "end", anchor, "zh"),
		"将追加到笔记末尾"
	);
});

// 批注上下挪段
const withCallout = "段落一\n\n> [!glossnote]- AI问答 · 12-27 17:33\n> *选区：x*\n>\n> **问：** q\n\n段落二\n\n段落三";
check("moveCalloutBlock 下移一段", () => {
	const r = utils.moveCalloutBlock(withCallout, 3, 1);
	assert.ok(r.content.includes("段落二\n\n> [!glossnote]- AI问答"));
	assert.ok(r.content.endsWith("段落三"));
	assert.strictEqual(r.content.split("\n")[r.newStartLine], "> [!glossnote]- AI问答 · 12-27 17:33");
});
check("moveCalloutBlock 上移一段", () => {
	const r = utils.moveCalloutBlock(withCallout, 5, -1);
	assert.ok(r.content.startsWith("> [!glossnote]- AI问答"));
	assert.ok(r.content.includes("**问：** q\n\n段落一\n\n段落二"));
});
check("moveCalloutBlock 边界与非批注返回 null", () => {
	assert.strictEqual(utils.moveCalloutBlock(withCallout, 0, 1), null); // 光标不在批注
	const atEnd = "段落\n\n> [!glossnote]- x\n> 答";
	assert.strictEqual(utils.moveCalloutBlock(atEnd, 2, 1), null); // 已到底
	const underHeading = "## 标题\n\n> [!glossnote]- x\n> 答\n\n段落";
	assert.strictEqual(utils.moveCalloutBlock(underHeading, 2, -1), null); // 不跨标题
});
check("moveCalloutBlock 普通引用块不挪", () => {
	assert.strictEqual(utils.moveCalloutBlock("段\n\n> 普通引用\n\n段2", 2, 1), null);
});

// 围栏/表格感知（0.1.2 评审修复）
const fenceDoc = "前文\n\n```js\nfunction a() {\n}\n\nfunction b() {\n}\n```\n\n后文";
check("paragraphAt 代码块内选段返回整块", () => {
	const lines = fenceDoc.split("\n");
	const p = utils.paragraphAt(lines, 3); // function a() {
	assert.strictEqual(p.start, 2);
	assert.strictEqual(p.end, 8); // 闭围栏行
	assert.ok(p.text.startsWith("```js"));
	assert.ok(p.text.endsWith("```"));
});
check("insertAtPosition 段落下方不写进围栏", () => {
	const lines = fenceDoc.split("\n");
	const p = utils.paragraphAt(lines, 3);
	const next = utils.insertAtPosition(fenceDoc, "> [!glossnote]- x", "paragraph", {
		paragraphText: p.text,
		paragraphEndLine: p.end,
		selectionLine: 3,
	});
	assert.ok(next.includes("```\n\n> [!glossnote]- x\n\n后文"));
	assert.ok(!next.includes("}\n\n> [!glossnote]- x"), "不能插在代码块内部空行处");
});
check("insertAtPosition 选区行在围栏内推进到闭围栏后", () => {
	const lines = fenceDoc.split("\n");
	const p = utils.paragraphAt(lines, 6);
	const next = utils.insertAtPosition(fenceDoc, "> [!glossnote]- x", "line", {
		paragraphText: p.text,
		paragraphEndLine: p.end,
		selectionLine: 6,
	});
	assert.ok(next.includes("```\n\n> [!glossnote]- x\n\n后文"));
	assert.ok(utils.describePinPosition(fenceDoc, "line", {
		paragraphText: p.text, paragraphEndLine: p.end, selectionLine: 6,
	}).includes("moved past code block/table"));
});
const tableDoc = "前文\n\n| 术语 | 含义 |\n| --- | --- |\n| RoPE | 旋转位置编码 |\n| KV | 缓存 |\n\n后文";
check("paragraphAt 表格内选段返回整表，line 位置不劈表格", () => {
	const lines = tableDoc.split("\n");
	const p = utils.paragraphAt(lines, 4);
	assert.strictEqual(p.start, 2);
	assert.strictEqual(p.end, 5);
	const next = utils.insertAtPosition(tableDoc, "> [!glossnote]- x", "line", {
		paragraphText: p.text,
		paragraphEndLine: p.end,
		selectionLine: 4,
	});
	assert.ok(next.includes("| KV | 缓存 |\n\n> [!glossnote]- x\n\n后文"));
});
check("未闭合围栏：段落/行位置返回 null，文末追加先补闭围栏", () => {
	const doc2 = "前文\n\n```js\ncode();";
	const lines = doc2.split("\n");
	const p = utils.paragraphAt(lines, 3);
	assert.strictEqual(p.end, 3);
	assert.strictEqual(
		utils.insertAtPosition(doc2, "> [!glossnote]- x", "paragraph", {
			paragraphText: p.text, paragraphEndLine: p.end, selectionLine: 3,
		}),
		null
	);
	const appended = utils.insertAtPosition(doc2, "> [!glossnote]- x", "end", { paragraphText: p.text });
	assert.ok(appended.includes("code();\n\n```\n\n> [!glossnote]- x"));
});
check("safeInsertLine 普通段落不推进", () => {
	assert.strictEqual(utils.safeInsertLine(["a", "", "b"], 0), 0);
	assert.strictEqual(utils.safeInsertLine(["a", "", "b"], 2), 2);
});

// SSE 错误帧与 finish_reason（0.1.2）
check("parseSseChunk 流内 error 帧", () => {
	const r = utils.parseSseChunk('data: {"error":{"message":"配额不足"}}\n');
	assert.deepStrictEqual(r.errors, ["配额不足"]);
	assert.deepStrictEqual(r.deltas, []);
	const r2 = utils.parseSseChunk('data: {"error":"boom"}\n');
	assert.deepStrictEqual(r2.errors, ["boom"]);
});
check("parseSseChunk finish_reason length", () => {
	const r = utils.parseSseChunk(
		'data: {"choices":[{"delta":{"content":"半截"},"finish_reason":"length"}]}\n\ndata: [DONE]\n'
	);
	assert.deepStrictEqual(r.deltas, ["半截"]);
	assert.strictEqual(r.finishReason, "length");
	assert.strictEqual(r.done, true);
});

// 局域网空 Key（0.1.2）
check("isLocalOrLanBaseUrl 本机/局域网放行、公网不放行", () => {
	assert.strictEqual(utils.isLocalOrLanBaseUrl("http://localhost:11434/v1"), true);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("http://127.0.0.1:11434/v1"), true);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("http://192.168.1.10:11434/v1"), true);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("http://10.0.0.5:11434/v1"), true);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("http://172.20.0.5:11434/v1"), true);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("http://[::1]:11434/v1"), true);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("https://api.deepseek.com"), false);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("https://evil.example/?x=localhost"), false);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("https://172.32.0.5/v1"), false);
	assert.strictEqual(utils.isLocalOrLanBaseUrl("not a url"), false);
});

// frontmatter 属性区保护（0.1.3 第二轮评审）
const fmDoc = "---\ntags: [ai]\n# 注释不是标题\n---\n\n一段正文\n\n> [!glossnote]- AI问答 · 12-27 17:33\n> **问：** q";
check("frontmatterEnd 对齐 Obsidian：只认 ---...---", () => {
	assert.strictEqual(utils.frontmatterEnd(fmDoc.split("\n")), 3);
	// Obsidian 不认 TOML +++ 与 YAML ... 闭合，认了会把批注写进真属性区
	assert.strictEqual(utils.frontmatterEnd(["+++", "tags=[]", "+++", "正文"]), -1);
	assert.strictEqual(utils.frontmatterEnd(["正文", "---"]), -1);
	assert.strictEqual(utils.frontmatterEnd(["---", "tags: [ai]", "正文"]), -1); // 未闭合不算
	assert.strictEqual(utils.frontmatterEnd(["\uFEFF---", "a: 1", "...", "b: 2", "---", "正文"]), 4);
	assert.strictEqual(utils.frontmatterEnd(["  ---", "a: 1", "---", "正文"]), -1); // 不 trim
});
check("moveCalloutBlock 上移不跨 frontmatter", () => {
	const once = utils.moveCalloutBlock(fmDoc, 7, -1); // 与「一段正文」交换
	assert.ok(once.content.startsWith("---\ntags: [ai]"));
	assert.ok(once.content.indexOf("> [!glossnote]") < once.content.indexOf("一段正文"));
	// 再上移：上方就是属性区，必须拒绝
	assert.strictEqual(utils.moveCalloutBlock(once.content, once.newStartLine, -1), null);
});
check("insertAtPosition line 落在 frontmatter 内推进到属性区后", () => {
	const lines = fmDoc.split("\n");
	const p = utils.paragraphAt(lines, 1); // tags 行
	assert.strictEqual(p.start, 0);
	assert.strictEqual(p.end, 3);
	const next = utils.insertAtPosition(fmDoc, "> [!glossnote]- x", "line", {
		paragraphText: p.text, paragraphEndLine: p.end, selectionLine: 1,
	});
	assert.ok(next.startsWith("---\ntags: [ai]\n# 注释不是标题\n---\n\n> [!glossnote]- x"));
	assert.ok(utils.describePinPosition(fmDoc, "line", {
		paragraphText: p.text, paragraphEndLine: p.end, selectionLine: 1,
	}).includes("moved past"));
});
check("headingPath 跳过 frontmatter 里的 # 注释", () => {
	assert.deepStrictEqual(utils.headingPath(fmDoc.split("\n"), 5), []);
});
check("moveCalloutBlock 下移不跨紧贴段落的标题", () => {
	const doc3 = "> [!glossnote]- x\n> 答\n\n段落\n## 标题\n\n正文";
	assert.strictEqual(utils.moveCalloutBlock(doc3, 0, 1), null);
});

// 多轮历史不可变（0.1.3）
check("assembleChatMessages 首轮用缓存原文，后续不重建", () => {
	const msgs = utils.assembleChatMessages({
		systemPrompt: "sys",
		turns: [{ question: "q1", answer: "a1" }],
		firstUserContent: "【整篇笔记】...【我的问题】q1",
		question: "q2",
	});
	assert.strictEqual(msgs[1].content, "【整篇笔记】...【我的问题】q1");
	assert.strictEqual(msgs[3].content, "q2");
	const first = utils.assembleChatMessages({
		systemPrompt: "sys", turns: [], firstUserContent: null,
		question: "q1", firstQuestionContent: "带上下文的q1",
	});
	assert.strictEqual(first[1].content, "带上下文的q1");
});


// 第三轮评审修复（0.1.4）
check("moveCalloutBlock 下移不劈开嵌套长围栏", () => {
	const doc4 = "> [!glossnote]- AI问答 · 12-27 10:00\n> 答案\n\n````markdown\n```js\nconsole.log(1)\n```\n````\n\n尾段";
	const r = utils.moveCalloutBlock(doc4, 0, 1);
	assert.ok(r.content.startsWith("````markdown\n```js\nconsole.log(1)\n```\n````\n\n> [!glossnote]-"));
	assert.ok(r.content.endsWith("尾段"));
	assert.ok(!r.content.includes("```js\n\n> [!glossnote]"), "批注不能插进代码块中间");
});
check("moveCalloutBlock 上移不劈开嵌套长围栏", () => {
	const doc5 = "````markdown\n```js\nconsole.log(1)\n```\n````\n\n> [!glossnote]- x\n> 答\n\n尾段";
	const r = utils.moveCalloutBlock(doc5, 7, -1);
	assert.ok(r.content.startsWith("> [!glossnote]- x\n> 答\n\n````markdown"));
	assert.ok(r.content.includes("console.log(1)\n```\n````\n\n尾段"));
});
check("moveCalloutBlock ``` 块内含 ~~~ 不误判闭围栏", () => {
	const doc6 = "> [!glossnote]- x\n> 答\n\n```md\n~~~\ninner\n~~~\n```\n\n尾段";
	const r = utils.moveCalloutBlock(doc6, 0, 1);
	assert.ok(r.content.startsWith("```md\n~~~\ninner\n~~~\n```\n\n> [!glossnote]-"));
});
check("headingPath/sectionEnd 嵌套围栏里的 # 不算标题", () => {
	const lines = ["## 真标题", "````md", "```", "# 不是标题", "```", "````", "正文", "## 下一节"];
	assert.deepStrictEqual(utils.headingPath(lines, 6), ["真标题"]);
	const sec = utils.sectionEnd(lines, 6);
	assert.strictEqual(sec.sectionTitle, "真标题");
	assert.strictEqual(sec.insertAfterLine, 6);
});
check("locateSelectionLine 唯一命中", () => {
	const lines = ["第一段讲梯度下降。", "", "第二段讲动量。"];
	assert.strictEqual(utils.locateSelectionLine(lines, "动量"), 2);
	assert.strictEqual(utils.locateSelectionLine(lines, "不存在的词"), null);
	assert.strictEqual(utils.locateSelectionLine(lines, "  "), null);
});
check("locateSelectionLine 多段命中返回 null（不取第一处）", () => {
	const lines = ["梯度下降是优化方法。", "", "后面又提到梯度下降。"];
	assert.strictEqual(utils.locateSelectionLine(lines, "梯度下降"), null);
});
check("locateSelectionLine 排除旧批注选区行", () => {
	const lines = ["> [!glossnote]- AI问答 · 12-27 10:00", "> *选区：梯度下降*", "> 答案", "", "正文讲梯度下降的原理。"];
	assert.strictEqual(utils.locateSelectionLine(lines, "梯度下降"), 4);
});
check("locateSelectionLine 同段重复词算唯一", () => {
	const lines = ["梯度下降和梯度下降的变体", "都在这一段里讲。", "", "别的段落。"];
	assert.strictEqual(utils.locateSelectionLine(lines, "梯度下降"), 0);
});
check("locateSelectionLine 长选区逐级加长消歧", () => {
	const head = "这是一个很长的共同前缀".repeat(4); // 44 字
	const lines = [head + "甲版本的结尾内容在这里继续写很多字补足长度啊啊啊", "", head + "乙版本的结尾内容在这里继续写很多字补足长度啊啊啊"];
	assert.strictEqual(utils.locateSelectionLine(lines, head + "乙版本的结尾"), 2);
});
check("checkModelsResponse 正常/模型不在列表/空列表未验证", () => {
	assert.ok(utils.checkModelsResponse({ data: [{ id: "deepseek-chat" }] }, "deepseek-chat").includes("is available"));
	assert.ok(utils.checkModelsResponse({ data: [{ id: "a" }] }, "b").includes("model “b” is not in"));
	const empty = utils.checkModelsResponse({ data: [] }, "b");
	assert.ok(empty.includes("unverified") && !empty.startsWith("Connected;"));
	// zh 版说明
	assert.ok(
		utils.checkModelsResponse({ data: [{ id: "m" }] }, "m", "zh").includes("可用")
	);
});
check("checkModelsResponse 异常 2xx 不误报成功", () => {
	assert.throws(() => utils.checkModelsResponse(null, "m"), /expected JSON/);
	assert.throws(() => utils.checkModelsResponse("<html>", "m"), /expected JSON/);
	assert.throws(() => utils.checkModelsResponse({ error: { message: "bad gateway" } }, "m"), /bad gateway/);
	assert.throws(() => utils.checkModelsResponse({ error: "boom" }, "m"), /boom/);
	assert.throws(() => utils.checkModelsResponse({}, "m"), /no data array/);
	assert.throws(() => utils.checkModelsResponse({ data: "nope" }, "m"), /no data array/);
});


// ---- 第四轮评审回归（0.1.5）----
check("CRLF 笔记段落/行/小节钉回成功且保留 CRLF", () => {
	const content = "p\r\n\r\nq\r\n";
	const next = utils.insertAtPosition(content, "> [!glossnote]- x", "paragraph",
		{ paragraphText: "p", paragraphEndLine: 0 });
	assert.ok(next !== null && next.includes("p\r\n\r\n> [!glossnote]- x\r\n"));
	assert.ok(!/(?<!\r)\n/.test(next), "不能混入裸 LF");
	const line = utils.insertAtPosition("## 节\r\n\r\n正文\r\n", "> [!glossnote]- x", "line",
		{ paragraphText: "正文", paragraphEndLine: 2, selectionLine: 2 });
	assert.ok(line !== null && line.includes("正文\r\n\r\n> [!glossnote]- x"));
	const end = utils.insertAtPosition(content, "> [!glossnote]- x", "end", { paragraphText: "" });
	assert.ok(end.endsWith("> [!glossnote]- x\r\n") && !/(?<!\r)\n/.test(end));
	assert.ok(utils.describePinPosition(content, "paragraph",
		{ paragraphText: "p", paragraphEndLine: 0 }).includes("after line 1"));
});
check("CRLF 笔记移动批注保留 CRLF", () => {
	const doc = "段落A\r\n\r\n> [!glossnote]- x\r\n> 答\r\n\r\n尾段\r\n";
	const r = utils.moveCalloutBlock(doc, 2, 1);
	assert.ok(r && r.content.includes("尾段\r\n\r\n> [!glossnote]- x\r\n> 答"));
	assert.ok(!/(?<!\r)\n/.test(r.content));
});
check("行内代码 ```foo``` 独占一行不是围栏（CommonMark 4.5）", () => {
	const lines = ["前文", "```foo```", "## 标题", "正文段落", "", "另一段"];
	assert.deepStrictEqual(utils.fenceRanges(lines), []);
	assert.deepStrictEqual(utils.headingPath(lines, 5), ["标题"]);
	const p = utils.paragraphAt(lines, 3);
	assert.strictEqual(p.text, "正文段落");
	const next = utils.insertAtPosition(lines.join("\n"), "> [!glossnote]- x", "paragraph",
		{ paragraphText: p.text, paragraphEndLine: 3, selectionLine: 3 });
	assert.ok(next !== null && next.includes("正文段落\n\n> [!glossnote]- x"));
});
check("闭围栏标记后带文字不算闭合", () => {
	const lines = ["```js", "code", "```xxx", "still code", "```", "正文"];
	const ranges = utils.fenceRanges(lines);
	assert.strictEqual(ranges.length, 1);
	assert.strictEqual(ranges[0].end, 4);
	assert.strictEqual(ranges[0].closed, true);
});
check("围栏内 Callout 示例移动被拒绝，不重复写入", () => {
	const doc = ["```markdown", "> [!glossnote]- AI问答 · 12-27 10:00", "> 答案", "```", "", "尾段"].join("\n");
	assert.strictEqual(utils.moveCalloutBlock(doc, 1, 1), null);
	assert.strictEqual(utils.moveCalloutBlock(doc, 1, -1), null);
});
check("ATX 标题：# C# 不截断、闭合序列需空白、缩进标题识别", () => {
	assert.deepStrictEqual(utils.headingPath(["# C#", "正文"], 1), ["C#"]);
	assert.deepStrictEqual(utils.headingPath(["## 原理 ##", "正文"], 1), ["原理"]);
	assert.deepStrictEqual(utils.headingPath(["#5 不是标题", "正文"], 1), []);
	const h = ["## 小节A", "", "正文A", "", "  ## 小节B", "", "正文B"];
	assert.deepStrictEqual(utils.headingPath(h, 6), ["小节B"]);
	const sec = utils.sectionEnd(h, 2);
	assert.strictEqual(sec.sectionTitle, "小节A");
	assert.strictEqual(sec.insertAfterLine, 2);
	const next = utils.insertAtPosition(h.join("\n"), "> [!glossnote]- x", "section",
		{ paragraphText: "正文A", paragraphEndLine: 2, selectionLine: 2 });
	assert.ok(next.indexOf("> [!glossnote]- x") < next.indexOf("小节B"), "不能钉到下一小节");
});
check("moveCalloutBlock 不跨缩进标题", () => {
	const mv = ["## A", "", "> [!glossnote]- x", "> 答", "", "  ## B", "", "正文B"];
	assert.strictEqual(utils.moveCalloutBlock(mv.join("\n"), 2, 1), null);
});


// Antigravity 第四轮五条回归
check("首行选区反查返回 0（合法命中，非失败）", () => {
	const lines = ["RoPE 是一种旋转位置编码，常用于大模型。", "", "第二段。"];
	assert.strictEqual(utils.locateSelectionLine(lines, "RoPE"), 0);
});
check("moveCalloutBlock 下移越过紧贴正文的代码块不吞正文", () => {
	const doc = "> [!glossnote]- AI问答 · 12-27 10:00\n> 答\n\n```js\nconsole.log(1);\n```\n紧跟代码块后的正文";
	const r = utils.moveCalloutBlock(doc, 0, 1);
	assert.ok(r);
	assert.ok(r.content.includes("> 答\n\n紧跟代码块后的正文"), r.content);
	assert.strictEqual(r.content.split("\n")[r.newStartLine].startsWith("> [!glossnote]"), true);
});
check("moveCalloutBlock 上移越过紧贴正文的代码块补空行", () => {
	const doc = "紧贴代码块前的正文\n```js\nconsole.log(1);\n```\n\n> [!glossnote]- AI问答 · 12-27 10:00\n> 答";
	const r = utils.moveCalloutBlock(doc, 5, -1);
	assert.ok(r);
	assert.ok(r.content.includes("紧贴代码块前的正文\n\n> [!glossnote]"), r.content);
	assert.strictEqual(r.content.split("\n")[r.newStartLine].startsWith("> [!glossnote]"), true);
});
check("locateSelectionLine 跳过整个旧批注块正文", () => {
	const lines = [
		"梯度下降是优化方法。", "",
		"> [!glossnote]- AI问答 · 12-27 10:00", "> *选区：学习率*", ">",
		"> **问：** 学习率影响什么？", ">", "> 它影响梯度下降的步长。",
	];
	assert.strictEqual(utils.locateSelectionLine(lines, "梯度下降"), 0);
	// 普通引用块不是批注，其正文仍参与候选（两处不同段 -> 歧义 null）
	const lines2 = ["梯度下降是优化方法。", "", "> 引用里也提梯度下降。"];
	assert.strictEqual(utils.locateSelectionLine(lines2, "梯度下降"), null);
});
check("resolveAnchor 全文回退按位移重算选区行", () => {
	const orig = ["L0", "L1", "L2", "L3", "L4", "L5"];
	const edited = ["ADDED", ...orig].join("\n");
	const anchor = { paragraphText: orig.join("\n"), paragraphEndLine: 5, selectionLine: 1 };
	const out = utils.insertAtPosition(edited, "> [!glossnote]- x", "line", anchor);
	assert.ok(out.includes("L1\n\n> [!glossnote]- x"), out);
	assert.ok(utils.describePinPosition(edited, "line", anchor).includes("after line 3"));
	// 上方删行（位移 -1）同样重算
	const edited2 = ["X", ...orig].join("\n");
	const anchor2 = { paragraphText: orig.join("\n"), paragraphEndLine: 6, selectionLine: 2 };
	assert.ok(utils.insertAtPosition(edited2, "> [!glossnote]- x", "line", anchor2).includes("L1\n\n> [!glossnote]- x"));
});

// 常驻面板：同一选区重复触发不换对话、未钉回轮次判断
check("sameSelectionContext 同选区/异选区/null", () => {
	const a = { selectedText: "RoPE", paragraph: "RoPE 是位置编码。", headingPath: ["原理"], filePath: "a.md", paragraphEndLine: 3, selectionLine: 3 };
	// 行号漂移不算换选区
	assert.strictEqual(utils.sameSelectionContext(a, { ...a, paragraphEndLine: 9, selectionLine: 9 }), true);
	assert.strictEqual(utils.sameSelectionContext(a, { ...a, selectedText: "ALiBi" }), false);
	assert.strictEqual(utils.sameSelectionContext(a, { ...a, filePath: "b.md" }), false);
	assert.strictEqual(utils.sameSelectionContext(a, { ...a, paragraph: "另一段 RoPE。" }), false);
	assert.strictEqual(utils.sameSelectionContext(null, a), false);
	assert.strictEqual(utils.sameSelectionContext(a, null), false);
	assert.strictEqual(utils.sameSelectionContext(null, null), false);
});
check("hasUnsavedTurns 未钉回轮次", () => {
	assert.strictEqual(utils.hasUnsavedTurns(0, 0), false);
	assert.strictEqual(utils.hasUnsavedTurns(2, 0), true);
	assert.strictEqual(utils.hasUnsavedTurns(2, 2), false); // 全钉回，换选区不确认
	assert.strictEqual(utils.hasUnsavedTurns(3, 2), true); // 钉回后又追问一轮
});

// ---- PDF 划词问答（0.6.2）纯函数 ----
check("parsePageNumber 正整数才认，垃圾值/0/小数/超大一律 null", () => {
	assert.strictEqual(utils.parsePageNumber(3), 3);
	assert.strictEqual(utils.parsePageNumber("3"), 3);
	assert.strictEqual(utils.parsePageNumber(" 12 "), 12);
	assert.strictEqual(utils.parsePageNumber(0), null);
	assert.strictEqual(utils.parsePageNumber(-1), null);
	assert.strictEqual(utils.parsePageNumber(3.5), null);
	assert.strictEqual(utils.parsePageNumber("3.5"), null);
	assert.strictEqual(utils.parsePageNumber("3a"), null);
	assert.strictEqual(utils.parsePageNumber(""), null);
	assert.strictEqual(utils.parsePageNumber(null), null);
	assert.strictEqual(utils.parsePageNumber(undefined), null);
	assert.strictEqual(utils.parsePageNumber(100001), null);
});
check("companionNotePath 同目录同名 .md，大小写扩展名都换", () => {
	assert.strictEqual(utils.companionNotePath("papers/paper.pdf"), "papers/paper.md");
	assert.strictEqual(utils.companionNotePath("Paper.PDF"), "Paper.md");
	assert.strictEqual(utils.companionNotePath("a/b.c.pdf"), "a/b.c.md");
	assert.strictEqual(utils.isPdfPath("x.PDF"), true);
	assert.strictEqual(utils.isPdfPath("x.md"), false);
});
check("pdfCitation 带页码/未知页码退化/坏字符剥掉", () => {
	assert.strictEqual(utils.pdfCitation("papers/paper.pdf", 3), "[[papers/paper.pdf#page=3]]");
	assert.strictEqual(utils.pdfCitation("papers/paper.pdf", null), "[[papers/paper.pdf]]");
	assert.strictEqual(utils.pdfCitation("papers/paper.pdf", 0), "[[papers/paper.pdf]]");
	assert.strictEqual(utils.pdfCitation("a|b.pdf", 2), "[[ab.pdf#page=2]]");
});
check("parsePdfCitation 认页引用/别名/无页码，非 PDF 不认", () => {
	assert.deepStrictEqual(utils.parsePdfCitation("[[papers/paper.pdf#page=3]]"), { pdfPath: "papers/paper.pdf", page: 3 });
	assert.deepStrictEqual(utils.parsePdfCitation("见 [[paper.pdf#page=12|第12页]]"), { pdfPath: "paper.pdf", page: 12 });
	assert.deepStrictEqual(utils.parsePdfCitation("[[paper.pdf]]"), { pdfPath: "paper.pdf", page: null });
	assert.strictEqual(utils.parsePdfCitation("[[note.md#标题]]"), null);
	assert.strictEqual(utils.parsePdfCitation("没有链接"), null);
	// 往返：citation 生成后能解析回来
	assert.deepStrictEqual(
		utils.parsePdfCitation(utils.pdfCitation("papers/论文.pdf", 7)),
		{ pdfPath: "papers/论文.pdf", page: 7 }
	);
});
check("makePdfContext 伴随笔记为钉回目标、来源带页码、段落退化为选区", () => {
	const ctx = utils.makePdfContext("  RoPE 旋转  ", "papers/paper.pdf", 3);
	assert.strictEqual(ctx.selectedText, "RoPE 旋转");
	assert.strictEqual(ctx.paragraph, "RoPE 旋转");
	assert.strictEqual(ctx.filePath, "papers/paper.md");
	assert.deepStrictEqual(ctx.pdfSource, { pdfPath: "papers/paper.pdf", page: 3 });
	assert.deepStrictEqual(ctx.headingPath, ["paper.pdf · p.3"]);
	const noPage = utils.makePdfContext("x", "paper.pdf", null);
	assert.deepStrictEqual(noPage.headingPath, ["paper.pdf"]);
	assert.strictEqual(noPage.pdfSource.page, null);
});
check("sameSelectionContext PDF 同文不同页算换选区", () => {
	const a = utils.makePdfContext("RoPE", "paper.pdf", 3);
	assert.strictEqual(utils.sameSelectionContext(a, utils.makePdfContext("RoPE", "paper.pdf", 3)), true);
	assert.strictEqual(utils.sameSelectionContext(a, utils.makePdfContext("RoPE", "paper.pdf", 4)), false);
	assert.strictEqual(utils.sameSelectionContext(a, { ...a, pdfSource: undefined }), false);
});
check("buildFirstUserMessage PDF 来源带文件名+页码（中英），不假装段落", () => {
	const en = utils.buildFirstUserMessage({
		selectedText: "RoPE", paragraph: "RoPE", headingPath: ["paper.pdf · p.3"],
		question: "why?", pdfSource: { pdfPath: "papers/paper.pdf", page: 3 },
	});
	assert.ok(en.includes("[PDF source] papers/paper.pdf · page 3"), en);
	assert.ok(!en.includes("[Section]"), en);
	const zh = utils.buildFirstUserMessage({
		selectedText: "RoPE", paragraph: "RoPE", headingPath: [],
		question: "为什么？", pdfSource: { pdfPath: "paper.pdf", page: null }, locale: "zh",
	});
	assert.ok(zh.includes("【PDF 来源】paper.pdf · 页码未知"), zh);
});
check("sanitizePersistedSession PDF 会话往返与坏 pdfSource 丢弃", () => {
	const ctx = utils.makePdfContext("RoPE", "papers/paper.pdf", 3);
	const good = utils.sanitizePersistedSession({
		version: 1, ctx, turns: [], pinnedTurns: 0,
		includeFullNote: false, draft: "", firstUserContent: null, savedAt: 1,
	});
	assert.deepStrictEqual(good.ctx.pdfSource, { pdfPath: "papers/paper.pdf", page: 3 });
	assert.strictEqual(good.ctx.filePath, "papers/paper.md");
	for (const bad of [
		{ pdfPath: "x.md", page: 1 },
		{ pdfPath: "x.pdf", page: 0 },
		{ pdfPath: "x.pdf", page: "3" },
		{ pdfPath: "", page: null },
		"paper.pdf",
	]) {
		assert.strictEqual(utils.sanitizePersistedSession({
			version: 1, ctx: { ...ctx, pdfSource: bad }, turns: [], pinnedTurns: 0,
			includeFullNote: false, draft: "", firstUserContent: null, savedAt: 1,
		}), null, JSON.stringify(bad));
	}
});


// ---- 0.6.3：多片段上下文 ----
const fragMd = (text, extra = {}) => ({
	text, paragraph: text, headingPath: ["原理"], filePath: "notes/a.md", ...extra,
});
check("addFragment 加入/去重（主选区+列表+空白归一）/不同来源不合并", () => {
	const primary = fragMd("RoPE");
	let r = utils.addFragment([], fragMd("注意力"), primary);
	assert.strictEqual(r.status, "added");
	assert.strictEqual(r.list.length, 1);
	// 与主选区重复（空白差异也算）
	assert.strictEqual(utils.addFragment(r.list, fragMd(" RoPE "), primary).status, "duplicate");
	// 与已有片段重复
	assert.strictEqual(utils.addFragment(r.list, fragMd("注意力"), primary).status, "duplicate");
	// 同文不同文件 = 不同片段
	r = utils.addFragment(r.list, fragMd("注意力", { filePath: "notes/b.md" }), primary);
	assert.strictEqual(r.status, "added");
	assert.strictEqual(r.list.length, 2);
	// PDF 同文不同页不合并，同页重复
	const pdfFrag = (page) => ({
		text: "公式", paragraph: "公式", headingPath: [],
		filePath: "paper.md", pdfSource: { pdfPath: "paper.pdf", page },
	});
	r = utils.addFragment([], pdfFrag(3), primary);
	assert.strictEqual(utils.addFragment(r.list, pdfFrag(3), primary).status, "duplicate");
	assert.strictEqual(utils.addFragment(r.list, pdfFrag(4), primary).status, "added");
	// 空文本拒绝；入参列表不被修改
	const before = [...r.list];
	assert.strictEqual(utils.addFragment(r.list, fragMd("   "), primary).status, "empty");
	assert.deepStrictEqual(r.list, before);
});
check("addFragment 个数/总字符上限明示拒绝，不截断", () => {
	let list = [];
	for (let i = 0; i < utils.MAX_CONTEXT_FRAGMENTS; i++) {
		list = utils.addFragment(list, fragMd(`片段${i}`)).list;
	}
	assert.strictEqual(list.length, utils.MAX_CONTEXT_FRAGMENTS);
	assert.strictEqual(utils.addFragment(list, fragMd("多一个")).status, "full-count");
	const big = fragMd("x".repeat(utils.MAX_FRAGMENT_TOTAL_CHARS + 1));
	assert.strictEqual(utils.addFragment([], big).status, "full-chars");
	// 段落与选区不同计入总字符：选区小但段落超限也拒绝
	const bigPara = { ...fragMd("短"), paragraph: "y".repeat(utils.MAX_FRAGMENT_TOTAL_CHARS) };
	assert.strictEqual(utils.addFragment([], bigPara).status, "full-chars");
	// 恰好等于上限可加入
	const exact = fragMd("z".repeat(utils.MAX_FRAGMENT_TOTAL_CHARS));
	assert.strictEqual(utils.addFragment([], exact).status, "added");
});
check("fragmentChars/totalFragmentChars：段落重复不双计", () => {
	assert.strictEqual(utils.fragmentChars(fragMd("abc")), 3);
	assert.strictEqual(utils.fragmentChars({ ...fragMd("abc"), paragraph: "abc 所在段落" }), 3 + 8);
	assert.strictEqual(utils.totalFragmentChars([fragMd("ab"), fragMd("cde")]), 5);
	assert.strictEqual(utils.totalFragmentChars([]), 0);
});
check("removeFragment 移除/越界原样", () => {
	const list = [fragMd("a"), fragMd("b"), fragMd("c")];
	assert.deepStrictEqual(utils.removeFragment(list, 1).map((f) => f.text), ["a", "c"]);
	assert.strictEqual(utils.removeFragment(list, 9), list);
	assert.strictEqual(utils.removeFragment(list, -1), list);
});
check("fragmentSourceLabel Markdown/PDF/无标题", () => {
	assert.strictEqual(utils.fragmentSourceLabel(fragMd("x")), "a.md · 原理");
	assert.strictEqual(
		utils.fragmentSourceLabel(fragMd("x", { headingPath: ["原理", "位置编码"] })),
		"a.md · 原理 > 位置编码"
	);
	assert.strictEqual(utils.fragmentSourceLabel(fragMd("x", { headingPath: [] })), "a.md");
	assert.strictEqual(
		utils.fragmentSourceLabel({
			text: "x", paragraph: "x", headingPath: [], filePath: "papers/paper.md",
			pdfSource: { pdfPath: "papers/paper.pdf", page: 3 },
		}),
		"paper.pdf · p.3"
	);
	assert.strictEqual(
		utils.fragmentSourceLabel({
			text: "x", paragraph: "x", headingPath: [], filePath: "paper.md",
			pdfSource: { pdfPath: "paper.pdf", page: null },
		}),
		"paper.pdf"
	);
});
check("fragmentFromContext 提取字段不带锚点，PDF 来源保留", () => {
	const ctx = {
		selectedText: " RoPE ", paragraph: "RoPE 段落", headingPath: ["原理"],
		filePath: "a.md", paragraphEndLine: 3, selectionLine: 3,
	};
	const f = utils.fragmentFromContext(ctx);
	assert.strictEqual(f.text, "RoPE");
	assert.strictEqual(f.paragraph, "RoPE 段落");
	assert.ok(!("paragraphEndLine" in f) && !("pdfSource" in f));
	const pf = utils.fragmentFromContext(utils.makePdfContext("公式", "paper.pdf", 5));
	assert.deepStrictEqual(pf.pdfSource, { pdfPath: "paper.pdf", page: 5 });
	assert.strictEqual(pf.filePath, "paper.md");
});
check("sanitizeFragments 坏条目逐条丢、去重与上限、非数组为空", () => {
	assert.deepStrictEqual(utils.sanitizeFragments(undefined), []);
	assert.deepStrictEqual(utils.sanitizeFragments("junk"), []);
	const out = utils.sanitizeFragments([
		fragMd("好片段"),
		{ text: 42, filePath: "a.md" },
		{ text: "无文件" },
		{ text: "  ", filePath: "a.md" },
		fragMd("好片段"), // 重复
		{ text: "坏PDF", filePath: "p.md", pdfSource: { pdfPath: "p.md", page: 1 } },
		{ text: "好PDF", filePath: "p.md", pdfSource: { pdfPath: "p.pdf", page: null } },
		null,
	]);
	assert.deepStrictEqual(out.map((f) => f.text), ["好片段", "好PDF"]);
	// 超个数上限只保留前 MAX 个
	const many = Array.from({ length: 20 }, (_, i) => fragMd(`片段${i}`));
	assert.strictEqual(utils.sanitizeFragments(many).length, utils.MAX_CONTEXT_FRAGMENTS);
});
check("buildFirstUserMessage 片段带来源标号（中英），段落不同才附，排在问题前", () => {
	const fragments = [
		{ text: "注意力", paragraph: "注意力所在段落", headingPath: ["原理"], filePath: "notes/a.md" },
		{ text: "公式", paragraph: "公式", headingPath: [], filePath: "paper.md", pdfSource: { pdfPath: "paper.pdf", page: 3 } },
	];
	const en = utils.buildFirstUserMessage({
		selectedText: "RoPE", paragraph: "RoPE", headingPath: [],
		question: "compare?", fragments,
	});
	assert.ok(en.includes("[Extra context fragment 1 · a.md · 原理]\n注意力"), en);
	assert.ok(en.includes("[Paragraph]\n注意力所在段落"), en);
	assert.ok(en.includes("[Extra context fragment 2 · paper.pdf · p.3]\n公式"), en);
	assert.ok(en.indexOf("fragment 2") < en.indexOf("[My question]"), en);
	const zh = utils.buildFirstUserMessage({
		selectedText: "RoPE", paragraph: "RoPE", headingPath: [],
		question: "对比？", fragments, locale: "zh",
	});
	assert.ok(zh.includes("【补充上下文片段 1 · a.md · 原理】\n注意力"), zh);
	// 无片段时与旧版一致（不出现片段段）
	const none = utils.buildFirstUserMessage({
		selectedText: "RoPE", paragraph: "RoPE", headingPath: [], question: "q",
	});
	assert.ok(!none.includes("fragment"), none);
});
check("会话片段持久化：旧会话无字段兼容、新会话往返、坏片段不丢会话", () => {
	const base = {
		version: 1,
		ctx: { selectedText: "RoPE", paragraph: "RoPE", headingPath: [], filePath: "a.md" },
		turns: [], pinnedTurns: 0, includeFullNote: false,
		draft: "", firstUserContent: null, savedAt: 1,
	};
	const old = utils.sanitizePersistedSession(base);
	assert.ok(!("fragments" in old), "旧会话往返不新增字段");
	const withFrags = utils.sanitizePersistedSession({
		...base,
		fragments: [fragMd("注意力"), { text: 1 }, fragMd("注意力")],
	});
	assert.strictEqual(withFrags.fragments.length, 1, "坏条目丢弃+去重，会话保留");
	assert.strictEqual(withFrags.ctx.selectedText, "RoPE");
	const roundTrip = utils.sanitizePersistedSession(
		JSON.parse(JSON.stringify(withFrags))
	);
	assert.deepStrictEqual(roundTrip.fragments, withFrags.fragments);
});
check("capPersistedSession 片段计入体量、超限先丢片段并计数", () => {
	const s = {
		version: 1,
		ctx: { selectedText: "RoPE", paragraph: "RoPE", headingPath: [], filePath: "a.md" },
		turns: [{ question: "q", answer: "a" }], pinnedTurns: 1,
		includeFullNote: false, draft: "草稿", firstUserContent: null, savedAt: 1,
		fragments: [fragMd("x".repeat(400)), fragMd("y".repeat(400))],
	};
	assert.ok(utils.persistedSessionChars(s) >= 800);
	const r = utils.capPersistedSession(s, 500);
	assert.ok(r.droppedFragments >= 1, "超限丢片段");
	assert.strictEqual(r.session.turns.length, 1, "已钉回轮次保留");
	assert.strictEqual(r.session.draft, "草稿", "片段先于草稿丢");
	const small = utils.capPersistedSession(s);
	assert.strictEqual(small.droppedFragments, 0);
	assert.strictEqual(small.session, s);
});

// ---- 第五轮评审回归（0.1.8）----
check("fenceRanges 跳过 frontmatter 块标量里的缩进围栏", () => {
	const lines = ["---", "desc: |", "  ```js", "  console.log(1);", "---", "", "## 真实章节", "", "真实正文。"];
	assert.deepStrictEqual(utils.fenceRanges(lines), []);
	assert.deepStrictEqual(utils.headingPath(lines, 8), ["真实章节"]);
	const p = utils.paragraphAt(lines, 8);
	assert.strictEqual(p.text, "真实正文。");
	const appended = utils.insertAtPosition(lines.join("\n"), "> [!glossnote]- x", "end", { paragraphText: p.text });
	assert.ok(!appended.includes("\n```\n"), "文末不能硬写多余闭围栏");
	// 属性区围栏与正文真代码块不错误配对
	const lines2 = ["---", "desc: |", "  ```js", "---", "", "## 节", "", "正文", "", "```js", "code", "```", "", "尾"];
	const ranges = utils.fenceRanges(lines2);
	assert.strictEqual(ranges.length, 1);
	assert.strictEqual(ranges[0].start, 9);
	assert.deepStrictEqual(utils.headingPath(lines2, 7), ["节"]);
});
check("locateSelectionLine 跨源码换行选区", () => {
	const lines = ["第一行包含选中", "文本并继续。", "", "别的段落"];
	assert.strictEqual(utils.locateSelectionLine(lines, "选中\n文本并继续。"), 0);
	assert.strictEqual(utils.locateSelectionLine(lines, "选中文本"), null); // 源码无此连续文本
	// 跨行且多段重复 -> 歧义 null
	const dup = ["甲选中", "文本乙", "", "甲选中", "文本乙"];
	assert.strictEqual(utils.locateSelectionLine(dup, "选中\n文本"), null);
	// Markdown 标记剥离：渲染选区无 ** 与链接语法
	const md = ["这是 **梯度下降** 的", "[原理](https://example.com) 说明。", "", "尾"];
	assert.strictEqual(utils.locateSelectionLine(md, "梯度下降 的\n原理 说明"), 0);
	// CRLF 拆行后同样可定位（调用方 normalizeEol 后 split）
	const crlf = utils.normalizeEol("第一行选中\r\n文本继续。\r\n").split("\n");
	assert.strictEqual(utils.locateSelectionLine(crlf, "选中\n文本继续"), 0);
});
check("Setext 标题：headingPath/sectionEnd/move 不跨", () => {
	const lines = ["# H1", "para1", "> [!glossnote]- AI", "> q", "", "小节B", "---", "paraB"];
	assert.deepStrictEqual(utils.headingPath(lines, 7), ["H1", "小节B"]);
	assert.strictEqual(utils.moveCalloutBlock(lines.join("\n"), 2, 1), null);
	const lines2 = ["# H1", "小节A", "---", "paraA", "", "## 小节B", "paraB"];
	const sec = utils.sectionEnd(lines2, 3);
	assert.strictEqual(sec.sectionTitle, "小节A");
	assert.strictEqual(sec.insertAfterLine, 3);
	const h1 = ["大标题", "===", "", "正文"];
	assert.deepStrictEqual(utils.headingPath(h1, 3), ["大标题"]);
	// --- 分隔线（上一行空）不是 Setext
	const hr = ["段落", "", "---", "", "正文"];
	assert.deepStrictEqual(utils.headingPath(hr, 4), []);
	// frontmatter 闭合 --- 不误判 Setext
	assert.deepStrictEqual(utils.headingPath(fmDoc.split("\n"), 5), []);
});
check("safeInsertLine 引用块/用户 Callout 不劈开", () => {
	const content = "> 引用第一行\n> 引用第二行\n\n普通段落";
	const out = utils.insertAtPosition(content, "> [!glossnote]- AI\n> q", "line",
		{ paragraphText: "> 引用第一行\n> 引用第二行", paragraphEndLine: 1, selectionLine: 0 });
	assert.ok(out.includes("> 引用第二行\n\n> [!glossnote]- AI\n> q\n\n普通段落"), out);
	const callout = "> [!warning] 标题\n> 内容行\n\n正文";
	const out2 = utils.insertAtPosition(callout, "> [!glossnote]- AI\n> q", "line",
		{ paragraphText: "> [!warning] 标题\n> 内容行", paragraphEndLine: 1, selectionLine: 0 });
	assert.ok(out2.includes("> 内容行\n\n> [!glossnote]- AI"), out2);
});
check("空笔记文末追加无前导空行", () => {
	assert.strictEqual(
		utils.insertAtPosition("", "> [!glossnote]- x", "end", { paragraphText: "" }),
		"> [!glossnote]- x\n"
	);
	assert.strictEqual(
		utils.insertAtPosition("\n\n", "> [!glossnote]- x", "end", { paragraphText: "" }),
		"> [!glossnote]- x\n"
	);
	const crlf = utils.insertAtPosition("\r\n", "> [!glossnote]- x", "end", { paragraphText: "" });
	assert.strictEqual(crlf, "> [!glossnote]- x\r\n");
});

check("Setext 列表项+--- 不是标题（列表+分隔线）", () => {
	assert.strictEqual(utils.parseSetextHeading(["- item", "---"], 0), null);
	assert.strictEqual(utils.parseSetextHeading(["1. item", "---"], 0), null);
	assert.deepStrictEqual(utils.headingPath(["- item", "---", "正文"], 2), []);
	assert.ok(utils.parseSetextHeading(["小节", "---"], 0));
});
check("长笔记 paragraphAt/locate 不再 O(n²)（第七轮性能）", () => {
	const lines = Array.from({ length: 6000 }, (_, i) => `第${i}行 普通正文内容`);
	let t = performance.now();
	assert.strictEqual(utils.paragraphAt(lines, 3000).start, 0);
	assert.ok(performance.now() - t < 500, "paragraphAt 6000 行应远低于旧版 ~533ms");
	const paras = [];
	for (let i = 0; i < 2000; i++) paras.push(`第${i}段 模型 是一种结构`, "");
	t = performance.now();
	assert.strictEqual(utils.locateSelectionLine(paras, "模型"), null);
	assert.ok(performance.now() - t < 500, "locate 2000 段应远低于旧版 ~241ms 且短路");
	// 同段重复词仍算唯一
	assert.strictEqual(utils.locateSelectionLine(["模型与模型", "", "别段"], "模型"), 0);
});
// 0.2.1 callout 改名：旧 [!ai] 带本插件标题仍认，通用 [!ai] 不碰
check("旧版 [!ai] AI问答 批注仍可移动/反查排除", () => {
	const doc = "段落一\n\n> [!ai]- AI问答 · 12-27 17:33\n> *选区：梯度*\n> 梯度答案\n\n段落二";
	const r = utils.moveCalloutBlock(doc, 2, 1);
	assert.ok(r && r.content.includes("段落二\n\n> [!ai]- AI问答"));
	assert.strictEqual(utils.isGlossNoteCalloutTitle("> [!ai]- AI问答 · 12-27 17:33"), true);
	const lines = doc.split("\n").concat(["", "正文讲梯度。"]);
	assert.strictEqual(utils.locateSelectionLine(lines, "梯度"), 8);
});
check("通用 [!ai] 不移动、不排除反查", () => {
	const doc = "段落一\n\n> [!ai] 别人的批注\n> 梯度内容\n\n段落二";
	assert.strictEqual(utils.moveCalloutBlock(doc, 2, 1), null);
	assert.strictEqual(utils.isGlossNoteCalloutTitle("> [!ai] 别人的批注"), false);
	assert.strictEqual(utils.calloutBlockAt(doc.split("\n"), 3), null);
	// 通用 [!ai] 正文参与候选：与正文同词构成歧义而非被排除
	const lines = doc.split("\n").concat(["", "正文讲梯度内容。"]);
	assert.strictEqual(utils.locateSelectionLine(lines, "梯度内容"), null);
});
check("新版 [!glossnote] 任意标题可移动", () => {
	const doc = "段落一\n\n> [!glossnote]- AI问答 · 12-27 17:33\n> 答\n\n段落二";
	const r = utils.moveCalloutBlock(doc, 2, 1);
	assert.ok(r && r.content.includes("段落二\n\n> [!glossnote]"));
});

// ---- 0.3.0 会话持久化 + 从已钉回批注续问 ----
check("parseCallout 往返：formatCallout -> parse 单轮", () => {
	const md = utils.formatCallout(
		"RoPE",
		[{ question: "为什么用旋转？", answer: "第一行\n\n第二段。" }],
		"12-27 17:33"
	);
	assert.deepStrictEqual(utils.parseCallout(md), {
		selectedText: "RoPE",
		turns: [{ question: "为什么用旋转？", answer: "第一行\n\n第二段。" }],
	});
});
check("parseCallout 往返：多轮 + 回答含代码块（块内问标记不误拆）", () => {
	const answer1 = "看例子：\n\n```md\n**问：** 这是代码里的假问题\n> 引用行\n```\n\n就这样。";
	const turns = [
		{ question: "q1", answer: answer1 },
		{ question: "q2 追问", answer: "a2\n- 列表\n- 两项" },
	];
	const md = utils.formatCallout("梯度下降", turns, "12-27 18:00");
	const parsed = utils.parseCallout(md);
	assert.strictEqual(parsed.selectedText, "梯度下降");
	assert.deepStrictEqual(parsed.turns, turns);
});
check("parseCallout 往返：多行问题 + 嵌套引用回答", () => {
	const turns = [{ question: "第一行问题\n第二行补充", answer: "> 引用的话\n\n我的解释。" }];
	const md = utils.formatCallout("选区词", turns, "12-27 18:01");
	assert.deepStrictEqual(utils.parseCallout(md).turns, turns);
});
check("parseCallout 往返：问题含空行不把后半段误当回答（0.6.5）", () => {
	const turns = [{ question: "解释 A\n\n再举例", answer: "真正的回答。" }];
	const md = utils.formatCallout("选区词", turns, "12-28 17:00", "zh");
	assert.deepStrictEqual(utils.parseCallout(md).turns, [
		{ question: "解释 A\n再举例", answer: "真正的回答。" },
	]);
});
check("parseCallout 旧版 [!ai] 与 CRLF、无选区行", () => {
	const legacy = "> [!ai]- AI问答 · 12-27 17:33\r\n> *选区：动量*\r\n>\r\n> **问：** q\r\n>\r\n> a";
	assert.deepStrictEqual(utils.parseCallout(legacy), {
		selectedText: "动量",
		turns: [{ question: "q", answer: "a" }],
	});
	const noSel = "> [!glossnote]- AI问答 · 12-27 17:33\n>\n> **问：** q\n>\n> a";
	assert.deepStrictEqual(utils.parseCallout(noSel), {
		selectedText: "",
		turns: [{ question: "q", answer: "a" }],
	});
});
check("parseCallout 非自家/无完整问答返回 null", () => {
	assert.strictEqual(utils.parseCallout("> [!ai] 别人的\n> **问：** q\n>\n> a"), null);
	assert.strictEqual(utils.parseCallout("普通段落\n\n**问：** q"), null);
	assert.strictEqual(utils.parseCallout("> [!glossnote]- AI问答 · 12-27 17:33\n> *选区：x*"), null);
	// 只有问题没有回答：不算完整轮次
	assert.strictEqual(
		utils.parseCallout("> [!glossnote]- AI问答 · 12-27 17:33\n> *选区：x*\n>\n> **问：** q"),
		null
	);
});
check("parseCallout 选区含星号、长围栏内假标记", () => {
	const md = utils.formatCallout("a * b", [{ question: "q", answer: "````\n```\n**问：** 假\n```\n````\n\n真回答" }], "12-27 18:02");
	const parsed = utils.parseCallout(md);
	assert.strictEqual(parsed.selectedText, "a * b");
	assert.strictEqual(parsed.turns.length, 1);
	assert.ok(parsed.turns[0].answer.endsWith("真回答"));
});

const sessionFixture = {
	version: 1,
	ctx: { selectedText: "RoPE", paragraph: "RoPE 是位置编码。", headingPath: ["原理"], filePath: "a.md", paragraphEndLine: 3, selectionLine: 3 },
	turns: [{ question: "q", answer: "a" }],
	pinnedTurns: 1,
	includeFullNote: true,
	draft: "草稿",
	firstUserContent: "首轮原文",
	savedAt: 123,
};
check("sanitizePersistedSession 合法/夹 pinnedTurns/损坏丢弃", () => {
	assert.deepStrictEqual(utils.sanitizePersistedSession(sessionFixture), sessionFixture);
	assert.strictEqual(
		utils.sanitizePersistedSession({ ...sessionFixture, pinnedTurns: 99 }).pinnedTurns, 1);
	assert.strictEqual(
		utils.sanitizePersistedSession({ ...sessionFixture, pinnedTurns: -2 }).pinnedTurns, 0);
	assert.strictEqual(utils.sanitizePersistedSession(null), null);
	assert.strictEqual(utils.sanitizePersistedSession({ ...sessionFixture, version: 2 }), null);
	assert.strictEqual(utils.sanitizePersistedSession({ ...sessionFixture, ctx: { selectedText: 1 } }), null);
	assert.strictEqual(utils.sanitizePersistedSession({ ...sessionFixture, turns: [{ question: "q" }] }), null);
	// 可选字段损坏不丢整个会话
	const soft = utils.sanitizePersistedSession({ ...sessionFixture, draft: 42, firstUserContent: 42 });
	assert.strictEqual(soft.draft, "");
	assert.strictEqual(soft.firstUserContent, null);
});
check("split/mergePersistedData：设置与会话互不覆盖，旧格式兼容", () => {
	const defaults = { baseUrl: "https://api.deepseek.com", apiKey: "", model: "deepseek-chat", temperature: 0.7 };
	// 旧版 data.json：只有设置
	const old = utils.splitPersistedData({ ...defaults, apiKey: "sk-x" }, defaults);
	assert.strictEqual(old.settings.apiKey, "sk-x");
	assert.strictEqual(old.session, null);
	// 新版：session 独立键，不混进设置
	const merged = utils.mergePersistedData({ ...defaults, apiKey: "sk-x" }, sessionFixture);
	const split = utils.splitPersistedData(merged, defaults);
	assert.strictEqual(split.settings.apiKey, "sk-x");
	assert.ok(!("session" in split.settings));
	assert.deepStrictEqual(split.session, sessionFixture);
	// 保存会话不丢 Key、保存设置不丢会话：同一 merged 形状双向验证
	const merged2 = utils.mergePersistedData(split.settings, null);
	assert.strictEqual(merged2.apiKey, "sk-x");
	assert.strictEqual(merged2.session, null); // 显式清空
	// 设置对象混入 session 键时以参数为准剥掉
	const merged3 = utils.mergePersistedData({ ...defaults, session: "junk" }, sessionFixture);
	assert.deepStrictEqual(merged3.session, sessionFixture);
	// 类型损坏的设置值回退默认，不带崩
	const bad = utils.splitPersistedData({ apiKey: 42, temperature: "hot", session: sessionFixture }, defaults);
	assert.strictEqual(bad.settings.apiKey, "");
	assert.strictEqual(bad.settings.temperature, 0.7);
	assert.deepStrictEqual(bad.session, sessionFixture);
});

// ---- 0.3.1：reasoning_content / 模型列表 / 成本估算与裁剪 ----
check("parseSseChunk reasoning_content 与正文分开收集", () => {
	const chunk =
		'data: {"choices":[{"delta":{"reasoning_content":"先想","content":""}}]}\n' +
		'data: {"choices":[{"delta":{"reasoning_content":"一下","content":"答"}}]}\n' +
		'data: {"choices":[{"delta":{"reasoning_content":42,"content":"案"}}]}\n' +
		"data: [DONE]\n";
	const r = utils.parseSseChunk(chunk);
	assert.deepStrictEqual(r.reasoningDeltas, ["先想", "一下"]);
	assert.deepStrictEqual(r.deltas, ["答", "案"]); // 思考不混进正文
	assert.strictEqual(r.done, true);
	// 无思考字段的普通流：reasoningDeltas 为空数组
	const plain = utils.parseSseChunk('data: {"choices":[{"delta":{"content":"x"}}]}\n');
	assert.deepStrictEqual(plain.reasoningDeltas, []);
});
check("parseModelsResponse 去重保序/异常抛错/空列表", () => {
	assert.deepStrictEqual(
		utils.parseModelsResponse({ data: [{ id: "a" }, { id: "b" }, { id: "a" }, { id: "" }, {}] }),
		["a", "b"]
	);
	assert.deepStrictEqual(utils.parseModelsResponse({ data: [] }), []);
	assert.throws(() => utils.parseModelsResponse({ error: { message: "bad key" } }), /bad key/);
	assert.throws(() => utils.parseModelsResponse({}), /data/);
	assert.throws(() => utils.parseModelsResponse(null), /JSON/);
	assert.throws(() => utils.parseModelsResponse([{ id: "a" }]), /JSON/);
});
check("estimateTokens/formatCount 估算口径", () => {
	assert.strictEqual(utils.estimateTokens(""), 0);
	assert.strictEqual(utils.estimateTokens("ab"), 1);
	assert.strictEqual(utils.estimateTokens("abc"), 2); // ceil(3/2)
	assert.strictEqual(utils.estimateTokens("中".repeat(3000)), 1500);
	assert.strictEqual(utils.formatCount(1234567), "1,234,567");
	assert.strictEqual(utils.formatCount(42), "42");
	assert.strictEqual(utils.HISTORY_TOKEN_THRESHOLD, 30000);
});
check("estimateHistoryTokens 首轮按 firstUserContent 算", () => {
	const turns = [
		{ question: "q1", answer: "a".repeat(100) },
		{ question: "q2", answer: "b".repeat(100) },
	];
	// 首轮 user 用缓存原文（200 字符→100）而非问题本身
	assert.strictEqual(
		utils.estimateHistoryTokens(turns, "x".repeat(200)),
		100 + 50 + 1 + 50
	);
	assert.strictEqual(utils.estimateHistoryTokens([], null), 0);
});
const msg = (role, n) => ({ role, content: "x".repeat(n) });
check("trimMessagesForSend 未超阈值不裁", () => {
	const messages = [msg("system", 10), msg("user", 10), msg("assistant", 10), msg("user", 10)];
	const r = utils.trimMessagesForSend(messages, 1000);
	assert.strictEqual(r.trimmedTurns, 0);
	assert.strictEqual(r.overThreshold, false);
	assert.deepStrictEqual(r.messages, messages);
});
check("trimMessagesForSend 超阈值保留首轮+最近轮次，整轮裁中间", () => {
	// 每轮问答各 200 字符=100 tokens，一轮 200；system/本轮各 5
	const pair = () => [msg("user", 200), msg("assistant", 200)];
	const messages = [msg("system", 10), ...pair(), ...pair(), ...pair(), ...pair(), msg("user", 10)];
	// 总估算 5+200*4+5=810，阈值 450：首轮+最近一轮=410 塞得下，再加一轮超
	const r = utils.trimMessagesForSend(messages, 450);
	assert.strictEqual(r.overThreshold, true);
	assert.strictEqual(r.trimmedTurns, 2);
	assert.strictEqual(r.messages.length, 2 + 2 + 2); // system+首轮+最近一轮+本轮
	assert.strictEqual(r.messages[1], messages[1]); // 首轮原文
	assert.strictEqual(r.messages[3], messages[7]); // 最近一轮
	assert.strictEqual(r.messages.at(-1), messages.at(-1)); // 本轮问题
	assert.ok(r.sentTokens <= 450);
	// 角色交替不乱
	assert.deepStrictEqual(
		r.messages.map((m) => m.role),
		["system", "user", "assistant", "user", "assistant", "user"]
	);
	// 原数组不动（面板历史完整保留）
	assert.strictEqual(messages.length, 10);
});
check("trimMessagesForSend 最近一轮强制保留/无可裁明示超阈值", () => {
	// 只有首轮+最近一轮且超阈值：无中间轮次可裁，trimmedTurns=0 但 overThreshold
	const two = [msg("system", 10), msg("user", 4000), msg("assistant", 4000), msg("user", 4000), msg("assistant", 4000), msg("user", 10)];
	const r2 = utils.trimMessagesForSend(two, 100);
	assert.strictEqual(r2.trimmedTurns, 0);
	assert.strictEqual(r2.overThreshold, true);
	assert.deepStrictEqual(r2.messages, two);
	// 最近一轮本身巨大：仍保留它，中间轮次全裁
	const huge = [msg("system", 10), msg("user", 20), msg("assistant", 20), msg("user", 20), msg("assistant", 20), msg("user", 4000), msg("assistant", 4000), msg("user", 10)];
	const r3 = utils.trimMessagesForSend(huge, 100);
	assert.strictEqual(r3.trimmedTurns, 1);
	assert.strictEqual(r3.messages[3], huge[5]); // 最近一轮在
	assert.ok(r3.sentTokens > 100); // 超了但明示（overThreshold + trimmedTurns）
	// 结构对不上（无 system）不裁、不崩
	const weird = [msg("user", 4000), msg("assistant", 4000), msg("user", 10)];
	const r4 = utils.trimMessagesForSend(weird, 100);
	assert.strictEqual(r4.trimmedTurns, 0);
	assert.strictEqual(r4.overThreshold, true);
});


// ---- 0.3.2：多模型配置迁移与操作（profiles.ts 纯函数） ----
const profilesOutfile = path.join(here, ".profiles.bundle.mjs");
await esbuild.build({
	entryPoints: [path.join(here, "..", "src", "profiles.ts")],
	bundle: true,
	format: "esm",
	platform: "node",
	outfile: profilesOutfile,
});
const profiles = await import(profilesOutfile);
const FALLBACK = {
	baseUrl: "https://api.deepseek.com",
	apiKey: "",
	model: "deepseek-chat",
	systemPrompt: "默认提示词",
	temperature: 0.7,
};

check("迁移旧扁平：字段/Key 原样变成一套配置，session 保留", () => {
	const raw = {
		baseUrl: "https://api.deepseek.com",
		apiKey: "sk-keep-me",
		model: "deepseek-reasoner",
		systemPrompt: "我的提示词",
		temperature: 0.3,
		session: sessionFixture,
	};
	const r = profiles.migratePersistedData(raw, FALLBACK);
	assert.strictEqual(r.source, "flat");
	assert.strictEqual(r.migrated, true);
	assert.strictEqual(r.settings.profiles.length, 1);
	assert.deepStrictEqual(r.settings.profiles[0], {
		id: "default",
		name: "DeepSeek",
		baseUrl: "https://api.deepseek.com",
		apiKey: "sk-keep-me",
		model: "deepseek-reasoner",
		systemPrompt: "我的提示词",
		temperature: 0.3,
	});
	assert.strictEqual(r.settings.activeProfileId, "default");
	assert.deepStrictEqual(r.session, sessionFixture);
	// 迁移结果写回再读：形状归一、不再触发迁移，Key/session 不丢
	const written = utils.mergePersistedData(r.settings, r.session);
	assert.ok(!("apiKey" in written), "旧扁平 Key 不应残留在顶层");
	const again = profiles.migratePersistedData(written, FALLBACK);
	assert.strictEqual(again.source, "profiles");
	assert.strictEqual(again.migrated, false);
	assert.strictEqual(again.settings.profiles[0].apiKey, "sk-keep-me");
	assert.deepStrictEqual(again.session, sessionFixture);
});

check("迁移旧扁平：本地地址猜名 Ollama，缺字段回退默认，Key 不借用", () => {
	const r = profiles.migrateProfileSettings(
		{ baseUrl: "http://localhost:11434/v1", model: "qwen3:8b" },
		FALLBACK
	);
	assert.strictEqual(r.settings.profiles[0].name, "Local Ollama");
	assert.strictEqual(r.settings.profiles[0].apiKey, "");
	assert.strictEqual(r.settings.profiles[0].systemPrompt, "默认提示词");
	assert.strictEqual(r.settings.profiles[0].temperature, 0.7);
	const custom = profiles.migrateProfileSettings(
		{ baseUrl: "https://example.com/v1", apiKey: "sk-x" },
		FALLBACK
	);
	assert.strictEqual(custom.settings.profiles[0].name, "Default");
	assert.strictEqual(custom.settings.profiles[0].apiKey, "sk-x");
});

check("迁移已是新版：多配置原样保留，不触发写回", () => {
	const raw = {
		profiles: [
			{ id: "default", name: "DeepSeek", baseUrl: "https://api.deepseek.com", apiKey: "sk-a", model: "deepseek-chat", systemPrompt: "p1", temperature: 0.7 },
			{ id: "profile-2", name: "本地 Ollama", baseUrl: "http://localhost:11434/v1", apiKey: "", model: "qwen3:8b", systemPrompt: "p2", temperature: 0.5 },
		],
		activeProfileId: "profile-2",
		templates: [],
		session: null,
	};
	const r = profiles.migratePersistedData(raw, FALLBACK);
	assert.strictEqual(r.source, "profiles");
	assert.strictEqual(r.migrated, false);
	assert.deepStrictEqual(r.settings.profiles, raw.profiles);
	assert.strictEqual(r.settings.activeProfileId, "profile-2");
	assert.strictEqual(r.session, null);
});

check("迁移损坏数据：逐字段修复不丢 Key，整体损坏回退默认", () => {
	// profiles 里混坏条目/缺 id/重复 id/空名/坏温度/active 指向不存在
	const r = profiles.migrateProfileSettings(
		{
			profiles: [
				"junk",
				{ name: "", baseUrl: "https://a.example", apiKey: "sk-1", model: "m1", systemPrompt: "p", temperature: 99 },
				{ id: "profile-2", name: "乙", baseUrl: 42, apiKey: "sk-2", model: "m2", systemPrompt: "p", temperature: "hot" },
				{ id: "profile-2", name: "丙", baseUrl: "https://c.example", apiKey: "sk-3", model: "m3", systemPrompt: "p", temperature: 0.1 },
			],
			activeProfileId: "不存在",
		},
		FALLBACK
	);
	assert.strictEqual(r.migrated, true);
	assert.strictEqual(r.settings.profiles.length, 3);
	assert.deepStrictEqual(
		r.settings.profiles.map((p) => p.apiKey),
		["sk-1", "sk-2", "sk-3"],
		"修复过程每个 Key 都保住"
	);
	assert.strictEqual(new Set(r.settings.profiles.map((p) => p.id)).size, 3, "id 去重");
	assert.strictEqual(r.settings.profiles[0].name, "Untitled profile");
	assert.strictEqual(r.settings.profiles[0].temperature, 2, "温度夹到上限");
	assert.strictEqual(r.settings.profiles[1].baseUrl, FALLBACK.baseUrl, "坏地址回退默认");
	assert.strictEqual(r.settings.profiles[1].temperature, 0.7, "坏温度回退默认");
	assert.strictEqual(r.settings.activeProfileId, r.settings.profiles[0].id);
	// profiles 全坏但有旧扁平：走扁平恢复，Key 保住
	const recover = profiles.migrateProfileSettings(
		{ profiles: [42, null], baseUrl: "https://api.deepseek.com", apiKey: "sk-old", model: "deepseek-chat" },
		FALLBACK
	);
	assert.strictEqual(recover.source, "flat");
	assert.strictEqual(recover.settings.profiles[0].apiKey, "sk-old");
	// 新旧并存：profiles 胜出，旧扁平标记为需写回清理
	const both = profiles.migrateProfileSettings(
		{
			profiles: [{ id: "default", name: "DeepSeek", baseUrl: "https://api.deepseek.com", apiKey: "sk-new", model: "deepseek-chat", systemPrompt: "p", temperature: 0.7 }],
			activeProfileId: "default",
			apiKey: "sk-stale-flat",
		},
		FALLBACK
	);
	assert.strictEqual(both.settings.profiles[0].apiKey, "sk-new");
	assert.strictEqual(both.migrated, true, "残留旧扁平 Key 必须写回清掉");
	// 整体损坏/全新：回退默认，不主动写回覆盖原文件
	for (const raw of [null, undefined, "junk", 42, [1, 2], {}]) {
		const d = profiles.migrateProfileSettings(raw, FALLBACK);
		assert.strictEqual(d.source, "default");
		assert.strictEqual(d.migrated, false);
		assert.strictEqual(d.settings.profiles.length, 1);
		assert.strictEqual(d.settings.profiles[0].apiKey, "");
	}
	// profiles 空数组：归一为默认一套并写回
	const empty = profiles.migrateProfileSettings({ profiles: [] }, FALLBACK);
	assert.strictEqual(empty.settings.profiles.length, 1);
	assert.strictEqual(empty.migrated, true);
});

check("配置操作：新增/切换/重命名/删除（含删当前与最后一套）", () => {
	let s = profiles.defaultProfileSettings(FALLBACK, "DeepSeek");
	const added = profiles.addProfile(
		s,
		{ ...FALLBACK, baseUrl: "http://localhost:11434/v1", model: "qwen3:8b" },
		"本地 Ollama"
	);
	s = added.settings;
	assert.strictEqual(s.profiles.length, 2);
	assert.strictEqual(s.activeProfileId, added.profile.id, "新增后切过去");
	// 同名再加自动去重
	const dup = profiles.addProfile(s, FALLBACK, "本地 Ollama");
	assert.strictEqual(dup.profile.name, "本地 Ollama 2");
	// 切换未知 id 原样返回
	assert.strictEqual(profiles.switchProfile(s, "不存在"), s);
	assert.strictEqual(profiles.switchProfile(s, "default").activeProfileId, "default");
	// 重命名：空名拒绝、正常改名不影响其他配置
	assert.strictEqual(profiles.renameProfile(s, "default", "  "), s);
	const renamed = profiles.renameProfile(s, "default", "深度思考");
	assert.strictEqual(renamed.profiles[0].name, "深度思考");
	assert.strictEqual(renamed.profiles[1].name, "本地 Ollama");
	// 删除当前配置：自动切到剩下的第一个
	const delActive = profiles.deleteProfile(s, s.activeProfileId);
	assert.strictEqual(delActive.deleted, true);
	assert.strictEqual(delActive.settings.activeProfileId, "default");
	// 只剩一套拒绝删除
	const last = profiles.deleteProfile(delActive.settings, "default");
	assert.strictEqual(last.deleted, false);
	assert.strictEqual(last.settings.profiles.length, 1);
	// activeProfile 对不上时退回第一个
	assert.strictEqual(
		profiles.activeProfile({ profiles: s.profiles, activeProfileId: "不存在" }).id,
		s.profiles[0].id
	);
});

check("预设：Ollama 新建不清空云端 Key，已有同地址只切换不覆盖", () => {
	let s = profiles.defaultProfileSettings(
		{ ...FALLBACK, apiKey: "sk-cloud", systemPrompt: "我的提示词", temperature: 0.3 },
		"DeepSeek"
	);
	const ollama = { name: "本地 Ollama", baseUrl: "http://localhost:11434/v1", model: "qwen3:8b" };
	const created = profiles.applyPreset(s, ollama);
	assert.strictEqual(created.action, "created");
	assert.strictEqual(created.profile.apiKey, "", "新 Ollama 配置 Key 为空");
	assert.strictEqual(created.profile.systemPrompt, "我的提示词", "继承当前提示词");
	assert.strictEqual(created.profile.temperature, 0.3);
	assert.strictEqual(
		created.settings.profiles.find((p) => p.name === "DeepSeek").apiKey,
		"sk-cloud",
		"云端配置的 Key 原样保留，不再被预设清空"
	);
	assert.strictEqual(created.settings.activeProfileId, created.profile.id);
	// 再点一次：切回已有配置，用户改过的模型名不被预设覆盖
	s = created.settings;
	s.profiles.find((p) => p.id === created.profile.id).model = "llama3:8b";
	const switched = profiles.applyPreset(
		profiles.switchProfile(s, "default"),
		{ ...ollama, baseUrl: "http://localhost:11434/v1/" } // 末尾斜杠也认同址
	);
	assert.strictEqual(switched.action, "switched");
	assert.strictEqual(switched.profile.model, "llama3:8b");
	assert.strictEqual(switched.settings.profiles.length, 2, "不重复新建");
	// 下拉标签与签名
	assert.strictEqual(profiles.profileOptionLabel(switched.profile), "本地 Ollama · llama3:8b");
	assert.strictEqual(
		profiles.profileOptionLabel({ ...switched.profile, name: " ", model: "" }),
		"Untitled profile"
	);
	assert.notStrictEqual(
		profiles.profilesSignature(s),
		profiles.profilesSignature(profiles.renameProfile(s, "default", "改名了")),
		"改名后签名变化，面板下拉会重建"
	);
});


// ---- 0.4.0：浮动小窗几何（夹取/拖动/缩放/贴选区/持久化） ----
const VP = { width: 1280, height: 800 };
check("clampFloatingRect 位置与尺寸夹回视口", () => {
	// 拖到右下角外：夹到右下边距内
	assert.deepStrictEqual(
		utils.clampFloatingRect({ x: 5000, y: 5000, width: 420, height: 560 }, VP),
		{ x: 1280 - 420 - 8, y: 800 - 560 - 8, width: 420, height: 560 }
	);
	// 负坐标夹到左上边距
	assert.deepStrictEqual(
		utils.clampFloatingRect({ x: -100, y: -50, width: 420, height: 560 }, VP),
		{ x: 8, y: 8, width: 420, height: 560 }
	);
	// 太小夹到最小尺寸，太大夹到视口-边距
	const small = utils.clampFloatingRect({ x: 0, y: 0, width: 10, height: 10 }, VP);
	assert.strictEqual(small.width, utils.FLOAT_MIN_WIDTH);
	assert.strictEqual(small.height, utils.FLOAT_MIN_HEIGHT);
	const big = utils.clampFloatingRect({ x: 0, y: 0, width: 9999, height: 9999 }, VP);
	assert.strictEqual(big.width, 1280 - 16);
	assert.strictEqual(big.height, 800 - 16);
	// 视口比最小尺寸还小：以视口为准不溢出
	const tiny = utils.clampFloatingRect(
		{ x: 0, y: 0, width: 420, height: 560 },
		{ width: 300, height: 300 }
	);
	assert.strictEqual(tiny.width, 284);
	assert.strictEqual(tiny.height, 284);
});
check("dragFloatingRect 位移与拖出屏幕拽回", () => {
	const start = { x: 100, y: 100, width: 420, height: 560 };
	assert.deepStrictEqual(utils.dragFloatingRect(start, 50, -30, VP), {
		x: 150, y: 70, width: 420, height: 560,
	});
	const out = utils.dragFloatingRect(start, 9999, 9999, VP);
	assert.strictEqual(out.x, 1280 - 420 - 8);
	assert.strictEqual(out.y, 800 - 560 - 8);
});
check("resizeFloatingRect 只改宽高且夹最小/上限", () => {
	const start = { x: 100, y: 100, width: 420, height: 560 };
	assert.deepStrictEqual(utils.resizeFloatingRect(start, 80, 40, VP), {
		x: 100, y: 100, width: 500, height: 600,
	});
	const shrunk = utils.resizeFloatingRect(start, -9999, -9999, VP);
	assert.strictEqual(shrunk.width, utils.FLOAT_MIN_WIDTH);
	assert.strictEqual(shrunk.height, utils.FLOAT_MIN_HEIGHT);
	assert.strictEqual(shrunk.x, 100, "缩放不动左上角");
});
check("placeNearSelection 优先下方、放不下翻上方、横向夹回", () => {
	const size = { width: 420, height: 560 };
	// 选区在上方：放选区下方左对齐
	assert.deepStrictEqual(
		utils.placeNearSelection({ left: 200, top: 50, bottom: 80 }, size, VP),
		{ x: 200, y: 90, width: 420, height: 560 }
	);
	// 选区靠底部：翻到选区上方
	const flipped = utils.placeNearSelection(
		{ left: 200, top: 700, bottom: 730 }, size, VP
	);
	assert.strictEqual(flipped.y, 700 - 560 - 10);
	// 选区靠右缘：横向夹回视口
	const right = utils.placeNearSelection(
		{ left: 1200, top: 50, bottom: 80 }, size, VP
	);
	assert.strictEqual(right.x, 1280 - 420 - 8);
});
check("sanitizeFloatingPanelState 损坏回退与 panel 三方互不覆盖", () => {
	assert.strictEqual(utils.sanitizeFloatingPanelState(null), null);
	assert.strictEqual(utils.sanitizeFloatingPanelState("junk"), null);
	assert.deepStrictEqual(
		utils.sanitizeFloatingPanelState({ x: 10, y: "bad", width: 500, minimized: true }),
		{ x: 10, y: 8, width: 500, height: utils.FLOAT_DEFAULT_HEIGHT, minimized: true }
	);
	// merge：panel 独立键，设置里混入 panel/session 以参数为准
	const panel = { x: 1, y: 2, width: 420, height: 560, minimized: false };
	const written = utils.mergePersistedData(
		{ profiles: [], panel: "junk", session: "junk" }, sessionFixture, panel
	);
	assert.deepStrictEqual(written.panel, panel);
	assert.deepStrictEqual(written.session, sessionFixture);
	// migrate 读回 panel，旧 data.json 无 panel 时为 null
	const back = profiles.migratePersistedData(
		{ profiles: [{ id: "default", name: "D", baseUrl: "https://api.deepseek.com", apiKey: "sk-a", model: "m", systemPrompt: "p", temperature: 0.7 }], activeProfileId: "default", session: null, panel },
		FALLBACK
	);
	assert.deepStrictEqual(back.panel, panel);
	assert.strictEqual(back.settings.profiles[0].apiKey, "sk-a", "panel 不覆盖设置/Key");
	const old = profiles.migratePersistedData({ session: null }, FALLBACK);
	assert.strictEqual(old.panel, null);
});

// ---- 0.3.3：发布门禁补测（SSE 边缘 / 会话往返与上限 / 收藏 / 护栏 / 诊断） ----
check("parseSseChunk CRLF、空 delta、未知字段不崩", () => {
	const chunk =
		'data: {"choices":[{"delta":{"content":""}}]}\r\n\r\n' +
		'data: {"choices":[{"delta":{"content":"答","role":"assistant"},"index":0}]}\r\n' +
		'data: {"usage":{"total_tokens":9}}\n' +
		'data: [DONE]\n';
	const r = utils.parseSseChunk(chunk);
	assert.deepStrictEqual(r.deltas, ["答"]);
	assert.strictEqual(r.done, true);
	assert.deepStrictEqual(r.errors, []);
});
check("parseSseChunk error 帧对象无 message 时序列化", () => {
	const r = utils.parseSseChunk('data: {"error":{"code":429}}\n');
	assert.strictEqual(r.errors.length, 1);
	assert.ok(r.errors[0].includes("429"));
});
check("会话持久化往返：merge→sanitize 不丢字段，设置与会话互不覆盖", () => {
	const settings = { profiles: [{ id: "default" }], activeProfileId: "default", favoriteModels: ["m1"] };
	const written = utils.mergePersistedData(settings, sessionFixture);
	const back = utils.sanitizePersistedSession(JSON.parse(JSON.stringify(written.session)));
	assert.deepStrictEqual(back, sessionFixture);
	assert.deepStrictEqual(written.favoriteModels, ["m1"]);
	const cleared = utils.mergePersistedData(settings, null);
	assert.strictEqual(cleared.session, null);
	assert.deepStrictEqual(cleared.favoriteModels, ["m1"], "清会话不动设置/Key 所在对象");
});
check("capPersistedSession 超上限丢最旧未钉回、保已钉回与最近一轮", () => {
	const big = "x".repeat(500);
	const s = {
		...sessionFixture,
		turns: [
			{ question: "钉1", answer: big },
			{ question: "旧未钉", answer: big },
			{ question: "中未钉", answer: big },
			{ question: "最新", answer: big },
		],
		pinnedTurns: 1,
		draft: "",
		firstUserContent: null,
	};
	const r = utils.capPersistedSession(s, 1200);
	assert.ok(r.droppedTurns >= 1);
	assert.strictEqual(r.session.turns[0].question, "钉1");
	assert.strictEqual(r.session.turns[r.session.turns.length - 1].question, "最新");
	assert.ok(!r.session.turns.some((t) => t.question === "旧未钉"));
	const small = utils.capPersistedSession(sessionFixture);
	assert.strictEqual(small.droppedTurns, 0);
	assert.strictEqual(small.session, sessionFixture);
});
check("favoriteModels 迁移清洗与收藏上限", () => {
	const r = profiles.migrateProfileSettings(
		{ profiles: [{ id: "a", name: "A", baseUrl: "https://api.deepseek.com", apiKey: "k", model: "deepseek-chat", systemPrompt: "p", temperature: 0.7 }],
			activeProfileId: "a", favoriteModels: ["m1", "m1", "", 42, " m2 "] },
		FALLBACK
	);
	assert.deepStrictEqual(r.settings.favoriteModels, ["m1", "m2"]);
	const many = profiles.rememberFavoriteModels(r.settings, Array.from({length: 30}, (_, i) => `model-${i}`));
	assert.strictEqual(many.favoriteModels.length, 20);
	assert.strictEqual(many.favoriteModels[19], "model-29");
});
check("commonModelOptions DeepSeek 默认带 chat/reasoner 且去重保序", () => {
	const settings = {
		profiles: [
			{ id: "a", name: "DeepSeek", baseUrl: "https://api.deepseek.com", apiKey: "k", model: "deepseek-chat", systemPrompt: "p", temperature: 0.7 },
			{ id: "b", name: "本地", baseUrl: "http://localhost:11434/v1", apiKey: "", model: "qwen3:8b", systemPrompt: "p", temperature: 0.7 },
		],
		activeProfileId: "a",
		favoriteModels: ["deepseek-reasoner", "custom-model"],
	};
	assert.deepStrictEqual(
		profiles.commonModelOptions(settings, ["deepseek-chat", "fetched-model"]),
		["deepseek-chat", "deepseek-reasoner", "custom-model", "qwen3:8b", "fetched-model"]
	);
});
check("隐私护栏：换主机判定与非 HTTPS 公网判定", () => {
	assert.strictEqual(utils.baseUrlHostChanged("https://api.deepseek.com", "https://api.openai.com/v1"), true);
	assert.strictEqual(utils.baseUrlHostChanged("https://api.deepseek.com", "https://api.deepseek.com/v1"), false);
	assert.strictEqual(utils.baseUrlHostChanged("https://api.deepseek.com", "不是地址"), false);
	// 0.6.5：同主机换端口/协议也是换端点（旧 Key 不跟过去）；默认端口归一
	assert.strictEqual(utils.baseUrlHostChanged("https://api.example.com/v1", "https://api.example.com:8443/v1"), true);
	assert.strictEqual(utils.baseUrlHostChanged("https://api.example.com/v1", "http://api.example.com/v1"), true);
	assert.strictEqual(utils.baseUrlHostChanged("https://api.example.com/v1", "https://api.example.com:443/v1"), false);
	assert.strictEqual(utils.baseUrlHostChanged("http://localhost:11434/v1", "http://localhost:11434/v2"), false);
	assert.strictEqual(utils.isInsecureRemoteBaseUrl("http://example.com/v1"), true);
	assert.strictEqual(utils.isInsecureRemoteBaseUrl("http://localhost:11434/v1"), false);
	assert.strictEqual(utils.isInsecureRemoteBaseUrl("http://192.168.1.5:11434/v1"), false);
	assert.strictEqual(utils.isInsecureRemoteBaseUrl("https://api.deepseek.com"), false);
});
check("Ollama 超限警告只对 Ollama 地址且超阈值", () => {
	assert.ok(utils.ollamaContextWarning("http://localhost:11434/v1", 20000).includes("num_ctx"));
	assert.strictEqual(utils.ollamaContextWarning("http://localhost:11434/v1", 1000), "");
	assert.strictEqual(utils.ollamaContextWarning("https://api.deepseek.com", 20000), "");
});
check("buildDiagnostics 只露主机不含 Key 与正文", () => {
	const text = utils.buildDiagnostics({
		version: "0.3.3",
		baseUrl: "https://api.deepseek.com/v1?token=secret",
		model: "deepseek-chat",
		profileName: "DeepSeek",
		turns: 2,
		includeFullNote: false,
		lastError: "HTTP 401",
	});
	assert.ok(text.includes("api.deepseek.com"));
	assert.ok(!text.includes("secret"));
	assert.ok(!text.toLowerCase().includes("sk-"));
});

// ---- 0.6.4：图片提问（校验/能力门/消息组装/钉回标注/会话清洗） ----
check("validateImageFile：类型白名单、扩展名兜底、大小与空文件", () => {
	assert.deepStrictEqual(
		utils.validateImageFile({ name: "a.png", type: "image/png", size: 100 }),
		{ ok: true, mime: "image/png" }
	);
	assert.deepStrictEqual(
		utils.validateImageFile({ name: "a.JPG", type: "", size: 100 }),
		{ ok: true, mime: "image/jpeg" }
	);
	// MIME 明确是 svg：哪怕改名 .png 也拒
	assert.deepStrictEqual(
		utils.validateImageFile({ name: "a.png", type: "image/svg+xml", size: 100 }),
		{ ok: false, reason: "type" }
	);
	assert.deepStrictEqual(
		utils.validateImageFile({ name: "a.bmp", type: "image/bmp", size: 100 }),
		{ ok: false, reason: "type" }
	);
	assert.deepStrictEqual(
		utils.validateImageFile({ name: "a.gif", type: "image/gif", size: 0 }),
		{ ok: false, reason: "empty" }
	);
	assert.strictEqual(
		utils.validateImageFile({
			name: "big.webp",
			type: "image/webp",
			size: utils.MAX_IMAGE_BYTES,
		}).ok,
		true,
		"恰好 5MB 放行"
	);
	assert.deepStrictEqual(
		utils.validateImageFile({
			name: "big.webp",
			type: "image/webp",
			size: utils.MAX_IMAGE_BYTES + 1,
		}),
		{ ok: false, reason: "size" }
	);
});

check("validateImageSelection：张数与总量上限", () => {
	const one = { name: "a.png", type: "image/png", size: 1024 };
	assert.strictEqual(utils.validateImageSelection([], one).ok, true);
	assert.deepStrictEqual(
		utils.validateImageSelection([1, 1, 1, 1], one),
		{ ok: false, reason: "count" }
	);
	assert.deepStrictEqual(
		utils.validateImageSelection([utils.MAX_IMAGE_TOTAL_BYTES - 10], {
			name: "a.png",
			type: "image/png",
			size: 100,
		}),
		{ ok: false, reason: "total" }
	);
});

check("assessVisionCapability：DeepSeek 拦截、已知视觉放行、未知确认", () => {
	const ds = utils.assessVisionCapability("https://api.deepseek.com", "deepseek-chat");
	assert.strictEqual(ds.status, "blocked");
	assert.strictEqual(ds.messageKey, "visionBlockedDeepseek");
	assert.strictEqual(
		utils.assessVisionCapability("https://api.deepseek.com", "deepseek-reasoner").status,
		"blocked"
	);
	assert.strictEqual(
		utils.assessVisionCapability("https://api.deepseek.com", "deepseek-vl2").status,
		"unknown",
		"DeepSeek 视觉名未知模型走确认不假装放行"
	);
	assert.strictEqual(
		utils.assessVisionCapability("https://api.openai.com/v1", "gpt-4o-mini").status,
		"supported"
	);
	assert.strictEqual(
		utils.assessVisionCapability("https://api.openai.com/v1", "gpt-3.5-turbo").status,
		"blocked"
	);
	assert.strictEqual(
		utils.assessVisionCapability("https://api.openai.com/v1", "some-model").status,
		"unknown"
	);
	for (const m of ["llava:13b", "qwen2.5vl:7b", "llama3.2-vision", "moondream", "minicpm-v", "gemma3:12b"]) {
		assert.strictEqual(
			utils.assessVisionCapability("http://localhost:11434/v1", m).status,
			"supported",
			m
		);
	}
	assert.strictEqual(
		utils.assessVisionCapability("http://localhost:11434/v1", "qwen3:8b").status,
		"unknown",
		"Ollama 非已知视觉走确认"
	);
	assert.strictEqual(
		utils.assessVisionCapability("https://relay.example.com/v1", "gpt-4o").status,
		"unknown",
		"自定义端点模型像视觉也确认（透传未知）"
	);
	assert.strictEqual(
		utils.assessVisionCapability("https://relay.example.com/v1", "qwen2.5vl").messageKey,
		"visionUnknownCustomVisionModel"
	);
	assert.strictEqual(
		utils.assessVisionCapability("https://api.openai.com/v1", "").status,
		"blocked",
		"没填模型先拦截"
	);
});

check("buildUserContent/assembleChatMessages：带图内容块、历史不重发、无图形状不变", () => {
	assert.strictEqual(utils.buildUserContent("问题"), "问题");
	assert.strictEqual(utils.buildUserContent("问题", []), "问题");
	const dataUrl = utils.imageDataUrl("image/png", "aGVsbG8=");
	assert.strictEqual(dataUrl, "data:image/png;base64,aGVsbG8=");
	assert.ok(utils.isSupportedImageDataUrl(dataUrl));
	assert.ok(!utils.isSupportedImageDataUrl("data:image/svg+xml;base64,PHN2Zz4="));
	assert.deepStrictEqual(utils.buildUserContent("看图", [{ dataUrl }]), [
		{ type: "text", text: "看图" },
		{ type: "image_url", image_url: { url: dataUrl, detail: "auto" } },
	]);
	const msgs = utils.assembleChatMessages({
		systemPrompt: "sys",
		turns: [{ question: "旧问", answer: "旧答", imageNames: ["old.png"] }],
		firstUserContent: "首轮原文",
		question: "这张图呢",
		currentImages: [{ dataUrl }],
	});
	assert.strictEqual(msgs[1].content, "首轮原文", "历史轮次纯文本不重发图片");
	assert.deepStrictEqual(msgs[3].content, [
		{ type: "text", text: "这张图呢" },
		{ type: "image_url", image_url: { url: dataUrl, detail: "auto" } },
	]);
	// token 估算：图片按张粗估，不按 base64 长度算
	assert.strictEqual(
		utils.contentTokens(msgs[3].content),
		utils.estimateTokens("这张图呢") + utils.IMAGE_TOKEN_ESTIMATE
	);
	assert.ok(utils.estimateMessagesTokens(msgs) > 0);
});

check("formatCallout/parseCallout 附图标注往返，不含 base64", () => {
	const turns = [
		{ question: "这张图讲什么", answer: "讲架构", imageNames: ["diagram.png", "shot.jpg"] },
		{ question: "追问", answer: "答2" },
	];
	const md = utils.formatCallout("选区", turns, "12-28 16:00", "zh");
	assert.ok(md.includes("> *附带图片：diagram.png、shot.jpg（图片未嵌入笔记）*"));
	assert.ok(!md.includes("base64") && !md.includes("data:image"));
	const parsed = utils.parseCallout(md);
	assert.deepStrictEqual(parsed.turns, turns);
	const en = utils.formatCallout("sel", turns, "12-28 16:00", "en");
	assert.ok(en.includes("*Attached image: diagram.png, shot.jpg (image not embedded in this note)*"));
	assert.deepStrictEqual(utils.parseCallout(en).turns, turns);
});

check("sanitizePersistedSession：imageNames 只留文件名，data URL 滤掉", () => {
	const base = {
		version: 1,
		ctx: { selectedText: "s", paragraph: "p", headingPath: [], filePath: "a.md" },
		pinnedTurns: 0,
		includeFullNote: false,
		draft: "",
		firstUserContent: null,
		savedAt: 1,
	};
	const out = utils.sanitizePersistedSession({
		...base,
		turns: [
			{
				question: "q",
				answer: "a",
				imageNames: ["x.png", "data:image/png;base64,AAAA", 42, "y".repeat(100)],
			},
			{ question: "q2", answer: "a2", imageNames: "nope" },
		],
	});
	assert.deepStrictEqual(out.turns[0].imageNames, ["x.png"]);
	assert.strictEqual(out.turns[1].imageNames, undefined);
	assert.ok(!JSON.stringify(out).includes("base64"), "会话里绝不留图片本体");
});

check("sanitizeImageName/formatImageSize", () => {
	assert.strictEqual(utils.sanitizeImageName("C:\\pics\\a*b.png"), "ab.png");
	assert.strictEqual(utils.sanitizeImageName(""), "image");
	assert.strictEqual(utils.formatImageSize(512), "512 B");
	assert.strictEqual(utils.formatImageSize(2048), "2.0 KB");
	assert.strictEqual(utils.formatImageSize(3 * 1024 * 1024), "3.0 MB");
});

// ---- 0.3.2：streamChat 集成测试（假 SSE 服务器，node http） ----
const aiOutfile = path.join(here, ".ai.bundle.mjs");
await esbuild.build({
	entryPoints: [path.join(here, "..", "src", "ai.ts")],
	bundle: true,
	format: "esm",
	platform: "node",
	outfile: aiOutfile,
	plugins: [
		{
			name: "obsidian-stub",
			setup(build) {
				build.onResolve({ filter: /^obsidian$/ }, () => ({
					path: path.join(here, "obsidian-stub.mjs"),
				}));
			},
		},
	],
});
const ai = await import(aiOutfile);
const { createServer } = await import("node:http");

async function checkAsync(name, fn) {
	await fn();
	passed++;
	console.log(`ok - ${name}`);
}

const sse = (obj) => `data: ${JSON.stringify(obj)}\n\n`;
const deltaFrame = (content, extra = {}) =>
	sse({ choices: [{ delta: { content, ...extra }, finish_reason: null }] });

let lastRequest = null;
const server = createServer((req, res) => {
	let body = "";
	req.on("data", (c) => (body += c));
	req.on("end", () => {
		lastRequest = {
			url: req.url,
			method: req.method,
			authorization: req.headers.authorization,
			body: JSON.parse(body || "{}"),
		};
		const route = req.url.replace("/chat/completions", "");
		if (route === "/normal") {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			// 故意把一帧切成两半发，验证分片拼接
			const frame = deltaFrame("你好");
			res.write(frame.slice(0, 10));
			setTimeout(() => {
				res.write(frame.slice(10));
				res.write(deltaFrame("，世界"));
				res.write(sse({ choices: [{ delta: {}, finish_reason: "stop" }] }));
				res.end("data: [DONE]\n\n");
			}, 10);
		} else if (route === "/error-frame") {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			res.write(deltaFrame("部分"));
			res.end(sse({ error: { message: "上游模型不可用" } }));
		} else if (route === "/idle") {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			res.write(deltaFrame("开头"));
			// 之后再也不发：靠客户端空闲超时中断
		} else if (route === "/reasoning") {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			res.write(sse({ choices: [{ delta: { reasoning_content: "先想" } }] }));
			res.write(sse({ choices: [{ delta: { reasoning_content: "一下", content: "答" } }] }));
			res.write(deltaFrame("案"));
			res.end("data: [DONE]\n\n");
		} else if (route === "/http-error") {
			res.writeHead(401, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: "invalid api key" } }));
		} else if (route === "/length") {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			res.write(deltaFrame("被截断的回答"));
			res.write(sse({ choices: [{ delta: {}, finish_reason: "length" }] }));
			res.end("data: [DONE]\n\n");
		} else {
			res.writeHead(404);
			res.end("not found");
		}
	});
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const profileFor = (route, extra = {}) => ({
	id: "default",
	name: "测试",
	baseUrl: `http://127.0.0.1:${port}${route}`,
	apiKey: "",
	model: "test-model",
	systemPrompt: "p",
	temperature: 0.7,
	...extra,
});
const msgs = [{ role: "user", content: "问题" }];

try {
	await checkAsync("streamChat 集成：正常流式 + 分片拼接 + 请求形状", async () => {
		const deltas = [];
		const full = await ai.streamChat(
			profileFor("/normal", { apiKey: "sk-test" }),
			msgs,
			(d, f) => deltas.push([d, f])
		);
		assert.strictEqual(full, "你好，世界");
		assert.deepStrictEqual(deltas, [
			["你好", "你好"],
			["，世界", "你好，世界"],
		]);
		assert.strictEqual(lastRequest.method, "POST");
		assert.strictEqual(lastRequest.url, "/normal/chat/completions");
		assert.strictEqual(lastRequest.authorization, "Bearer sk-test");
		assert.strictEqual(lastRequest.body.model, "test-model");
		assert.strictEqual(lastRequest.body.stream, true);
		assert.deepStrictEqual(lastRequest.body.messages, msgs);
	});

	await checkAsync("streamChat 集成：带图消息 image_url 内容块原样发送、流式解析不变", async () => {
		const imgMsgs = utils.assembleChatMessages({
			systemPrompt: "sys",
			turns: [],
			firstUserContent: null,
			question: "看图",
			firstQuestionContent: "上下文+看图",
			currentImages: [{ dataUrl: "data:image/png;base64,aGVsbG8=" }],
		});
		const full = await ai.streamChat(profileFor("/normal"), imgMsgs, () => {});
		assert.strictEqual(full, "你好，世界");
		assert.deepStrictEqual(lastRequest.body.messages, imgMsgs);
		assert.deepStrictEqual(lastRequest.body.messages[1].content[1], {
			type: "image_url",
			image_url: { url: "data:image/png;base64,aGVsbG8=", detail: "auto" },
		});
	});

	await checkAsync("streamChat 集成：流内 error 帧抛中文错误", async () => {
		await assert.rejects(
			ai.streamChat(profileFor("/error-frame"), msgs, () => {}),
			/Endpoint returned an error: 上游模型不可用/
		);
	});

	await checkAsync("streamChat 集成：空闲超时中断挂死的流", async () => {
		const seen = [];
		await assert.rejects(
			ai.streamChat(profileFor("/idle"), msgs, (d) => seen.push(d), undefined, undefined, {
				idleTimeoutMs: 150,
			}),
			/Request timed out \(no data for 0\.15 seconds\)/
		);
		assert.deepStrictEqual(seen, ["开头"], "超时前已收到的增量已回调");
	});

	await checkAsync("streamChat 集成：调用方 abort 抛 AbortError", async () => {
		const controller = new AbortController();
		const seen = [];
		const promise = ai.streamChat(
			profileFor("/idle"),
			msgs,
			(d) => {
				seen.push(d);
				controller.abort(); // 收到第一段就停止，如用户点「停止」
			},
			controller.signal
		);
		await assert.rejects(promise, (e) => e.name === "AbortError");
		assert.deepStrictEqual(seen, ["开头"]);
	});

	await checkAsync("streamChat 集成：reasoning_content 与正文分离", async () => {
		const reasoning = [];
		const full = await ai.streamChat(
			profileFor("/reasoning"),
			msgs,
			() => {},
			undefined,
			(d, f) => reasoning.push([d, f])
		);
		assert.strictEqual(full, "答案", "返回值只有正文，不带思考");
		assert.deepStrictEqual(reasoning, [
			["先想", "先想"],
			["一下", "先想一下"],
		]);
	});

	await checkAsync("streamChat 集成：非 2xx 抛 HTTP 错误含详情", async () => {
		await assert.rejects(
			ai.streamChat(profileFor("/http-error"), msgs, () => {}),
			/Endpoint returned HTTP 401: .*invalid api key/
		);
	});

	await checkAsync("streamChat 集成：finish_reason=length 标注截断", async () => {
		const full = await ai.streamChat(profileFor("/length"), msgs, () => {});
		assert.ok(full.startsWith("被截断的回答"));
		assert.ok(full.includes("finish_reason=length"));
	});
} finally {
	server.closeAllConnections?.();
	await new Promise((resolve) => server.close(resolve));
}

// ---- 0.4.1：浮窗无模型配置 UI，设置里保留 ----
check("浮窗无模型配置/常用模型下拉与获取按钮（0.4.2 连当前模型行也撤）", () => {
	const view = readFileSync(new URL("../src/view.ts", import.meta.url), "utf8");
	assert.ok(!view.includes('setName(t("profilesName"))'), "浮窗不应有模型配置下拉");
	assert.ok(!view.includes('setName(t("favoritesName"))'), "浮窗不应有常用模型下拉");
	assert.ok(!view.includes("fetchModels"), "浮窗不应有获取模型列表");
	assert.ok(!view.includes("当前模型："), "0.4.2 浮窗不显示当前模型行");
	const settings = readFileSync(new URL("../src/settings.ts", import.meta.url), "utf8");
	assert.ok(settings.includes('setName(t("profilesName"))'), "设置保留模型配置");
	assert.ok(settings.includes('setName(t("favoritesName"))'), "设置保留常用模型");
	assert.ok(settings.includes('t("fetchModelsBtn")'), "设置保留获取模型列表");
});

// ---- 0.4.2：八向缩放 + 底部精简 ----
check("resizeFloatingRectDir 八向：对边锚定、最小尺寸、视口夹取", () => {
	const start = { x: 400, y: 200, width: 420, height: 400 };
	const VP2 = { width: 1280, height: 800 };
	// e/s 只动右/下边
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "e", 80, 999, VP2),
		{ x: 400, y: 200, width: 500, height: 400 });
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "s", 999, 60, VP2),
		{ x: 400, y: 200, width: 420, height: 460 });
	// w/n 动左/上边，右/下边锚定
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "w", -100, 0, VP2),
		{ x: 300, y: 200, width: 520, height: 400 });
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "n", 0, -80, VP2),
		{ x: 400, y: 120, width: 420, height: 480 });
	// 四角
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "nw", -50, -50, VP2),
		{ x: 350, y: 150, width: 470, height: 450 });
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "ne", 50, -50, VP2),
		{ x: 400, y: 150, width: 470, height: 450 });
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "sw", -50, 50, VP2),
		{ x: 350, y: 200, width: 470, height: 450 });
	assert.deepStrictEqual(utils.resizeFloatingRectDir(start, "se", 50, 50, VP2),
		{ x: 400, y: 200, width: 470, height: 450 });
	// w 拖过头：停在最小宽，右边锚定不翻转
	const wMin = utils.resizeFloatingRectDir(start, "w", 9999, 0, VP2);
	assert.strictEqual(wMin.width, utils.FLOAT_MIN_WIDTH);
	assert.strictEqual(wMin.x + wMin.width, 820, "右边锚定");
	// n 拖过头：停在最小高，下边锚定
	const nMin = utils.resizeFloatingRectDir(start, "n", 0, 9999, VP2);
	assert.strictEqual(nMin.height, utils.FLOAT_MIN_HEIGHT);
	assert.strictEqual(nMin.y + nMin.height, 600, "下边锚定");
	// e/s 拖出视口夹到边距
	const eOut = utils.resizeFloatingRectDir(start, "e", 9999, 0, VP2);
	assert.strictEqual(eOut.x + eOut.width, 1280 - 8);
	const sOut = utils.resizeFloatingRectDir(start, "s", 0, 9999, VP2);
	assert.strictEqual(sOut.y + sOut.height, 800 - 8);
	// w/n 拖出视口夹到边距
	assert.strictEqual(utils.resizeFloatingRectDir(start, "w", -9999, 0, VP2).x, 8);
	assert.strictEqual(utils.resizeFloatingRectDir(start, "n", 0, -9999, VP2).y, 8);
	assert.strictEqual(utils.RESIZE_DIRECTIONS.length, 8);
});
check("0.4.2 浮窗底部精简：无诊断/模型/成本长文/关闭按钮，诊断进设置", () => {
	const view = readFileSync(new URL("../src/view.ts", import.meta.url), "utf8");
	for (const clutter of ["复制诊断信息", "当前模型：", "对话历史：", "带整篇已开启", "发送前预览（", 'text: "关闭"']) {
		assert.ok(!view.includes(clutter), `浮窗不应再有「${clutter}」`);
	}
	for (const keep of ['text: t("sendBtn")', 'text: t("pinBtn")', 'text: t("clearBtn")', 't("fullNoteLabel")', 'summary", { text: t("previewLabel") }']) {
		assert.ok(view.includes(keep), `浮窗保留「${keep}」`);
	}
	const settings = readFileSync(new URL("../src/settings.ts", import.meta.url), "utf8");
	assert.ok(settings.includes('setName(t("diagnosticsName"))'), "诊断已移到设置");
	const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
	assert.ok(main.includes("RESIZE_DIRECTIONS"), "外壳挂八向手柄");
});


// ---- 0.5.0：i18n 双语（英文优先，auto 跟随 Obsidian） ----
const i18nOutfile = path.join(here, ".i18n.bundle.mjs");
await esbuild.build({
	entryPoints: [path.join(here, "..", "src", "i18n.ts")],
	bundle: true,
	format: "esm",
	platform: "node",
	outfile: i18nOutfile,
});
const i18n = await import(i18nOutfile);

check("i18n resolveLocale：auto 跟随 Obsidian，en/zh 强制，未知回退英文", () => {
	assert.strictEqual(i18n.resolveLocale("auto", "zh-cn"), "zh");
	assert.strictEqual(i18n.resolveLocale("auto", "zh"), "zh");
	assert.strictEqual(i18n.resolveLocale("auto", "zh-tw"), "zh");
	assert.strictEqual(i18n.resolveLocale("auto", "en"), "en");
	assert.strictEqual(i18n.resolveLocale("auto", "fr"), "en");
	assert.strictEqual(i18n.resolveLocale("auto", null), "en");
	assert.strictEqual(i18n.resolveLocale("auto", undefined), "en");
	assert.strictEqual(i18n.resolveLocale("auto", ""), "en");
	assert.strictEqual(i18n.resolveLocale("en", "zh-cn"), "en");
	assert.strictEqual(i18n.resolveLocale("zh", "en"), "zh");
	assert.strictEqual(i18n.sanitizeLocaleSetting("zh"), "zh");
	assert.strictEqual(i18n.sanitizeLocaleSetting("fr"), "auto");
	assert.strictEqual(i18n.sanitizeLocaleSetting(undefined), "auto");
	assert.strictEqual(i18n.sanitizeLocaleSetting(42), "auto");
});

check("i18n t 插值与当前语言", () => {
	assert.strictEqual(
		i18n.t("noticeRestored", { count: 3 }, "en"),
		"GlossNote: restored the previous conversation (3 turn(s))"
	);
	assert.strictEqual(
		i18n.t("noticeRestored", { count: 3 }, "zh"),
		"GlossNote：已恢复上次对话（3 轮）"
	);
	assert.strictEqual(i18n.t("askAi", undefined, "en"), "Ask AI");
	assert.strictEqual(i18n.t("askAi", undefined, "zh"), "问 AI");
	// 省略 locale 用全局当前语言
	i18n.setLocale("zh");
	assert.strictEqual(i18n.t("askAi"), "问 AI");
	i18n.setLocale("en");
	assert.strictEqual(i18n.t("askAi"), "Ask AI");
});

check("i18n en/zh 键完全对齐且无空串", () => {
	const enKeys = Object.keys(i18n.STRINGS.en).sort();
	const zhKeys = Object.keys(i18n.STRINGS.zh).sort();
	assert.deepStrictEqual(zhKeys, enKeys);
	assert.ok(enKeys.length > 150, `字符串表应覆盖全部 UI，实际 ${enKeys.length} 键`);
	for (const k of enKeys) {
		assert.ok(i18n.STRINGS.en[k].trim() !== "", `en.${k} 为空`);
		assert.ok(i18n.STRINGS.zh[k].trim() !== "", `zh.${k} 为空`);
		// 占位符集合两边一致，防插值漏参
		const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
		assert.deepStrictEqual(ph(i18n.STRINGS.zh[k]), ph(i18n.STRINGS.en[k]), `占位符不一致: ${k}`);
	}
});

check("i18n language 迁移：旧数据回退 auto，Key/session/panel/收藏原样保留", () => {
	const panel = { x: 1, y: 2, width: 420, height: 560, minimized: false };
	const raw = {
		profiles: [
			{ id: "default", name: "DeepSeek", baseUrl: "https://api.deepseek.com", apiKey: "sk-keep", model: "deepseek-chat", systemPrompt: "p", temperature: 0.7 },
		],
		activeProfileId: "default",
		favoriteModels: ["m1"],
		templates: [],
		session: sessionFixture,
		panel,
	};
	const r = profiles.migratePersistedData(raw, FALLBACK);
	assert.strictEqual(r.settings.language, "auto");
	assert.strictEqual(r.migrated, false, "仅缺 language 不强制写回（templates 已存在）");
	assert.strictEqual(r.settings.profiles[0].apiKey, "sk-keep");
	assert.deepStrictEqual(r.session, sessionFixture);
	assert.deepStrictEqual(r.panel, panel);
	assert.deepStrictEqual(r.settings.favoriteModels, ["m1"]);
	// 已保存的 language 原样保留；非法值清洗为 auto 并标记修复
	const zh = profiles.migratePersistedData({ ...raw, language: "zh" }, FALLBACK);
	assert.strictEqual(zh.settings.language, "zh");
	assert.strictEqual(zh.migrated, false);
	const bad = profiles.migratePersistedData({ ...raw, language: "fr" }, FALLBACK);
	assert.strictEqual(bad.settings.language, "auto");
	assert.strictEqual(bad.migrated, true);
	// 旧扁平迁移也带 language
	const flat = profiles.migratePersistedData(
		{ baseUrl: "https://api.deepseek.com", apiKey: "sk-flat", language: "en", session: sessionFixture },
		FALLBACK
	);
	assert.strictEqual(flat.settings.language, "en");
	assert.strictEqual(flat.settings.profiles[0].apiKey, "sk-flat");
	assert.deepStrictEqual(flat.session, sessionFixture);
	// 写回再读：language 落盘不丢
	const written = utils.mergePersistedData(zh.settings, zh.session, zh.panel);
	assert.strictEqual(written.language, "zh");
	assert.strictEqual(profiles.migratePersistedData(written, FALLBACK).settings.language, "zh");
});

check("i18n 默认系统提示词：双版都要求按提问语言回答，自定义不覆盖", () => {
	assert.ok(i18n.DEFAULT_SYSTEM_PROMPT_EN.includes("language of the question"));
	assert.ok(i18n.DEFAULT_SYSTEM_PROMPT_ZH.includes("用提问的语言回答"));
	assert.strictEqual(i18n.isDefaultSystemPrompt(i18n.DEFAULT_SYSTEM_PROMPT_EN), true);
	assert.strictEqual(i18n.isDefaultSystemPrompt(i18n.DEFAULT_SYSTEM_PROMPT_ZH), true);
	assert.strictEqual(i18n.isDefaultSystemPrompt("我的提示词"), false);
	// 发送时默认提示词追加提问语言指令，自定义原样
	assert.ok(
		i18n.effectiveSystemPrompt(i18n.DEFAULT_SYSTEM_PROMPT_ZH)
			.endsWith("Always answer in the language of the user's question.")
	);
	assert.strictEqual(i18n.effectiveSystemPrompt("我的提示词"), "我的提示词");
	// 预设新建：当前是中文默认 + UI 英文 → 新配置用英文默认
	let s = profiles.defaultProfileSettings(
		{ ...FALLBACK, systemPrompt: i18n.DEFAULT_SYSTEM_PROMPT_ZH },
		"DeepSeek"
	);
	const created = profiles.applyPreset(
		s,
		{ name: "Local Ollama", baseUrl: "http://localhost:11434/v1", model: "qwen3:8b" },
		"en"
	);
	assert.strictEqual(created.profile.systemPrompt, i18n.DEFAULT_SYSTEM_PROMPT_EN);
	// 当前是自定义提示词 → 原样继承，不被语言切换覆盖
	s = profiles.defaultProfileSettings(
		{ ...FALLBACK, systemPrompt: "我的提示词" },
		"DeepSeek"
	);
	const created2 = profiles.applyPreset(
		s,
		{ name: "本地 Ollama", baseUrl: "http://localhost:11434/v1", model: "qwen3:8b" },
		"zh"
	);
	assert.strictEqual(created2.profile.systemPrompt, "我的提示词");
});

check("i18n Callout 双语互认：英文钉回可解析，旧 [!ai] 中英标题都认", () => {
	const turns = [{ question: "why?", answer: "because" }];
	const enMd = utils.formatCallout("RoPE", turns, "12-28 10:00", "en");
	assert.deepStrictEqual(utils.parseCallout(enMd), { selectedText: "RoPE", turns });
	const zhMd = utils.formatCallout("RoPE", turns, "12-28 10:00", "zh");
	assert.deepStrictEqual(utils.parseCallout(zhMd), { selectedText: "RoPE", turns });
	// 旧版 [!ai] 英文标题
	const legacyEn = "> [!ai]- AI Q&A · 12-28 10:00\n> *Selection: RoPE*\n>\n> **Q:** why?\n>\n> because";
	assert.strictEqual(utils.isGlossNoteCalloutTitle("> [!ai]- AI Q&A · 12-28 10:00"), true);
	assert.deepStrictEqual(utils.parseCallout(legacyEn), { selectedText: "RoPE", turns });
	assert.strictEqual(utils.isLegacyAiCalloutTitleText("AI Q&A · 12-28 10:00"), true);
	assert.strictEqual(utils.isLegacyAiCalloutTitleText("AI问答 · 12-28 10:00"), true);
	assert.strictEqual(utils.isLegacyAiCalloutTitleText("别人的批注 · 12-28 10:00"), false);
	// 通用 [!ai] 英文标题不碰
	assert.strictEqual(utils.isGlossNoteCalloutTitle("> [!ai] Someone else"), false);
});

check("i18n 字符串覆盖：src 除 i18n.ts 外无中文字符串字面量（注释除外）", () => {
	// 扫描器：剥注释、跳正则字面量，只查字符串/模板字面量里的 CJK
	const cjkLiterals = (src) => {
		const out = [];
		let i = 0, prev = "";
		const regexAllowed = () =>
			prev === "" ||
			"(,=:[!&|?{};+-*%<>^~".includes(prev) ||
			["return", "typeof", "case", "in", "of", "new", "delete", "void", "instanceof"].includes(prev);
		while (i < src.length) {
			const c = src[i], n = src[i + 1] ?? "";
			if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
			if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
			if (c === "'" || c === '"' || c === "`") {
				const start = i;
				let buf = "";
				i++;
				while (i < src.length) {
					if (src[i] === "\\") { buf += src[i + 1] ?? ""; i += 2; continue; }
					if (src[i] === c) { i++; break; }
					buf += src[i]; i++;
				}
				if (/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(buf)) {
					out.push({ text: buf.slice(0, 60), line: src.slice(0, start).split("\n").length });
				}
				prev = c;
				continue;
			}
			if (c === "/" && regexAllowed()) {
				i++;
				let inClass = false;
				while (i < src.length) {
					if (src[i] === "\\") { i += 2; continue; }
					if (src[i] === "[") inClass = true;
					else if (src[i] === "]") inClass = false;
					else if (src[i] === "/" && !inClass) { i++; break; }
					else if (src[i] === "\n") break;
					i++;
				}
				while (i < src.length && /[a-z]/i.test(src[i])) i++;
				prev = "/";
				continue;
			}
			if (/[A-Za-z_$]/.test(c)) {
				let w = "";
				while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) { w += src[i]; i++; }
				prev = w;
				continue;
			}
			if (!/\s/.test(c)) prev = c;
			i++;
		}
		return out;
	};
	// 扫描器自检：注释/正则里的中文不报，字符串里的报
	assert.deepStrictEqual(
		cjkLiterals('// 中文注释\nconst a="中文"; const r=/中文/; /* 块注释 */ const b="ok";').map((x) => x.text),
		["中文"]
	);
	for (const f of readdirSync(new URL("../src/", import.meta.url))) {
		if (!f.endsWith(".ts") || f === "i18n.ts") continue;
		const src = readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
		assert.deepStrictEqual(cjkLiterals(src), [], `${f} 仍有中文字符串字面量，应抽到 i18n.ts`);
	}
});


// ---- 0.5.1：提问模板（/ 主动调用，设置页管理，面板无按钮） ----
const templatesOutfile = path.join(here, ".templates.bundle.mjs");
await esbuild.build({
	entryPoints: [path.join(here, "..", "src", "templates.ts")],
	bundle: true,
	format: "esm",
	platform: "node",
	outfile: templatesOutfile,
});
const templates = await import(templatesOutfile);

check("templates 预设种子：5 条示例，名字/prompt 跟随种子语言", () => {
	const zh = templates.seedPresetTemplates("zh");
	assert.deepStrictEqual(zh.map((x) => x.name), ["解释", "举例", "反例", "自测", "复习卡"]);
	assert.deepStrictEqual(zh.map((x) => x.id), [...templates.PRESET_TEMPLATE_IDS]);
	for (const x of zh) assert.ok(x.prompt.includes("{{selection}}"), `${x.name} 应示范占位符`);
	const en = templates.seedPresetTemplates("en");
	assert.deepStrictEqual(en.map((x) => x.name), ["Explain", "Example", "Counterexample", "Self-test", "Flashcard"]);
	// 每次种子是新对象，不共享可变状态
	zh[0].name = "改了";
	assert.strictEqual(templates.seedPresetTemplates("zh")[0].name, "解释");
});

check("templates sanitize：坏条目丢弃、id 修复去重、空表尊重、超限截断", () => {
	assert.deepStrictEqual(templates.sanitizeTemplates(undefined), []);
	assert.deepStrictEqual(templates.sanitizeTemplates("junk"), []);
	assert.deepStrictEqual(templates.sanitizeTemplates([]), []);
	const out = templates.sanitizeTemplates([
		"junk",
		{ name: "  我的  ", prompt: "问 {{selection}}" },
		{ id: "template-2", name: "乙", prompt: "p2" },
		{ id: "template-2", name: "丙", prompt: "p3" },
		{ name: "", prompt: "  " },
		{ name: "只有名字" },
		{ prompt: "只有内容" },
	]);
	assert.strictEqual(out.length, 5);
	assert.strictEqual(out[0].name, "我的");
	assert.strictEqual(new Set(out.map((x) => x.id)).size, 5, "id 去重");
	assert.strictEqual(out[3].prompt, "");
	assert.strictEqual(out[4].name, "");
	const many = templates.sanitizeTemplates(
		Array.from({ length: 80 }, (_, i) => ({ name: `t${i}`, prompt: "p" }))
	);
	assert.strictEqual(many.length, templates.MAX_TEMPLATES);
});

check("templates 增删改与恢复预设：自建保留，预设重置/补回", () => {
	let list = templates.seedPresetTemplates("zh");
	const added = templates.addTemplate(list, "zh");
	assert.strictEqual(added.template.name, "新模板");
	list = templates.updateTemplate(added.templates, added.template.id, {
		name: " 我的模板 ",
		prompt: "展开 {{paragraph}}",
	});
	assert.strictEqual(list[list.length - 1].name, "我的模板");
	assert.strictEqual(templates.updateTemplate(list, "不存在", { name: "x" }), list);
	// 删掉一条预设 + 改坏一条预设，恢复后补回/重置，自建不动
	list = templates.deleteTemplate(list, "preset-example");
	list = templates.updateTemplate(list, "preset-explain", { prompt: "改坏了" });
	const restored = templates.restorePresetTemplates(list, "zh");
	assert.strictEqual(restored.length, 6);
	assert.strictEqual(restored.find((x) => x.id === "preset-example").name, "举例");
	assert.ok(restored.find((x) => x.id === "preset-explain").prompt.includes("{{selection}}"));
	assert.strictEqual(restored.find((x) => x.name === "我的模板").prompt, "展开 {{paragraph}}");
	assert.strictEqual(templates.deleteTemplate(list, "不存在"), list);
});

check("templates filter：空查询全量，名字前缀>名字包含>内容包含，大小写不敏感", () => {
	const list = [
		{ id: "1", name: "复习卡", prompt: "做成卡片" },
		{ id: "2", name: "解释", prompt: "复习时看" },
		{ id: "3", name: "Explain", prompt: "explain it" },
		{ id: "4", name: "举例", prompt: "给例子" },
	];
	assert.deepStrictEqual(templates.filterTemplates(list, "").map((x) => x.id), ["1", "2", "3", "4"]);
	assert.deepStrictEqual(templates.filterTemplates(list, "复习").map((x) => x.id), ["1", "2"]);
	assert.deepStrictEqual(templates.filterTemplates(list, "explain").map((x) => x.id), ["3"]);
	assert.deepStrictEqual(templates.filterTemplates(list, "不存在"), []);
});

check("templates 触发检测：开头/空白后才触发，空格与词中斜杠不触发", () => {
	assert.deepStrictEqual(templates.detectTemplateTrigger("/"), { start: 0, query: "" });
	assert.deepStrictEqual(templates.detectTemplateTrigger("/解释"), { start: 0, query: "解释" });
	assert.deepStrictEqual(templates.detectTemplateTrigger("先想想 /自"), { start: 4, query: "自" });
	assert.deepStrictEqual(templates.detectTemplateTrigger("a\n/例"), { start: 2, query: "例" });
	assert.strictEqual(templates.detectTemplateTrigger("a/b"), null);
	assert.strictEqual(templates.detectTemplateTrigger("看 https://example.com"), null);
	assert.strictEqual(templates.detectTemplateTrigger("/解释 "), null, "打空格关闭");
	assert.strictEqual(templates.detectTemplateTrigger("普通问题"), null);
	// 光标不在末尾：只看光标前
	assert.deepStrictEqual(templates.detectTemplateTrigger("/解 后面", 2), { start: 0, query: "解" });
	assert.strictEqual(templates.detectTemplateTrigger("/解", 0), null);
});

check("templates 展开与插入：占位符替换、无选区清空、/查询 被替换", () => {
	assert.strictEqual(
		templates.expandTemplate("问 {{selection}} / {{ paragraph }} / {{question}} / {{unknown}}", {
			selection: "RoPE",
			paragraph: "段落文",
			question: "为什么",
		}),
		"问 RoPE / 段落文 / 为什么 / {{unknown}}"
	);
	assert.strictEqual(templates.expandTemplate("解释：{{selection}}", {}), "解释：");
	const tpl = { id: "x", name: "解释", prompt: "解释 {{selection}}（{{question}}）" };
	const r = templates.applyTemplate("先问 /解", { start: 3, query: "解" }, tpl, {
		selection: "RoPE",
	});
	assert.strictEqual(r.value, "先问 解释 RoPE（先问）");
	assert.strictEqual(r.caret, r.value.length);
	// 触发段之后已有文字原样保留
	const r2 = templates.applyTemplate("/例 后补", { start: 0, query: "例" }, tpl, {});
	assert.strictEqual(r2.value, "解释 （后补） 后补");
	assert.strictEqual(templates.movePickerIndex(0, -1, 5), 4);
	assert.strictEqual(templates.movePickerIndex(4, 1, 5), 0);
	assert.strictEqual(templates.movePickerIndex(0, 1, 0), -1);
});

check("templates 迁移：字段缺失种子预设并写回，空数组尊重删除，Key/session 不动", () => {
	const raw = {
		profiles: [
			{ id: "default", name: "DeepSeek", baseUrl: "https://api.deepseek.com", apiKey: "sk-keep", model: "deepseek-chat", systemPrompt: "p", temperature: 0.7 },
		],
		activeProfileId: "default",
		language: "zh",
		session: sessionFixture,
	};
	// 旧数据无 templates：按 UI 语言种子中文预设，标记写回定格种子
	const seeded = profiles.migratePersistedData(raw, FALLBACK, "zh");
	assert.deepStrictEqual(
		seeded.settings.templates.map((x) => x.name),
		["解释", "举例", "反例", "自测", "复习卡"]
	);
	assert.strictEqual(seeded.migrated, true, "种子要写回，删了才不复活");
	assert.strictEqual(seeded.settings.profiles[0].apiKey, "sk-keep");
	assert.deepStrictEqual(seeded.session, sessionFixture);
	// 写回再读：不再种子、不再迁移
	const written = utils.mergePersistedData(seeded.settings, seeded.session, seeded.panel);
	assert.strictEqual(written.templates.length, 5);
	const again = profiles.migratePersistedData(written, FALLBACK, "en");
	assert.strictEqual(again.migrated, false);
	assert.strictEqual(again.settings.templates[0].name, "解释", "种子语言定格，不随 UI 变");
	// 用户删光预设（空数组）：尊重，不复活、不写回
	const emptied = profiles.migratePersistedData({ ...raw, templates: [] }, FALLBACK, "zh");
	assert.deepStrictEqual(emptied.settings.templates, []);
	assert.strictEqual(emptied.migrated, false);
	// 字段存在但损坏：清洗为空表并写回，同样不复活预设
	const broken = profiles.migratePersistedData({ ...raw, templates: "junk" }, FALLBACK, "zh");
	assert.deepStrictEqual(broken.settings.templates, []);
	assert.strictEqual(broken.migrated, true);
	// 旧扁平迁移也种子；全新默认设置自带预设
	const flat = profiles.migratePersistedData(
		{ baseUrl: "https://api.deepseek.com", apiKey: "sk-flat" },
		FALLBACK,
		"en"
	);
	assert.strictEqual(flat.settings.templates[0].name, "Explain");
	assert.strictEqual(profiles.defaultProfileSettings(FALLBACK, "DeepSeek", "zh").templates.length, 5);
});

check("templates UI 守卫：面板只有 / 选择器无模板按钮，设置页有管理区", () => {
	const view = readFileSync(new URL("../src/view.ts", import.meta.url), "utf8");
	assert.ok(view.includes("detectTemplateTrigger"), "面板靠 / 触发");
	assert.ok(view.includes('role: "listbox"'), "选择器 listbox 语义");
	assert.ok(!view.includes('t("addTemplateBtn")'), "面板无新增模板按钮");
	assert.ok(!view.includes('t("restoreTemplatesBtn")'), "面板无恢复预设按钮");
	assert.ok(!view.includes("seedPresetTemplates"), "面板不直接渲染预设按钮");
	const settings = readFileSync(new URL("../src/settings.ts", import.meta.url), "utf8");
	assert.ok(settings.includes('setName(t("templatesName"))'), "设置有模板管理区");
	assert.ok(settings.includes('t("addTemplateBtn")'), "设置可新增");
	assert.ok(settings.includes('t("restoreTemplatesBtn")'), "设置可恢复预设");
	const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
	assert.ok(css.includes(".glossnote-template-picker"), "选择器有样式");
});


// ---- 0.5.2：端点兼容/可恢复（能力检测/错误分类/安全重试一次） ----
check("detectProvider：DeepSeek/OpenAI/Ollama/custom 按主机端口模型名", () => {
	const ds = utils.detectProvider("https://api.deepseek.com", "deepseek-chat");
	assert.strictEqual(ds.kind, "deepseek");
	assert.deepStrictEqual([ds.supportsModels, ds.supportsStream, ds.supportsReasoning], [true, true, false]);
	assert.strictEqual(utils.detectProvider("https://api.deepseek.com/v1", "deepseek-reasoner").supportsReasoning, true);
	const oa = utils.detectProvider("https://api.openai.com/v1", "gpt-4o-mini");
	assert.strictEqual(oa.kind, "openai");
	assert.deepStrictEqual([oa.supportsModels, oa.supportsStream, oa.supportsReasoning], [true, true, false]);
	assert.strictEqual(utils.detectProvider("https://api.openai.com/v1", "o4-mini").supportsReasoning, true);
	assert.ok(utils.detectProvider("https://api.openai.com", "gpt-4o-mini").notes.includes("providerNoteMissingV1"));
	const ol = utils.detectProvider("http://localhost:11434/v1", "qwen3:8b");
	assert.strictEqual(ol.kind, "ollama");
	assert.strictEqual(ol.supportsReasoning, true);
	assert.strictEqual(utils.detectProvider("http://192.168.1.5:11434/v1", "llama3.1:8b").supportsReasoning, false);
	assert.strictEqual(utils.detectProvider("https://ollama.example.com/v1", "deepseek-r1:7b").kind, "ollama");
	const cu = utils.detectProvider("https://relay.example.com/v1", "some-model");
	assert.strictEqual(cu.kind, "custom");
	assert.deepStrictEqual([cu.supportsModels, cu.supportsStream, cu.supportsReasoning], [true, true, false]);
	assert.strictEqual(utils.detectProvider("https://relay.example.com/v1", "deepseek-reasoner").supportsReasoning, true, "自定义主机按模型名判思考");
	const bad = utils.detectProvider("不是地址", "x");
	assert.deepStrictEqual([bad.kind, bad.supportsModels, bad.supportsStream], ["custom", false, false]);
	assert.ok(bad.notes.includes("providerNoteInvalidUrl"));
	// 摘要中英都能渲染且含 kind
	assert.ok(utils.formatProviderCapability(ds, "en").includes("DeepSeek"));
	assert.ok(utils.formatProviderCapability(ol, "zh").includes("Ollama"));
	assert.ok(utils.formatProviderCapability(oa, "zh").includes("gpt-4o-mini"), "OpenAI 摘要明示预设模型可改");
});

check("classifyApiError：十类分类与可重试判定", () => {
	const cases = [
		[{ status: 401, message: "invalid api key" }, "auth", false],
		[{ status: 403, message: "forbidden" }, "auth", false],
		[{ status: 404, message: "model gpt-x not found" }, "model-not-found", false],
		[{ status: 400, message: "The model `x` does not exist" }, "model-not-found", false],
		[{ status: 429, message: "rate limit exceeded" }, "rate-limit", true],
		[{ status: 429, message: "insufficient_quota: billing" }, "rate-limit", false],
		[{ status: 400, message: "maximum context length is 8192 tokens" }, "context-length", false],
		[{ message: "fetch failed" }, "network", true],
		[{ message: "Failed to fetch" }, "network", true],
		[{ message: "blocked by CORS policy: No Access-Control-Allow-Origin" }, "cors", false],
		[{ message: "Request timed out (no data for 60 seconds)" }, "timeout", true],
		[{ status: 502, message: "bad gateway" }, "server", true],
		[{ status: 500, message: "" }, "server", true],
		[{ message: "The endpoint did not return JSON" }, "bad-response", false],
		[{ status: 404, message: "not found", phase: "models" }, "bad-response", false],
		[{ status: 400, message: "bad request" }, "unknown", false],
		[{ message: "something odd" }, "unknown", false],
	];
	for (const [input, category, retryable] of cases) {
		const r = utils.classifyApiError(input);
		assert.strictEqual(r.category, category, JSON.stringify(input));
		assert.strictEqual(r.retryable, retryable, JSON.stringify(input));
		assert.ok(i18n.STRINGS.en[r.guidanceKey], `指引键存在: ${r.guidanceKey}`);
		assert.ok(i18n.STRINGS.zh[r.guidanceKey], `中文指引键存在: ${r.guidanceKey}`);
	}
});

check("redactSecrets：已知 Key/Bearer/sk- 形状全抹掉", () => {
	const out = utils.redactSecrets(
		"echo Bearer sk-live-123456 and key=my-secret-key-999 sk-abcdef123456",
		"my-secret-key-999"
	);
	assert.ok(!out.includes("sk-live-123456"));
	assert.ok(!out.includes("my-secret-key-999"));
	assert.ok(!out.includes("sk-abcdef123456"));
	assert.ok(out.includes("[redacted]"));
});

check("0.5.2 UI 守卫：设置有 OpenAI 预设+能力摘要，面板走安全重试", () => {
	const settings = readFileSync(new URL("../src/settings.ts", import.meta.url), "utf8");
	assert.ok(settings.includes('presetButton(presetSetting, "OpenAI"'), "设置有 OpenAI 预设");
	assert.ok(settings.includes("https://api.openai.com/v1"));
	assert.ok(settings.includes('"gpt-4o-mini"'));
	assert.ok(settings.includes('setName(t("capabilityName"))'), "设置显示能力摘要");
	assert.ok(settings.includes("detectProvider(pendingBaseUrl, profile.model)"));
	// 0.6.5：地址打字只记 pending、失焦才写 profile 并落盘（无新地址+旧 Key 窗口）
	assert.ok(settings.includes("pendingBaseUrl = value.trim();"));
	assert.ok(!settings.includes("profile.baseUrl = value.trim();"));
	assert.ok(settings.includes("profile.baseUrl = next;"));
	const view = readFileSync(new URL("../src/view.ts", import.meta.url), "utf8");
	assert.ok(view.includes("streamChatWithRetry"), "面板发送走重试包装");
	assert.ok(view.includes('t("retryingNotice"'), "重试有提示");
	const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
	const readmeZh = readFileSync(new URL("../README.zh-CN.md", import.meta.url), "utf8");
	for (const doc of [readme, readmeZh]) {
		assert.ok(doc.includes("api.openai.com/v1") && doc.includes("gpt-4o-mini"), "README 兼容矩阵含 OpenAI");
		assert.ok(doc.includes("0.5.2"), "README 有 0.5.2 说明");
	}
});


// ---- 0.6.0：批注 → Anki 闪卡导出（flashcards.ts 纯函数） ----
const pinnedNote = [
	"# RoPE 笔记",
	"",
	"正文段落。",
	"",
	utils.formatCallout(
		"RoPE",
		[
			{ question: "什么是 RoPE？", answer: "旋转位置编码。\n第二行。" },
			{ question: "为什么用旋转？", answer: "相对位置进内积。" },
		],
		"12-28 10:00",
		"zh"
	),
	"",
	"后续正文。",
].join("\n");

check("flashcards extract：多轮批注逐轮成卡，正面问题背面回答+来源", () => {
	const { cards, annotations } = utils.extractFlashcardsFromNote(
		{ path: "10-知识/RoPE.md", content: pinnedNote },
		"zh"
	);
	assert.strictEqual(annotations, 1);
	assert.strictEqual(cards.length, 2);
	assert.strictEqual(cards[0].front, "什么是 RoPE？");
	assert.strictEqual(
		cards[0].back,
		"旋转位置编码。\n第二行。\n\n来源：[[10-知识/RoPE]]"
	);
	assert.strictEqual(cards[0].source, "10-知识/RoPE.md");
	assert.strictEqual(cards[1].front, "为什么用旋转？");
	// 英文来源行
	const en = utils.extractFlashcardsFromNote(
		{ path: "a.md", content: pinnedNote },
		"en"
	);
	assert.ok(en.cards[0].back.endsWith("Source: [[a]]"));
});

check("flashcards extract：旧版自家 [!ai] 认，通用 [!ai] 不碰", () => {
	const legacy = [
		"> [!ai]- AI问答 · 12-20 09:30",
		"> *选区：哈希表*",
		">",
		"> **问：** 哈希冲突怎么办？",
		">",
		"> 拉链法或开放寻址。",
		"",
		"> [!ai] 别人写的通用批注",
		"> **问：** 这题不该导出？",
		">",
		"> 不该。",
	].join("\n");
	const { cards, annotations } = utils.extractFlashcardsFromNote(
		{ path: "哈希.md", content: legacy },
		"zh"
	);
	assert.strictEqual(annotations, 1);
	assert.strictEqual(cards.length, 1);
	assert.strictEqual(cards[0].front, "哈希冲突怎么办？");
});

check("flashcards extract：围栏/frontmatter 里的示例不算，相邻批注拆开", () => {
	const doc = [
		"---",
		"desc: '> [!glossnote]- 示例'",
		"---",
		"```markdown",
		"> [!glossnote]- AI问答 · 12-28 10:00",
		"> **问：** 代码块里的示例题？",
		">",
		"> 不该导出。",
		"```",
		utils.formatCallout("甲", [{ question: "题一？", answer: "答一" }], "12-28 10:01", "zh"),
		utils.formatCallout("乙", [{ question: "题二？", answer: "答二" }], "12-28 10:02", "zh"),
	].join("\n");
	const { cards, annotations } = utils.extractFlashcardsFromNote(
		{ path: "x.md", content: doc },
		"zh"
	);
	assert.strictEqual(annotations, 2);
	assert.deepStrictEqual(cards.map((c) => c.front), ["题一？", "题二？"]);
	assert.ok(!cards.some((c) => c.back.includes("不该导出")));
});

check("flashcards dedupe：归一化正面+来源去重，同题异源保留", () => {
	const mk = (front, source) => ({ front, back: "答", source });
	const out = utils.dedupeFlashcards([
		mk("什么是 RoPE？", "a.md"),
		mk("什么是  rope", "a.md"), // 大小写/空白/尾问号归一后重复
		mk("什么是 RoPE？", "b.md"), // 来源不同，保留
		mk("什么是 ALiBi？", "a.md"),
	]);
	assert.strictEqual(out.length, 3);
	assert.strictEqual(utils.normalizeFlashcardFront(" Ｗｈａｔ？ "), "what");
});

check("flashcards collect：多篇汇总计数（笔记/批注/轮次/去重）", () => {
	const result = utils.collectFlashcards(
		[
			{ path: "a.md", content: pinnedNote },
			{ path: "b.md", content: "没有批注的笔记。" },
			{ path: "a.md", content: pinnedNote }, // 同源同题，2 张全去重
		],
		"zh"
	);
	assert.strictEqual(result.notesScanned, 3);
	assert.strictEqual(result.annotations, 2);
	assert.strictEqual(result.totalTurns, 4);
	assert.strictEqual(result.cards.length, 2);
	assert.strictEqual(result.duplicatesRemoved, 2);
});

check("flashcards CSV：Anki 头+标签列，引号/逗号/换行/HTML 转义", () => {
	const csv = utils.buildAnkiCsv([
		{
			front: '他说 "hi", 然后呢？',
			back: "第一行 <b>不是粗体</b> & 符号\n第二行,带逗号",
			source: "a.md",
		},
	]);
	const lines = csv.split("\n");
	assert.deepStrictEqual(lines.slice(0, 3), [
		"#separator:comma",
		"#html:true",
		"#tags column:3",
	]);
	assert.strictEqual(
		lines[3],
		'"他说 ""hi"", 然后呢？","第一行 &lt;b&gt;不是粗体&lt;/b&gt; &amp; 符号<br>第二行,带逗号",glossnote'
	);
	assert.ok(csv.endsWith("\n"));
});

check("flashcards CSV：内部去重，空卡只有文件头", () => {
	const card = { front: "题？", back: "答", source: "a.md" };
	const csv = utils.buildAnkiCsv([card, { ...card }]);
	assert.strictEqual(csv.trim().split("\n").length, 4);
	assert.strictEqual(
		utils.buildAnkiCsv([]),
		"#separator:comma\n#html:true\n#tags column:3\n"
	);
});

check("flashcards 路径清洗：默认/补后缀/反斜杠，拒 .. 与 .obsidian", () => {
	assert.strictEqual(utils.sanitizeFlashcardExportPath(""), "glossnote-flashcards.csv");
	assert.strictEqual(utils.sanitizeFlashcardExportPath("  "), "glossnote-flashcards.csv");
	assert.strictEqual(
		utils.sanitizeFlashcardExportPath("复习\\anki 导出"),
		"复习/anki 导出.csv"
	);
	assert.strictEqual(
		utils.sanitizeFlashcardExportPath("/exports/cards.CSV"),
		"exports/cards.CSV"
	);
	// 填到已有笔记名只会写 .md.csv，绝不覆盖笔记
	assert.strictEqual(utils.sanitizeFlashcardExportPath("RoPE.md"), "RoPE.md.csv");
	assert.strictEqual(utils.sanitizeFlashcardExportPath("../外面.csv"), null);
	assert.strictEqual(utils.sanitizeFlashcardExportPath("a/../../b.csv"), null);
	assert.strictEqual(utils.sanitizeFlashcardExportPath(".obsidian/x.csv"), null);
	assert.strictEqual(utils.sanitizeFlashcardExportPath("a:b.csv"), null);
});

check("flashcards 来源 wikilink：去 .md，| 与 [] 不破坏语法", () => {
	assert.strictEqual(utils.sourceWikilink("10-知识/RoPE.md"), "[[10-知识/RoPE]]");
	assert.strictEqual(utils.sourceWikilink("a|b[1].md"), "[[a b 1]]");
});

check("flashcards 迁移：旧数据回退默认路径，自定义保留，坏类型修复", () => {
	const base = {
		profiles: [{ id: "default", name: "DeepSeek", ...FALLBACK }],
		activeProfileId: "default",
		templates: [],
	};
	const old = profiles.migratePersistedData(base, FALLBACK, "zh");
	assert.strictEqual(old.settings.flashcardExportPath, "glossnote-flashcards.csv");
	const custom = profiles.migratePersistedData(
		{ ...base, flashcardExportPath: "复习/cards.csv" },
		FALLBACK,
		"zh"
	);
	assert.strictEqual(custom.settings.flashcardExportPath, "复习/cards.csv");
	const broken = profiles.migratePersistedData(
		{ ...base, flashcardExportPath: 42 },
		FALLBACK,
		"zh"
	);
	assert.strictEqual(broken.settings.flashcardExportPath, "glossnote-flashcards.csv");
	assert.strictEqual(broken.migrated, true);
	// Key 不受影响
	assert.strictEqual(broken.settings.profiles[0].apiKey, FALLBACK.apiKey);
});

check("0.6.0 UI 守卫：命令+设置按钮+路径输入，i18n 双语齐全", () => {
	const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
	assert.ok(main.includes('id: "export-flashcards-vault"'), "全库导出命令");
	assert.ok(main.includes('id: "export-flashcards-current"'), "当前笔记导出命令");
	assert.ok(main.includes("collectFlashcards(notes, this.locale)"));
	assert.ok(main.includes("buildAnkiCsv(result.cards)"));
	const settings = readFileSync(new URL("../src/settings.ts", import.meta.url), "utf8");
	assert.ok(settings.includes('setName(t("flashcardsName"))'), "设置有导出区");
	assert.ok(settings.includes('exportFlashcards("vault")'), "设置全库按钮");
	assert.ok(settings.includes('exportFlashcards("current")'), "设置当前笔记按钮");
	assert.ok(settings.includes("flashcardExportPath"), "设置路径输入");
	for (const key of [
		"cmdExportFlashcardsVault",
		"cmdExportFlashcardsCurrent",
		"flashcardsName",
		"noticeFlashcardExported",
		"noticeFlashcardNone",
	]) {
		assert.ok(i18n.t(key, undefined, "en") !== key, `en ${key}`);
		assert.ok(i18n.t(key, undefined, "zh") !== key, `zh ${key}`);
	}
	const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
	const readmeZh = readFileSync(new URL("../README.zh-CN.md", import.meta.url), "utf8");
	for (const doc of [readme, readmeZh]) {
		assert.ok(doc.includes("0.6.0"), "README 有 0.6.0 说明");
		assert.ok(doc.includes("glossnote-flashcards.csv"), "README 写默认导出文件");
	}
	const smoke = readFileSync(new URL("../docs/SMOKE.md", import.meta.url), "utf8");
	assert.ok(smoke.includes("0.6.0"), "SMOKE 有闪卡导出条目");
});


// ---- 0.6.1：答案替换/插入正文 + diff + 可撤销（apply.ts 纯函数） ----
const applyCtx = (over = {}) => ({
	selectedText: "RoPE",
	paragraph: "RoPE 是一种位置编码。",
	headingPath: [],
	filePath: "笔记.md",
	...over,
});
const applyNote = "# 标题\n\nRoPE 是一种位置编码。\n\n下一段。\n";

check("apply replace 阅读模式：段落+选区唯一匹配，替换且 diff 有删有增", () => {
	const r = utils.planApply(applyNote, applyCtx(), "旋转位置编码", "replace");
	assert.ok(r.ok);
	assert.strictEqual(
		r.plan.afterContent,
		"# 标题\n\n旋转位置编码 是一种位置编码。\n\n下一段。\n"
	);
	assert.strictEqual(r.plan.removedText, "RoPE");
	assert.ok(r.plan.diff.some((d) => d.type === "remove" && d.text.includes("RoPE")));
	assert.ok(r.plan.diff.some((d) => d.type === "add" && d.text.includes("旋转位置编码")));
	assert.ok(r.plan.diff.some((d) => d.type === "context"));
});

check("apply insert-paragraph：段落后成块插入，空行分隔不粘连", () => {
	const r = utils.planApply(applyNote, applyCtx(), "补充说明。", "insert-paragraph");
	assert.ok(r.ok);
	assert.strictEqual(
		r.plan.afterContent,
		"# 标题\n\nRoPE 是一种位置编码。\n\n补充说明。\n\n下一段。\n"
	);
	// 段落就在文末（无结尾换行）
	const tail = utils.planApply("RoPE 是一种位置编码。", applyCtx(), "补充。", "insert-paragraph");
	assert.ok(tail.ok);
	assert.strictEqual(tail.plan.afterContent, "RoPE 是一种位置编码。\n\n补充。\n");
	// 下一行无空行紧贴正文
	const tight = utils.planApply("RoPE 是一种位置编码。\n下一段。\n", applyCtx(), "补充。", "insert-paragraph");
	assert.ok(tight.ok);
	assert.strictEqual(tight.plan.afterContent, "RoPE 是一种位置编码。\n\n补充。\n\n下一段。\n");
});

check("apply insert-selection：紧跟选区成新段落，选区后原文另起一段", () => {
	const r = utils.planApply(applyNote, applyCtx(), "展开讲。", "insert-selection");
	assert.ok(r.ok);
	assert.strictEqual(
		r.plan.afterContent,
		"# 标题\n\nRoPE\n\n展开讲。\n\n 是一种位置编码。\n\n下一段。\n"
	);
});

check("apply 编辑模式精确位置：选区两端空白保留，段落内同词多处也能定位", () => {
	const note = "RoPE 与 RoPE 对比。\n";
	const ctx = applyCtx({
		paragraph: "RoPE 与 RoPE 对比。",
		paragraphEndLine: 0,
		selectionLine: 0,
		selectionFrom: { line: 0, ch: 6 },
		selectionTo: { line: 0, ch: 11 }, // " RoPE" 带前导空格
	});
	const r = utils.planApply(note, ctx, "ALiBi", "replace");
	assert.ok(r.ok);
	assert.strictEqual(r.plan.afterContent, "RoPE 与 ALiBi 对比。\n");
});

check("apply 漂移守卫：精确位置对不上/段落被改/段落消失都拒绝不猜", () => {
	const exact = applyCtx({
		paragraphEndLine: 2,
		selectionLine: 2,
		selectionFrom: { line: 2, ch: 0 },
		selectionTo: { line: 2, ch: 4 },
	});
	// 选区处文本已变
	assert.deepStrictEqual(
		utils.planApply("# 标题\n\nALiBi 是一种位置编码。\n", exact, "x", "replace"),
		{ ok: false, reason: "drift" }
	);
	// 选区没变但段落其余部分被改
	assert.deepStrictEqual(
		utils.planApply("# 标题\n\nRoPE 改过了。\n", exact, "x", "replace"),
		{ ok: false, reason: "drift" }
	);
	// 0.6.5：笔记被外部截短、选区行号越界 -> drift 拒绝，不抛 TypeError
	const far = applyCtx({
		paragraphEndLine: 250,
		selectionLine: 250,
		selectionFrom: { line: 250, ch: 0 },
		selectionTo: { line: 250, ch: 4 },
	});
	assert.deepStrictEqual(
		utils.planApply("# 标题\n\n短笔记。\n", far, "x", "replace"),
		{ ok: false, reason: "drift" }
	);
	// 阅读模式：段落消失
	assert.deepStrictEqual(
		utils.planApply("完全不同的笔记。\n", applyCtx(), "x", "replace"),
		{ ok: false, reason: "paragraph-not-found" }
	);
	// 空回答
	assert.deepStrictEqual(utils.planApply(applyNote, applyCtx(), "  ", "replace"), {
		ok: false,
		reason: "empty-answer",
	});
});

check("apply 歧义守卫：同段落重复/选区同段多处拒绝，insert-paragraph 不需选区唯一", () => {
	const dupPara = "RoPE 是一种位置编码。\n\nRoPE 是一种位置编码。\n";
	assert.deepStrictEqual(utils.planApply(dupPara, applyCtx(), "x", "replace"), {
		ok: false,
		reason: "paragraph-ambiguous",
	});
	const dupSel = applyCtx({ paragraph: "RoPE 与 RoPE 对比。" });
	assert.deepStrictEqual(
		utils.planApply("RoPE 与 RoPE 对比。\n", dupSel, "x", "replace"),
		{ ok: false, reason: "selection-ambiguous" }
	);
	// 插入段落后不依赖选区唯一性，同段多处选区仍可插
	const ok = utils.planApply("RoPE 与 RoPE 对比。\n", dupSel, "补充。", "insert-paragraph");
	assert.ok(ok.ok);
	// 选区不在段落里
	assert.deepStrictEqual(
		utils.planApply(applyNote, applyCtx({ selectedText: "不存在的词" }), "x", "replace"),
		{ ok: false, reason: "selection-not-found" }
	);
});

check("apply 段落退化为选区（阅读反查失败上下文）：全文唯一才写", () => {
	const ctx = applyCtx({ paragraph: "RoPE" });
	const r = utils.planApply(applyNote, ctx, "旋转位置编码", "replace");
	assert.ok(r.ok);
	assert.ok(r.plan.afterContent.includes("旋转位置编码 是一种位置编码。"));
	assert.deepStrictEqual(
		utils.planApply("RoPE 和 RoPE。\n", ctx, "x", "replace"),
		{ ok: false, reason: "selection-ambiguous" }
	);
});

check("apply CRLF 笔记：写回恢复 CRLF，不悄悄改行尾", () => {
	const note = applyNote.replace(/\n/g, "\r\n");
	const r = utils.planApply(note, applyCtx(), "补充说明。", "insert-paragraph");
	assert.ok(r.ok);
	assert.ok(!/(?<!\r)\n/.test(r.plan.afterContent), "无裸 LF");
	assert.ok(r.plan.afterContent.includes("补充说明。\r\n"));
	assert.strictEqual(r.plan.beforeContent, note);
});

check("apply 未闭合围栏：insert-paragraph 无安全位置拒绝", () => {
	const note = "```python\nRoPE 是一种位置编码。\n";
	const ctx = applyCtx({ paragraph: "```python\nRoPE 是一种位置编码。" });
	assert.deepStrictEqual(utils.planApply(note, ctx, "x", "insert-paragraph"), {
		ok: false,
		reason: "unsafe-location",
	});
});

check("diffLines：上下文/删除/加入，相同行不误标", () => {
	assert.deepStrictEqual(utils.diffLines(["a", "b", "c"], ["a", "x", "c", "d"]), [
		{ type: "context", text: "a" },
		{ type: "remove", text: "b" },
		{ type: "add", text: "x" },
		{ type: "context", text: "c" },
		{ type: "add", text: "d" },
	]);
	assert.deepStrictEqual(utils.diffLines([], ["新行"]), [{ type: "add", text: "新行" }]);
});

check("undo 快照：未再改动恢复原文，改过返回 null 不吞新编辑", () => {
	const r = utils.planApply(applyNote, applyCtx(), "旋转位置编码", "replace");
	assert.ok(r.ok);
	const snap = utils.makeUndoSnapshot("笔记.md", r.plan, 123);
	assert.strictEqual(snap.filePath, "笔记.md");
	assert.deepStrictEqual(snap.range, r.plan.range);
	assert.strictEqual(utils.planUndo(r.plan.afterContent, snap), applyNote);
	assert.strictEqual(utils.planUndo(r.plan.afterContent + "又改了一句。\n", snap), null);
	assert.strictEqual(utils.planUndo(applyNote, snap), null);
});

check("0.6.1 UI 守卫：每轮动作+diff 弹窗+撤销命令/按钮，i18n 双语齐全", () => {
	const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
	assert.ok(main.includes('id: "undo-answer-apply"'), "撤销命令");
	assert.ok(main.includes("planAnswerApply"), "计划入口");
	assert.ok(main.includes("content !== plan.beforeContent"), "确认时全文比对防预览期改动");
	assert.ok(main.includes("selectionFrom"), "编辑模式捕获精确选区");
	const view = readFileSync(new URL("../src/view.ts", import.meta.url), "utf8");
	assert.ok(view.includes("renderAnswerActions"), "每轮回答动作行");
	assert.ok(view.includes("DiffPreviewModal"), "diff 预览弹窗");
	assert.ok(view.includes("undoLastApply"), "面板撤销按钮");
	for (const key of [
		"applyReplaceBtn",
		"applyInsertParagraphBtn",
		"applyInsertSelectionBtn",
		"diffConfirmBtn",
		"undoApplyBtn",
		"cmdUndoApply",
		"noticeApplyChanged",
		"noticeUndoChanged",
	]) {
		assert.ok(i18n.t(key, undefined, "en") !== key, `en ${key}`);
		assert.ok(i18n.t(key, undefined, "zh") !== key, `zh ${key}`);
	}
	const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
	const readmeZh = readFileSync(new URL("../README.zh-CN.md", import.meta.url), "utf8");
	for (const doc of [readme, readmeZh]) {
		assert.ok(doc.includes("0.6.1"), "README 有 0.6.1 说明");
	}
	const smoke = readFileSync(new URL("../docs/SMOKE.md", import.meta.url), "utf8");
	assert.ok(smoke.includes("0.6.1"), "SMOKE 有答案写回条目");
});

check("0.6.2 UI 守卫：PDF DOM 选区+兜底命令+伴随笔记钉回，i18n 双语齐全", () => {
	const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
	assert.ok(main.includes('id: "ask-pdf-text"'), "PDF 兜底命令");
	assert.ok(main.includes(".page[data-page-number]"), "DOM 页容器读页码");
	assert.ok(main.includes("pdfSelectionIn"), "PDF 选区判定");
	assert.ok(main.includes("PdfAskModal"), "粘贴/填页码弹窗");
	assert.ok(main.includes("ctx.pdfSource"), "钉回走伴随笔记分支");
	const view = readFileSync(new URL("../src/view.ts", import.meta.url), "utf8");
	assert.ok(view.includes("pdfSource: ctx.pdfSource"), "首轮消息带 PDF 来源");
	assert.ok(view.includes("noticePinnedPdf"), "钉回伴随笔记通知");
	for (const key of [
		"cmdAskPdf",
		"pdfModalTitle",
		"noticePinnedPdf",
		"pinHintPdf",
		"ctxPdfSource",
		"noticePdfPageInvalid",
	]) {
		assert.ok(i18n.t(key, undefined, "en") !== key, `en ${key}`);
		assert.ok(i18n.t(key, undefined, "zh") !== key, `zh ${key}`);
	}
	for (const doc of [
		readFileSync(new URL("../README.md", import.meta.url), "utf8"),
		readFileSync(new URL("../README.zh-CN.md", import.meta.url), "utf8"),
		readFileSync(new URL("../docs/SMOKE.md", import.meta.url), "utf8"),
	]) {
		assert.ok(doc.includes("0.6.2"), "文档有 0.6.2 说明");
		assert.ok(doc.includes("#page="), "文档有页引用说明");
	}
});


check("0.6.3 UI 守卫：加入上下文命令+浮动按钮+chips+首轮带片段，i18n 双语齐全", () => {
	const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
	assert.ok(main.includes('id: "add-selection-to-context"'), "加入上下文命令");
	assert.ok(main.includes("floatAddBtn"), "浮动 +上下文 按钮");
	assert.ok(main.includes("addPdfToContext"), "PDF 选区可加入");
	assert.ok(main.includes("onAddToContext"), "PDF 粘贴弹窗可加入");
	const view = readFileSync(new URL("../src/view.ts", import.meta.url), "utf8");
	assert.ok(view.includes("addFragmentSelection"), "面板加入片段");
	assert.ok(view.includes("glossnote-fragment-chip"), "chips 列表 UI");
	assert.ok(view.includes("fragments: this.fragments.map(cloneFragment)"), "首轮/持久化带片段");
	assert.ok(view.includes("previewFragments"), "发送预览含片段");
	for (const key of [
		"cmdAddFragment",
		"addFragmentBtn",
		"fragmentsLabel",
		"noticeFragmentAdded",
		"noticeFragmentDuplicate",
		"noticeFragmentFullCount",
		"noticeFragmentFullChars",
		"noticeFragmentLocked",
		"ctxFragment",
	]) {
		assert.ok(i18n.t(key, undefined, "en") !== key, `en ${key}`);
		assert.ok(i18n.t(key, undefined, "zh") !== key, `zh ${key}`);
	}
	for (const doc of [
		readFileSync(new URL("../README.md", import.meta.url), "utf8"),
		readFileSync(new URL("../README.zh-CN.md", import.meta.url), "utf8"),
		readFileSync(new URL("../docs/SMOKE.md", import.meta.url), "utf8"),
	]) {
		assert.ok(doc.includes("0.6.3"), "文档有 0.6.3 说明");
	}
});

// 假 SSE 服务器第二幕：重试场景计数
const retryCounts = {};
const retryServer = createServer((req, res) => {
	let body = "";
	req.on("data", (c) => (body += c));
	req.on("end", () => {
		const route = req.url.replace("/chat/completions", "");
		retryCounts[route] = (retryCounts[route] ?? 0) + 1;
		const n = retryCounts[route];
		if (route === "/flaky-429") {
			if (n === 1) {
				res.writeHead(429, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: { message: "rate limit exceeded" } }));
			} else {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				res.write(deltaFrame("重试成功"));
				res.end("data: [DONE]\n\n");
			}
		} else if (route === "/auth-401") {
			res.writeHead(401, { "Content-Type": "application/json" });
			// 故意回显 Key：错误信息里绝不能出现
			res.end(JSON.stringify({ error: { message: "invalid api key: Bearer sk-secret-999" } }));
		} else if (route === "/partial-error") {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			res.write(deltaFrame("已流出"));
			setTimeout(() => {
				res.end(sse({ error: { message: "rate limit exceeded upstream" } }));
			}, 10);
		} else if (route === "/flaky-timeout") {
			if (n === 1) {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				// 不发任何数据：靠空闲超时（未收到增量，可重试）
			} else {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				res.write(deltaFrame("超时后成功"));
				res.end("data: [DONE]\n\n");
			}
		} else {
			res.writeHead(404);
			res.end("not found");
		}
	});
});
await new Promise((resolve) => retryServer.listen(0, "127.0.0.1", resolve));
const retryPort = retryServer.address().port;
const retryProfileFor = (route, extra = {}) => ({
	id: "default",
	name: "测试",
	baseUrl: `http://127.0.0.1:${retryPort}${route}`,
	apiKey: "sk-secret-999",
	model: "test-model",
	systemPrompt: "p",
	temperature: 0.7,
	...extra,
});
try {
	await checkAsync("streamChatWithRetry：429 未收到增量自动重试一次成功", async () => {
		const retries = [];
		const full = await ai.streamChatWithRetry(
			retryProfileFor("/flaky-429"),
			msgs,
			() => {},
			undefined,
			undefined,
			{ retryDelayMs: 0, onRetry: (info) => retries.push(info.category) }
		);
		assert.strictEqual(full, "重试成功");
		assert.strictEqual(retryCounts["/flaky-429"], 2, "恰好发两次");
		assert.deepStrictEqual(retries, ["rate-limit"]);
	});

	await checkAsync("streamChatWithRetry：401 不重试且错误不含 Key、带指引", async () => {
		await assert.rejects(
			ai.streamChatWithRetry(retryProfileFor("/auth-401"), msgs, () => {}, undefined, undefined, { retryDelayMs: 0 }),
			(e) => {
				assert.strictEqual(e.category, "auth");
				assert.strictEqual(e.retryable, false);
				assert.ok(!e.message.includes("sk-secret-999"), "错误信息不含 Key");
				assert.ok(e.message.includes("Next step:"), "带下一步指引");
				return true;
			}
		);
		assert.strictEqual(retryCounts["/auth-401"], 1, "401 只发一次");
	});

	await checkAsync("streamChatWithRetry：已流出部分再报错不重试（防重复）", async () => {
		const seen = [];
		await assert.rejects(
			ai.streamChatWithRetry(
				retryProfileFor("/partial-error"),
				msgs,
				(d) => seen.push(d),
				undefined,
				undefined,
				{ retryDelayMs: 0 }
			),
			/rate limit exceeded upstream/
		);
		assert.deepStrictEqual(seen, ["已流出"], "增量只回调一次");
		assert.strictEqual(retryCounts["/partial-error"], 1, "部分流出后不重试");
	});

	await checkAsync("streamChatWithRetry：首字节前空闲超时重试一次成功", async () => {
		const full = await ai.streamChatWithRetry(
			retryProfileFor("/flaky-timeout"),
			msgs,
			() => {},
			undefined,
			undefined,
			{ retryDelayMs: 0, idleTimeoutMs: 150 }
		);
		assert.strictEqual(full, "超时后成功");
		assert.strictEqual(retryCounts["/flaky-timeout"], 2);
	});
} finally {
	retryServer.closeAllConnections?.();
	await new Promise((resolve) => retryServer.close(resolve));
}

// ---- 0.6.6：API Key SecretStorage 迁移（secrets.ts 纯函数） ----
const secretsOutfile = path.join(here, ".secrets.bundle.mjs");
await esbuild.build({
	entryPoints: [path.join(here, "..", "src", "secrets.ts")],
	bundle: true,
	format: "esm",
	platform: "node",
	outfile: secretsOutfile,
});
const secrets = await import(secretsOutfile);
const prof = (id, apiKey, secretId) => ({
	id, name: id, baseUrl: "https://api.deepseek.com", apiKey,
	...(secretId ? { secretId } : {}),
	model: "m", systemPrompt: "p", temperature: 0.7,
});
const fakeStore = (initial = {}) => {
	const map = new Map(Object.entries(initial));
	return { map, getSecret: (id) => map.get(id) ?? null, setSecret: (id, v) => map.set(id, v) };
};

check("secrets：明文 Key 迁入 SecretStorage，落盘版只留 secretId", () => {
	const store = fakeStore();
	const r = secrets.resolveProfileSecrets([prof("default", "sk-plain")], store);
	assert.strictEqual(r.migrated, 1);
	assert.strictEqual(r.failed, 0);
	assert.strictEqual(r.needsPersist, true);
	assert.strictEqual(r.profiles[0].apiKey, "sk-plain", "内存保留 Key 发请求");
	assert.strictEqual(r.profiles[0].secretId, "glossnote-default");
	assert.strictEqual(store.map.get("glossnote-default"), "sk-plain");
	const prep = secrets.prepareProfilesForPersist(r.profiles, store);
	assert.strictEqual(prep.forDisk[0].apiKey, "", "data.json 明文清掉");
	assert.strictEqual(prep.forDisk[0].secretId, "glossnote-default");
	assert.strictEqual(prep.profiles[0].apiKey, "sk-plain");
});

check("secrets：重启从 secretId 读回 Key；换设备读不到保持空", () => {
	const store = fakeStore({ "glossnote-default": "sk-stored" });
	const r = secrets.resolveProfileSecrets([prof("default", "", "glossnote-default")], store);
	assert.strictEqual(r.profiles[0].apiKey, "sk-stored");
	assert.strictEqual(r.needsPersist, false);
	const empty = secrets.resolveProfileSecrets(
		[prof("default", "", "glossnote-default")], fakeStore());
	assert.strictEqual(empty.profiles[0].apiKey, "", "secret 不随同步，读不到不编造");
});

check("secrets：迁移失败保留明文，绝不丢 Key", () => {
	const broken = { getSecret: () => null, setSecret: () => { throw new Error("no"); } };
	const r = secrets.resolveProfileSecrets([prof("default", "sk-plain")], broken);
	assert.strictEqual(r.failed, 1);
	assert.strictEqual(r.migrated, 0);
	const prep = secrets.prepareProfilesForPersist(r.profiles, broken);
	assert.strictEqual(prep.failed, 1);
	assert.strictEqual(prep.forDisk[0].apiKey, "sk-plain", "失败时明文落盘");
	// 写进去读不回（核对不一致）同样算失败
	const lying = { getSecret: () => "other", setSecret: () => {} };
	assert.strictEqual(secrets.prepareProfilesForPersist([prof("default", "sk-x")], lying).forDisk[0].apiKey, "sk-x");
});

check("secrets：旧版 Obsidian 无 SecretStorage 时明文回退原样", () => {
	const input = [prof("default", "sk-plain")];
	const r = secrets.resolveProfileSecrets(input, null);
	assert.strictEqual(r.profiles, input);
	assert.strictEqual(r.needsPersist, false);
	const prep = secrets.prepareProfilesForPersist(input, null);
	assert.strictEqual(prep.forDisk[0].apiKey, "sk-plain");
});

check("secrets：清 Key 同步清 secret，旧 Key 不复活", () => {
	const store = fakeStore({ "glossnote-default": "sk-old" });
	const prep = secrets.prepareProfilesForPersist([prof("default", "", "glossnote-default")], store);
	assert.strictEqual(store.map.get("glossnote-default"), "");
	assert.strictEqual(prep.forDisk[0].apiKey, "");
});

check("secrets：重复/非法 secretId 重新分配，不串 Key", () => {
	const store = fakeStore();
	const r = secrets.resolveProfileSecrets(
		[prof("default", "sk-a", "glossnote-default"), prof("profile-2", "sk-b", "glossnote-default"), prof("profile-3", "sk-c", "Bad ID!")],
		store);
	const ids = r.profiles.map((p) => p.secretId);
	assert.strictEqual(new Set(ids).size, 3, "secretId 去重");
	assert.ok(ids.every((id) => secrets.isValidSecretId(id)));
	assert.strictEqual(store.map.get(ids[0]), "sk-a");
	assert.strictEqual(store.map.get(ids[1]), "sk-b");
	assert.strictEqual(store.map.get(ids[2]), "sk-c");
});

check("secrets：profiles 迁移保留 secretId，复制配置不共用 secretId", () => {
	const r = profiles.migrateProfileSettings(
		{ profiles: [{ id: "default", name: "D", baseUrl: "https://api.deepseek.com", apiKey: "", secretId: "glossnote-default", model: "m", systemPrompt: "p", temperature: 0.7 }], activeProfileId: "default" },
		FALLBACK);
	assert.strictEqual(r.settings.profiles[0].secretId, "glossnote-default");
	const added = profiles.addProfile(r.settings,
		{ baseUrl: "https://api.deepseek.com", apiKey: "sk-a", secretId: "glossnote-default", model: "m", systemPrompt: "p", temperature: 0.7 },
		"副本");
	assert.strictEqual(added.profile.secretId, undefined, "复制不共用引用，落盘时另分配");
});

console.log(`\n全部 ${passed} 个测试通过`);
