// Markdown 结构纯函数（0.3.2 从 utils.ts 纯搬移拆出）：标题/围栏/表格感知、
// 段落提取、Callout 格式化与解析、钉回定位与移动、阅读模式反查。
// 不依赖 Obsidian API，可直接用 Node 做单元测试。
import type { Turn } from "./session";
import { t, type Locale } from "./i18n";

/**
 * 行尾处理：Windows 笔记常见 CRLF。定位/插入算法统一在 LF 世界里算，
 * 写回时恢复原文的行尾风格，避免把整篇笔记的行尾悄悄改掉，
 * 也避免 CRLF 行尾的 \r 让段落原文比较失败、钉回定位不到。
 */
export function normalizeEol(text: string): string {
	return text.replace(/\r\n?/g, "\n");
}
function detectEol(content: string): string {
	return content.includes("\r\n") ? "\r\n" : "\n";
}
function restoreEol(text: string, eol: string): string {
	return eol === "\n" ? text : text.replace(/\n/g, eol);
}

/**
 * 解析 ATX 标题（CommonMark 4.2）：允许 0~3 个前导空格；
 * 闭合 # 序列必须前面有空白才剥离（`# C#` 的标题是「C#」不是「C」）；
 * `#5` 不是标题，空标题 `##` 是标题（text 为空，仍是小节边界）。
 */
export function parseHeading(
	line: string
): { level: number; text: string } | null {
	const m = normalizeEol(line).match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/);
	if (!m) return null;
	const text = (m[2] ?? "").replace(/(?:^|[ \t]+)#+$/, "").trim();
	return { level: m[1].length, text };
}

/**
 * YAML frontmatter（笔记属性区）的闭合行下标，无 frontmatter 返回 -1。
 * 判定与 Obsidian 一致（第五轮评审对照 obsidian.asar 核实）：
 * 第 0 行（去 BOM）恰为 --- 才开启，闭合只认整行恰为 ---；
 * 不 trim、不认 YAML 文档结束符 ...、不认 TOML +++（Obsidian 都不支持，
 * 认了会把批注写进 Obsidian 眼里的真属性区）。未闭合不算属性区。
 * 属性区必须待在文件最开头，任何插入/移动都不能越过或写进它。
 */
export function frontmatterEnd(lines: string[]): number {
	if (lines.length < 2) return -1;
	if (lines[0].replace(/^\uFEFF/, "") !== "---") return -1;
	for (let i = 1; i < lines.length; i++) {
		if (lines[i] === "---") return i;
	}
	return -1;
}

/**
 * Setext 标题（CommonMark 4.3）：段落文本行紧跟 ===（H1）或 ---（H2）下划线。
 * 返回标题信息（含文本行 start 与下划线行 end），不是 Setext 标题返回 null。
 * 排除：空行、ATX 标题、围栏标记、引用行、表格行、下划线行本身；
 * --- 下划线与 frontmatter/分隔线靠上下文区分（上一行是正文才算标题）。
 */
export function parseSetextHeading(
	lines: string[],
	i: number
): { level: number; text: string; start: number; end: number } | null {
	if (i < 0 || i + 1 >= lines.length) return null;
	const text = lines[i].trim();
	if (text === "") return null;
	if (parseHeading(lines[i]) || fenceMarker(lines[i])) return null;
	if (/^ {0,3}>/.test(lines[i])) return null;
	// 列表项紧跟 --- 是列表+分隔线（CommonMark 4.3），不是 Setext H2
	if (/^ {0,3}(?:[-*+]|\d+[.)])[ \t]+/.test(lines[i])) return null;
	if (/^ {0,3}(=+|-+)[ \t]*$/.test(lines[i])) return null;
	if (lines[i].includes("|") && tableRangeAt(lines, i)) return null;
	const m = lines[i + 1].match(/^ {0,3}(=+|-+)[ \t]*$/);
	if (!m) return null;
	return { level: m[1][0] === "=" ? 1 : 2, text, start: i, end: i + 1 };
}

/** 某行是不是标题的一部分（ATX 行 / Setext 文本行 / Setext 下划线行） */
function isHeadingLine(lines: string[], i: number): boolean {
	if (i < 0 || i >= lines.length) return false;
	if (parseHeading(lines[i])) return true;
	if (parseSetextHeading(lines, i)) return true;
	// 下划线行：上一行构成 Setext 标题时本行也是标题的一部分
	return parseSetextHeading(lines, i - 1) !== null;
}

/** 扫描范围内的全部标题（ATX + Setext），跳过 frontmatter 与围栏内部 */
function scanHeadings(
	lines: string[]
): { level: number; text: string; start: number; end: number }[] {
	const fmEnd = frontmatterEnd(lines);
	const fences = fenceRanges(lines);
	// 预计算逐行布尔表，避免每行对围栏数组做 some() 扫描（长笔记 O(n²)）
	const fenceLine = new Array<boolean>(lines.length).fill(false);
	for (const r of fences) for (let i = r.start; i <= r.end; i++) fenceLine[i] = true;
	const inFence = (i: number) => fenceLine[i] === true;
	const out: { level: number; text: string; start: number; end: number }[] = [];
	for (let i = fmEnd + 1; i < lines.length; i++) {
		if (inFence(i)) continue;
		const atx = parseHeading(lines[i]);
		if (atx) {
			out.push({ ...atx, start: i, end: i });
			continue;
		}
		const setext = parseSetextHeading(lines, i);
		if (setext) {
			out.push(setext);
			i = setext.end; // 跳过下划线行
		}
	}
	return out;
}

/**
 * 计算某一行所在的标题路径。
 * 例：文档里有「## 原理深挖」和「### 位置编码」，目标行在它们下面，
 * 返回 ["原理深挖", "位置编码"]。
 * 原理：从头扫到目标行，维护一个栈；遇到标题就把同级及更深的旧标题弹出，再压入新标题。
 */
export function headingPath(lines: string[], uptoLine: number): string[] {
	const stack: { level: number; text: string }[] = [];
	const end = Math.min(uptoLine, lines.length - 1);
	// scanHeadings 跳过属性区与围栏内部，ATX + Setext 都认
	for (const h of scanHeadings(lines)) {
		if (h.start > end) break;
		while (stack.length > 0 && stack[stack.length - 1].level >= h.level) {
			stack.pop();
		}
		if (h.text !== "") stack.push(h); // 空标题只作边界，不进路径
	}
	return stack.map((s) => s.text);
}

/**
 * 围栏标记行（CommonMark 4.5）：0~3 个前导空格后 ``` 或 ~~~。
 * 反引号围栏的 info string 不能含反引号，所以独占一行的行内代码
 * ```foo``` 不是围栏开始，只是普通段落，绝不能把后续整篇当代码块。
 * rest 是标记后的剩余部分：闭围栏时只允许空白（见 fenceRanges）。
 */
function fenceMarker(
	line: string
): { ch: string; len: number; rest: string } | null {
	const m = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
	if (!m) return null;
	if (m[1][0] === "`" && m[2].includes("`")) return null;
	return { ch: m[1][0], len: m[1].length, rest: m[2] };
}

export interface FenceRange {
	/** 开围栏行 */
	start: number;
	/** 闭围栏行；未闭合时为最后一行 */
	end: number;
	closed: boolean;
	/** 开围栏标记，如 ``` */
	marker: string;
}

/** 扫描全文所有围栏代码块的范围（闭合规则：同字符、长度不小于开围栏） */
export function fenceRanges(lines: string[]): FenceRange[] {
	const ranges: FenceRange[] = [];
	let open: { start: number; ch: string; len: number } | null = null;
	// 属性区里的缩进 ``` 是 YAML 块标量内容，不是围栏：跳过 frontmatter，
	// 否则会与正文代码块错误配对、整篇标题/定位失效（第五轮评审）
	for (let i = frontmatterEnd(lines) + 1; i < lines.length; i++) {
		const marker = fenceMarker(lines[i]);
		if (!marker) continue;
		if (!open) {
			open = { start: i, ch: marker.ch, len: marker.len };
		} else if (
			marker.ch === open.ch &&
			marker.len >= open.len &&
			marker.rest.trim() === "" // 闭围栏标记后只允许空白，```xxx 不是闭合
		) {
			ranges.push({
				start: open.start,
				end: i,
				closed: true,
				marker: open.ch.repeat(open.len),
			});
			open = null;
		}
	}
	if (open) {
		ranges.push({
			start: open.start,
			end: lines.length - 1,
			closed: false,
			marker: open.ch.repeat(open.len),
		});
	}
	return ranges;
}

/**
 * 行索引：一次线性扫描预计算 frontmatter 末行、围栏范围、标题行集合，
 * 供 paragraphAt/locateSelectionLine/safeInsertLine 内部复用。
 * 旧实现扩展段落时每行重扫全文 fenceRanges，长笔记 O(n²) 卡主线程
 * （第七轮评审实测 6000 行 533ms、2000 段反查 241ms）。
 */
interface LineIndex {
	fmEnd: number;
	fences: FenceRange[];
	headingLine: boolean[];
}

function buildLineIndex(lines: string[]): LineIndex {
	const headingLine = new Array<boolean>(lines.length).fill(false);
	for (const h of scanHeadings(lines)) {
		for (let i = h.start; i <= h.end; i++) headingLine[i] = true;
	}
	return { fmEnd: frontmatterEnd(lines), fences: fenceRanges(lines), headingLine };
}

/** 用预计算围栏二分查找某行所在围栏（围栏按 start 升序且不重叠） */
function fenceInIndex(idx: LineIndex, line: number): FenceRange | null {
	let lo = 0;
	let hi = idx.fences.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const r = idx.fences[mid];
		if (line < r.start) hi = mid - 1;
		else if (line > r.end) lo = mid + 1;
		else return r;
	}
	return null;
}

/**
 * 某一行所在的 Markdown 表格范围：连续含 | 的非空行，且其中有分隔行
 * （如 | --- | --- |）。普通带竖线的正文不算表格，返回 null。
 */
export function tableRangeAt(
	lines: string[],
	line: number
): { start: number; end: number } | null {
	if (line < 0 || line >= lines.length || !lines[line].includes("|")) return null;
	let start = line;
	let end = line;
	while (start > 0 && lines[start - 1].trim() !== "" && lines[start - 1].includes("|")) start--;
	while (
		end < lines.length - 1 &&
		lines[end + 1].trim() !== "" &&
		lines[end + 1].includes("|")
	) {
		end++;
	}
	if (end - start < 1) return null;
	const isSeparator = (l: string) =>
		/^\s*\|?[\s:|-]+$/.test(l) && l.includes("-") && l.includes("|");
	for (let i = start; i <= end; i++) {
		if (isSeparator(lines[i])) return { start, end };
	}
	return null;
}

/**
 * 安全插入行：把「插在这行之后」推进到不会写坏原文的位置。
 * - 插入点在 frontmatter 属性区内 → 推进到属性区闭合行之后；
 * - 插入点在围栏代码块内（含开围栏行）→ 推进到闭围栏行之后；
 * - 插入点在表格中间 → 推进到表格末行之后，避免把表格劈开；
 * - 插入点在多行引用块/用户 Callout 中间 → 推进到引用块末行之后；
 * - 围栏未闭合（推进到文末仍在代码块里）→ 返回 null，绝不硬写。
 */
export function safeInsertLine(lines: string[], afterLine: number): number | null {
	let line = Math.max(0, Math.min(afterLine, lines.length - 1));
	const idx = buildLineIndex(lines);
	if (line <= idx.fmEnd) line = idx.fmEnd; // 绝不把 Callout 写进属性区
	// 推进可能连环触发（引用块后紧跟表格等），循环到稳定为止
	for (;;) {
		const fence = fenceInIndex(idx, line);
		if (fence && line < fence.end) {
			if (!fence.closed) return null;
			line = fence.end;
			continue;
		}
		if (fence && !fence.closed && line >= fence.start) {
			return null; // 未闭合围栏一直到文末，后面没有安全位置
		}
		const table = tableRangeAt(lines, line);
		if (table && line < table.end) {
			line = table.end;
			continue;
		}
		// 多行引用块/用户 Callout：推进到连续 > 行末尾，不劈开引用结构
		if (/^ {0,3}>/.test(lines[line])) {
			let end = line;
			while (end + 1 < lines.length && /^ {0,3}>/.test(lines[end + 1])) end++;
			if (end > line) {
				line = end;
				continue;
			}
		}
		return line;
	}
}

/**
 * 提取某一行所在的段落：向上、向下扩展到空行为止。
 * 围栏/表格感知：选中代码块或表格里的行时，整块算一段——
 * 这样上下文是完整代码/表格，钉回位置也落在块外，不会写进围栏或劈开表格。
 * 返回段落起止行号（含）和段落文本。
 */
export function paragraphAt(
	lines: string[],
	line: number
): { start: number; end: number; text: string } {
	return paragraphAtWithIndex(lines, line, buildLineIndex(lines));
}

function paragraphAtWithIndex(
	lines: string[],
	line: number,
	idx: LineIndex
): { start: number; end: number; text: string } {
	const clamped = Math.max(0, Math.min(line, lines.length - 1));
	const fmEnd = idx.fmEnd;
	if (clamped <= fmEnd) {
		// 选在属性区里：整块算一段，钉回落在属性区之后
		return { start: 0, end: fmEnd, text: lines.slice(0, fmEnd + 1).join("\n") };
	}
	const fence = fenceInIndex(idx, clamped);
	if (fence) {
		return {
			start: fence.start,
			end: fence.end,
			text: lines.slice(fence.start, fence.end + 1).join("\n"),
		};
	}
	const table = tableRangeAt(lines, clamped);
	if (table) {
		return {
			start: table.start,
			end: table.end,
			text: lines.slice(table.start, table.end + 1).join("\n"),
		};
	}
	// 选在 Setext 标题上：文本行+下划线行整块算一段
	const setext =
		parseSetextHeading(lines, clamped) ?? parseSetextHeading(lines, clamped - 1);
	if (setext && clamped >= setext.start && clamped <= setext.end) {
		return {
			start: setext.start,
			end: setext.end,
			text: lines.slice(setext.start, setext.end + 1).join("\n"),
		};
	}
	let start = clamped;
	let end = clamped;
	// 扩展时不越过围栏/标题边界：紧贴代码块或标题的正文与它们是两段，
	// 否则无空行分隔时段落会把标题和上文一起吞进来发给模型
	while (
		start > fmEnd + 1 &&
		lines[start - 1].trim() !== "" &&
		!idx.headingLine[start - 1] &&
		!idx.headingLine[start] &&
		!fenceMarker(lines[start - 1]) &&
		!fenceInIndex(idx, start - 1)
	) {
		start--;
	}
	while (
		end < lines.length - 1 &&
		lines[end + 1].trim() !== "" &&
		!idx.headingLine[end + 1] &&
		!idx.headingLine[end] &&
		!fenceMarker(lines[end + 1])
	) {
		end++;
	}
	return { start, end, text: lines.slice(start, end + 1).join("\n") };
}

/** 截断文本，超长加省略号 */
export function truncate(text: string, max: number): string {
	const t = text.replace(/\s+/g, " ").trim();
	return t.length <= max ? t : t.slice(0, max) + "…";
}

/**
 * 把整段多轮问答格式化成可折叠 Callout（默认收起，[!glossnote]- 的减号就是收起）。
 * 标题尽量小：只有「AI问答 · 月-日 时:分」；选区原文放正文第一行小字，
 * 不再塞进标题，免得标签又长又抢眼。每一行都加 "> " 前缀。
 */
export function formatCallout(
	selectedText: string,
	turns: Turn[],
	dateStr: string,
	locale: Locale = "en"
): string {
	const title = `${t("calloutTitle", undefined, locale)} · ${dateStr}`;
	const bodyLines: string[] = [
		t("calloutSelection", { text: truncate(selectedText, 60) }, locale),
		"",
	];
	for (const turn of turns) {
		// 问题里的空行折叠成单换行：解析侧以空行分隔问题/回答，
		// 原样保留空行会让问题后半段被误当回答（闪卡/续问错位）
		bodyLines.push(
			t(
				"calloutQuestion",
				{ text: turn.question.trim().replace(/\n[ \t]*\n+/g, "\n") },
				locale
			)
		);
		// 附图只标注文件名（0.6.4）：图片本体不嵌入笔记、不写 base64
		if (turn.imageNames && turn.imageNames.length > 0) {
			bodyLines.push("");
			bodyLines.push(
				t(
					"calloutImage",
					{ names: turn.imageNames.join(t("listJoiner", undefined, locale)) },
					locale
				)
			);
		}
		bodyLines.push("");
		bodyLines.push(turn.answer.trim());
		bodyLines.push("");
	}
	// 去掉末尾多余空行
	while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1] === "") {
		bodyLines.pop();
	}
	const quoted = bodyLines
		.join("\n")
		.split("\n")
		.map((l) => (l === "" ? ">" : `> ${l}`))
		.join("\n");
	return `> [!glossnote]- ${title}\n${quoted}`;
}

/** 从已钉回的 Callout 解析出的选区与问答（「继续追问」用） */
export interface ParsedCallout {
	/** 选区原文（formatCallout 里截断到 60 字，超长选区这里拿到的是截断版） */
	selectedText: string;
	turns: Turn[];
}

// 问/选区标记中英双认（旧中文批注与英文批注都能续问解析）：
// 模式由 i18n 字符串表拼出，本文件不留中文字符串字面量。
function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** i18n 模板在 {text} 之前的固定前缀（如问标记/选区行开头） */
function templatePrefix(key: "calloutQuestion" | "calloutSelection", locale: Locale): string {
	return t(key, undefined, locale).split("{text}")[0].trimEnd();
}
const QUESTION_MARKER = new RegExp(
	`^(?:${escapeRegExp(templatePrefix("calloutQuestion", "zh"))}|${escapeRegExp(
		templatePrefix("calloutQuestion", "en")
	)})[ \t]?(.*)$`
);
/** 附图标注行（0.6.4）：模板 {names} 前的固定前缀，中英双认 */
function imageTemplatePrefix(locale: Locale): string {
	return t("calloutImage", undefined, locale).split("{names}")[0].trimEnd();
}
const IMAGE_LINE = new RegExp(
	`^(?:${escapeRegExp(imageTemplatePrefix("zh"))}|${escapeRegExp(
		imageTemplatePrefix("en")
	)})[ \t]?(.*?)\\*$`
);
const SELECTION_LINE = new RegExp(
	`^(?:${escapeRegExp(templatePrefix("calloutSelection", "zh"))}|${escapeRegExp(
		templatePrefix("calloutSelection", "en")
	)}) ?(.*)\\*$`
);
const LEGACY_AI_TITLES = `(?:${escapeRegExp(t("calloutTitle", undefined, "zh"))}|${escapeRegExp(
	t("calloutTitle", undefined, "en")
)})`;

/**
 * 解析 GlossNote 自己钉回的 Callout（新版 [!glossnote] 与旧版 [!ai] AI问答），
 * 是 formatCallout 的逆操作：剥掉每行一层 "> " 前缀，认正文首行的
 * 「*选区：…*」和每轮的「**问：** …」标记。
 * 鲁棒性约定：
 * - 回答里的围栏代码块内部不认问标记（代码里写 **问：** 不会误拆轮次），
 *   围栏闭合规则与 fenceRanges 一致（同字符、长度不小于开围栏、标记后只许空白）；
 * - 问标记还须前有空行（或紧跟选区行）才认；回答正文里空行后孤立一行
 *   **问：** 仍可能误拆——这是纯 Markdown 格式的固有歧义，代码块内已防住；
 * - 问题可多行（问标记行之后、空行之前都算问题）；回答保留原文（含代码块）；
 * - 没有完整回答的轮次丢弃（空 assistant 消息发给接口会被拒）；
 * - 不是自家 Callout、或一轮完整问答都没有，返回 null，调用方不猜。
 */
export function parseCallout(markdown: string): ParsedCallout | null {
	const lines = normalizeEol(markdown).split("\n");
	// 跳过前导空行，首行必须是自家批注标题
	let first = 0;
	while (first < lines.length && lines[first].trim() === "") first++;
	if (first >= lines.length || !isGlossNoteCalloutTitle(lines[first])) return null;

	// 剥一层引用前缀："> " / ">"；无前缀的行（用户手改的 lazy continuation）原样保留
	const body = lines
		.slice(first + 1)
		.map((l) => (l.startsWith(">") ? l.replace(/^>[ ]?/, "") : l));
	// 去掉首尾空行，中间结构不动
	while (body.length > 0 && body[0].trim() === "") body.shift();
	while (body.length > 0 && body[body.length - 1].trim() === "") body.pop();
	if (body.length === 0) return null;

	let selectedText = "";
	let start = 0;
	const selMatch = body[0].match(SELECTION_LINE);
	if (selMatch) {
		selectedText = selMatch[1];
		start = 1;
		while (start < body.length && body[start].trim() === "") start++;
	}

	// 先扫一遍标出围栏内部行（开/闭围栏行本身也算内部，标记不认）
	const inFence = new Array<boolean>(body.length).fill(false);
	let open: { ch: string; len: number } | null = null;
	for (let i = start; i < body.length; i++) {
		const marker = fenceMarker(body[i]);
		if (!open) {
			if (marker) {
				open = { ch: marker.ch, len: marker.len };
				inFence[i] = true;
			}
		} else {
			inFence[i] = true;
			if (
				marker &&
				marker.ch === open.ch &&
				marker.len >= open.len &&
				marker.rest.trim() === ""
			) {
				open = null;
			}
		}
	}

	const isQuestionAt = (i: number): boolean =>
		!inFence[i] &&
		QUESTION_MARKER.test(body[i]) &&
		(i === start || body[i - 1].trim() === "");

	const turns: Turn[] = [];
	let i = start;
	while (i < body.length) {
		if (!isQuestionAt(i)) {
			i++; // 问标记前的杂行（用户手加的说明）跳过
			continue;
		}
		// 问题：标记行剩余 + 后续非空行（多行问题）
		const qLines = [body[i].match(QUESTION_MARKER)![1]];
		i++;
		while (i < body.length && body[i].trim() !== "") {
			qLines.push(body[i]);
			i++;
		}
		while (i < body.length && body[i].trim() === "") i++;
		// 附图标注行（0.6.4）：紧跟问题、回答之前，解析回 imageNames；
		// 名字按中英分隔符拆（文件名含逗号时拆分不精确，只影响标注）
		let imageNames: string[] = [];
		const imgMatch = i < body.length ? body[i].match(IMAGE_LINE) : null;
		if (imgMatch) {
			imageNames = imgMatch[1]
				.replace(/\s*\([^)]*\)\s*$/, "")
				.replace(/\s*（[^）]*）\s*$/, "")
				.split(/, |、/)
				.map((n) => n.trim())
				.filter((n) => n !== "" && n.length <= 80)
				.slice(0, 4);
			i++;
			while (i < body.length && body[i].trim() === "") i++;
		}
		// 回答：直到下一轮问标记（其前必有空行分隔）或结尾
		const aLines: string[] = [];
		while (i < body.length && !isQuestionAt(i)) {
			aLines.push(body[i]);
			i++;
		}
		while (aLines.length > 0 && aLines[aLines.length - 1].trim() === "") aLines.pop();
		while (aLines.length > 0 && aLines[0].trim() === "") aLines.shift();
		const question = qLines.join("\n").trim();
		const answer = aLines.join("\n").trim();
		if (question !== "" && answer !== "") {
			turns.push({
				question,
				answer,
				...(imageNames.length > 0 ? { imageNames } : {}),
			});
		}
	}
	if (turns.length === 0) return null;
	return { selectedText, turns };
}

/** 钉回位置：段落下方 / 选区所在行下方 / 当前小节末尾 / 笔记末尾 */
export type PinPosition = "paragraph" | "line" | "section" | "end";

/** 定位锚点：段落原文 + 可选行号提示（编辑模式精确，阅读模式靠原文唯一匹配） */
export interface PinAnchor {
	paragraphText: string;
	paragraphEndLine?: number;
	selectionLine?: number;
}

interface ResolvedAnchor {
	paraStart: number;
	paraEnd: number;
	selectionLine: number;
}

/**
 * 把锚点解析成确切行号：先用行号提示验证段落原文对得上，
 * 对不上就在全文找段落原文，恰好出现一次才算定位成功，否则 null（不猜）。
 */
function resolveAnchor(lines: string[], anchor: PinAnchor): ResolvedAnchor | null {
	const paraText = normalizeEol(anchor.paragraphText);
	const paraLines = paraText.split("\n");
	const matchesAt = (start: number): boolean =>
		start >= 0 &&
		start + paraLines.length <= lines.length &&
		lines.slice(start, start + paraLines.length).join("\n") === paraText;

	if (anchor.paragraphEndLine !== undefined) {
		const start = anchor.paragraphEndLine - paraLines.length + 1;
		if (matchesAt(start)) {
			return {
				paraStart: start,
				paraEnd: anchor.paragraphEndLine,
				selectionLine: anchor.selectionLine ?? anchor.paragraphEndLine,
			};
		}
	}
	const starts: number[] = [];
	for (let i = 0; i + paraLines.length <= lines.length; i++) {
		if (matchesAt(i)) starts.push(i);
	}
	if (starts.length !== 1) return null;
	const paraStart = starts[0];
	const paraEnd = paraStart + paraLines.length - 1;
	// 走到全文扫描说明行号提示已失效（面板打开期间上方增删了行）：
	// 选区行按段落位移重算，不能沿用旧行号（它可能仍落在新区间内而静默错位）；
	// 没有旧段落位置可算偏移时（阅读模式）退化为段落最后一行。
	let sel = paraEnd;
	if (anchor.selectionLine !== undefined && anchor.paragraphEndLine !== undefined) {
		const oldParaStart = anchor.paragraphEndLine - paraLines.length + 1;
		const shifted = paraStart + (anchor.selectionLine - oldParaStart);
		if (shifted >= paraStart && shifted <= paraEnd) sel = shifted;
	}
	return { paraStart, paraEnd, selectionLine: sel };
}

/**
 * 当前小节末尾：从锚点行往上找最近的标题（它就是当前小节），
 * 再往下找下一个同级或更高级标题，插在它前面（跳过尾部空行）。
 * 没有标题时小节就是整篇；后面没有标题时到文末最后一个非空行。
 */
export function sectionEnd(
	lines: string[],
	fromLine: number
): { insertAfterLine: number; sectionTitle: string | null } {
	const headings = scanHeadings(lines); // ATX + Setext，跳过属性区/围栏
	let level = 0; // 0 表示还没找到标题
	let title: string | null = null;
	for (const h of headings) {
		if (h.start > fromLine) break;
		level = h.level;
		title = h.text === "" ? null : h.text;
	}
	for (const h of headings) {
		if (h.start <= fromLine) continue;
		if (level === 0 || h.level <= level) {
			let end = h.start - 1;
			while (end > fromLine && lines[end].trim() === "") end--;
			return { insertAfterLine: end, sectionTitle: title };
		}
	}
	let end = lines.length - 1;
	while (end > 0 && lines[end].trim() === "") end--;
	return { insertAfterLine: end, sectionTitle: title };
}

/** 在某行之后插入 Callout 块，前后各留一个空行（已有空行不重复加） */
function insertBlockAfterLine(lines: string[], afterLine: number, callout: string): string {
	const block = ["", ...callout.split("\n")];
	if (afterLine + 1 >= lines.length || lines[afterLine + 1].trim() !== "") {
		block.push("");
	}
	const out = [...lines];
	out.splice(afterLine + 1, 0, ...block);
	return out.join("\n");
}

/**
 * 按选定位置把 Callout 钉进笔记。
 * 「笔记末尾」不需要定位，永远成功；其余位置定位不唯一返回 null，
 * 调用方走确认弹窗，绝不猜位置。
 */
export function insertAtPosition(
	content: string,
	callout: string,
	position: PinPosition,
	anchor: PinAnchor
): string | null {
	const eol = detectEol(content);
	const normalized = normalizeEol(content);
	const lines = normalized.split("\n");
	if (position === "end") {
		// 空笔记（或只有空白）：直接写批注，不留前导空行
		if (normalized.trim() === "") {
			return restoreEol(normalizeEol(callout) + "\n", eol);
		}
		// 文末若有未闭合围栏，先补闭围栏标记，免得 Callout 被吞进代码块
		const unclosed = fenceRanges(lines).find((r) => !r.closed);
		const sep = normalized.endsWith("\n") ? "\n" : "\n\n";
		const close = unclosed ? `${unclosed.marker}\n\n` : "";
		return restoreEol(normalized + sep + close + normalizeEol(callout) + "\n", eol);
	}
	const resolved = resolveAnchor(lines, anchor);
	if (!resolved) return null;
	const target =
		position === "paragraph"
			? resolved.paraEnd
			: position === "line"
				? resolved.selectionLine
				: sectionEnd(lines, resolved.paraEnd).insertAfterLine;
	// 选区行/段落尾在代码块或表格里时，推进到块外再插；未闭合围栏返回 null 走确认
	const safe = safeInsertLine(lines, target);
	if (safe === null) return null;
	return restoreEol(insertBlockAfterLine(lines, safe, normalizeEol(callout)), eol);
}

/** 给面板的一行落点提示，如「将插入第 42 行后」「小节「RoPE」末尾」 */
export function describePinPosition(
	content: string,
	position: PinPosition,
	anchor: PinAnchor,
	locale: Locale = "en"
): string {
	if (position === "end") return t("pinHintEnd", undefined, locale);
	const lines = normalizeEol(content).split("\n");
	const resolved = resolveAnchor(lines, anchor);
	if (!resolved) return t("pinHintAmbiguous", undefined, locale);
	const section =
		position === "section" ? sectionEnd(lines, resolved.paraEnd) : null;
	const target =
		position === "paragraph"
			? resolved.paraEnd
			: position === "line"
				? resolved.selectionLine
				: section!.insertAfterLine;
	const safe = safeInsertLine(lines, target);
	if (safe === null) return t("pinHintUnclosedFence", undefined, locale);
	const moved = safe !== target ? t("pinHintMoved", undefined, locale) : "";
	if (position === "paragraph") {
		return t("pinHintParagraph", { line: safe + 1, moved }, locale);
	}
	if (position === "line") return t("pinHintLine", { line: safe + 1, moved }, locale);
	return section!.sectionTitle
		? t(
				"pinHintSection",
				{ title: truncate(section!.sectionTitle, 30), line: safe + 1, moved },
				locale
			)
		: t("pinHintLine", { line: safe + 1, moved }, locale);
}

/**
 * 是否 GlossNote 自己的批注标题行：新版 [!glossnote] 一律认；
 * 旧版 [!ai] 只认带本插件标题格式「AI问答 · MM-DD HH:mm」的，
 * 用户或别的插件写的通用 [!ai] 不碰（不挂按钮、不移动、不排除反查）。
 */
export function isGlossNoteCalloutTitle(line: string): boolean {
	if (/^>\s*\[!glossnote\][+-]?/.test(line)) return true;
	// 旧版 [!ai] 中英标题都认，通用 [!ai] 不碰
	return new RegExp(
		`^>\\s*\\[!ai\\][+-]?\\s+${LEGACY_AI_TITLES} · \\d{2}-\\d{2} \\d{2}:\\d{2}\\s*$`
	).test(line);
}

/** 阅读模式渲染后的旧版 [!ai] 标题文本是不是本插件的（中英标题都认） */
export function isLegacyAiCalloutTitleText(text: string): boolean {
	return new RegExp(`^${LEGACY_AI_TITLES} · \\d{2}-\\d{2} \\d{2}:\\d{2}`).test(
		text.trim()
	);
}

/** 找到光标所在 GlossNote Callout 块的起止行；光标不在批注里返回 null */
export function calloutBlockAt(
	lines: string[],
	cursorLine: number
): { start: number; end: number } | null {
	if (cursorLine < 0 || cursorLine >= lines.length) return null;
	if (!lines[cursorLine].startsWith(">")) return null;
	let start = cursorLine;
	while (start > 0 && lines[start - 1].startsWith(">")) start--;
	let end = cursorLine;
	while (end < lines.length - 1 && lines[end + 1].startsWith(">")) end++;
	// 块的第一行必须是 GlossNote 批注标题，普通引用/通用 [!ai] 不算
	if (!isGlossNoteCalloutTitle(lines[start])) return null;
	return { start, end };
}

/**
 * 一个段落块的范围：连续非空行；代码块内部有空行也要整块算。
 * 围栏用 fenceRanges 按字符/长度匹配（4 反引号块内含 ```、``` 块内含 ~~~
 * 都不会被误判成闭围栏），绝不把相邻代码块从中间截断。
 */
function blockRange(lines: string[], from: number, dir: 1 | -1): { start: number; end: number } {
	const fences = fenceRanges(lines);
	const fenceOf = (i: number) => fences.find((r) => i >= r.start && i <= r.end);
	// 相邻块本身是代码块：整块就是围栏区间
	const own = fenceOf(from);
	if (own) return { start: own.start, end: own.end };
	let start = from;
	let end = from;
	for (;;) {
		const next = dir === 1 ? end + 1 : start - 1;
		if (next < 0 || next >= lines.length) break;
		if (lines[next].trim() === "") break;
		const fence = fenceOf(next);
		if (fence) {
			// 紧贴代码块的正文与代码块是同一相邻段时整块带上，避免交换后劈开
			if (dir === 1 && next === fence.start) end = fence.end;
			else if (dir === -1 && next === fence.end) start = fence.start;
			break;
		}
		if (dir === 1) end = next;
		else start = next;
	}
	return { start, end };
}

/**
 * 把光标所在的批注块上移/下移一段：与相邻段落块整块交换，原文一字不改。
 * 标题是边界（不跨小节乱窜）；到顶/到底/光标不在批注里返回 null。
 * 返回新全文和移动后批注块的起始行（方便把光标跟过去）。
 */
export function moveCalloutBlock(
	content: string,
	cursorLine: number,
	dir: 1 | -1
): { content: string; newStartLine: number } | null {
	const eol = detectEol(content);
	const lines = normalizeEol(content).split("\n");
	const block = calloutBlockAt(lines, cursorLine);
	if (!block) return null;
	// 批注示例写在围栏代码块里时它不是真批注：移动会与整个围栏区间重叠、
	// 把批注重复写入损坏笔记。直接拒绝（阅读模式围栏内不会渲染成批注按钮）。
	if (fenceRanges(lines).some((r) => block.start >= r.start && block.start <= r.end)) {
		return null;
	}

	// 跳过空行找相邻块
	let probe = dir === 1 ? block.end + 1 : block.start - 1;
	while (probe >= 0 && probe < lines.length && lines[probe].trim() === "") {
		probe += dir;
	}
	if (probe < 0 || probe >= lines.length) return null;
	if (isHeadingLine(lines, probe)) return null; // 不跨标题（ATX/Setext）
	// frontmatter 属性区是不可越过的边界：批注不能挪到它上面，
	// 否则属性区不再位于文件开头，tags/aliases 等静默失效
	const fmEnd = frontmatterEnd(lines);
	if (dir === -1 && probe <= fmEnd) return null;
	const adj = blockRange(lines, probe, dir);
	if (dir === -1 && adj.start <= fmEnd) return null;
	// 相邻块里夹着标题（标题紧贴段落、无空行）也不跨：整块交换会把批注带过小节
	{
		const fences = fenceRanges(lines);
		for (let i = adj.start; i <= adj.end; i++) {
			if (fences.some((r) => i >= r.start && i <= r.end)) continue;
			if (isHeadingLine(lines, i)) return null;
		}
	}

	const calloutLines = lines.slice(block.start, block.end + 1);
	const adjLines = lines.slice(adj.start, adj.end + 1);
	const segStart = Math.min(block.start, adj.start);
	const segEnd = Math.max(block.end, adj.end);
	const swapped =
		dir === 1
			? [...adjLines, "", ...calloutLines]
			: [...calloutLines, "", ...adjLines];
	// 批注块外侧新邻居若紧贴（无空行），正文会被 lazy continuation 吞进
	// 默认收起的 Callout（如下移越过紧贴正文的代码块）：补空行隔开。
	let prefixBlank = 0;
	if (dir === 1) {
		const after = lines[segEnd + 1];
		if (after !== undefined && after.trim() !== "") swapped.push("");
	} else {
		const before = lines[segStart - 1];
		if (before !== undefined && before.trim() !== "") {
			swapped.unshift("");
			prefixBlank = 1;
		}
	}
	const out = [...lines.slice(0, segStart), ...swapped, ...lines.slice(segEnd + 1)];
	const newStartLine =
		dir === 1 ? segStart + adjLines.length + 1 : segStart + prefixBlank;
	return { content: restoreEol(out.join("\n"), eol), newStartLine };
}

/** 钉回结果：钉到选定位置 / 追加到文末 / 用户取消 / 写入失败 */
export type PinResult = "pinned" | "pinned-end" | "cancelled" | "failed";

/**
 * 阅读模式反查：选区文本在源码中出现在哪一行。
 * 只取第一处命中会静默错位（同词多处、旧批注的「*选区：xxx*」行），
 * 所以收集全部候选：先排除插件自己写的批注行和 frontmatter，
 * 再逐级加长匹配前缀消歧；候选落在同一段落算唯一；
 * 匹配在归一化全文上做，跨源码换行的选区也能定位；
 * 仍不唯一返回 null，调用方走「定位不到 → 确认追加文末」安全路径，绝不猜。
 */
export function locateSelectionLine(
	lines: string[],
	selectedText: string
): number | null {
	const needle = selectedText.replace(/\s+/g, " ").trim();
	if (needle === "") return null;
	const fmEnd = frontmatterEnd(lines);
	// 整个 GlossNote 批注块都排除：回答正文常复述术语，只跳标题/选区行会
	// 把旧批注正文算成候选，误报多段歧义。通用 [!ai] 不是自家的，不排除。
	const inAiCallout = new Set<number>();
	for (let i = fmEnd + 1; i < lines.length; i++) {
		if (isGlossNoteCalloutTitle(lines[i])) {
			const blk = calloutBlockAt(lines, i);
			if (blk) for (let j = blk.start; j <= blk.end; j++) inAiCallout.add(j);
		}
	}
	// 建归一化全文 + 字符→行号映射，支持跨源码换行的选区匹配
	// （阅读模式选区含换行，逐行 includes 必然失败，第五轮评审）。
	// 空行/旧批注/frontmatter 用 \0 作屏障，匹配不能跨过；
	// 源码行剥掉常见 Markdown 标记（标题/引用/列表前缀、强调、行内代码、
	// 链接），与阅读模式渲染后的选区文本对齐。
	const stripMarkdown = (line: string): string =>
		line
			.replace(/^ {0,3}#{1,6}[ \t]+/, "")
			.replace(/^ {0,3}>[ \t]?/, "")
			.replace(/^\s*(?:[-*+]|\d+[.)])[ \t]+/, "")
			.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
			.replace(/(\*\*|__|~~|`)/g, "")
			.replace(/\s+/g, " ")
			.trim();
	let haystack = "";
	const charLine: number[] = [];
	for (let i = fmEnd + 1; i < lines.length; i++) {
		if (inAiCallout.has(i) || lines[i].trim() === "") {
			haystack += "\0";
			charLine.push(i);
			continue;
		}
		const text = stripMarkdown(lines[i]);
		haystack += text + " ";
		for (let k = 0; k <= text.length; k++) charLine.push(i);
	}
	const needleNorm = stripMarkdown(needle) || needle;
	let candidates: number[] = [];
	for (const len of [60, 120, 240, needleNorm.length]) {
		const chunk = needleNorm.slice(0, len);
		candidates = [];
		let from = 0;
		for (;;) {
			const at = haystack.indexOf(chunk, from);
			if (at === -1) break;
			candidates.push(charLine[at]);
			from = at + 1;
		}
		if (candidates.length <= 1 || len >= needleNorm.length) break;
	}
	if (candidates.length === 0) return null;
	if (candidates.length === 1) return candidates[0];
	// 多处命中但都在同一段落（同段重复词）：段落和钉回位置相同，不算歧义。
	// 去重 + 共享行索引 + 出现第二个段落立刻短路：常见短词命中上千段时
	// 不再对每个候选全量算段落（第七轮评审 O(n²)）。
	const idx = buildLineIndex(lines);
	const paraStarts = new Set<number>();
	for (const i of new Set(candidates)) {
		paraStarts.add(paragraphAtWithIndex(lines, i, idx).start);
		if (paraStarts.size > 1) return null;
	}
	return candidates[0];
}
