// 答案写回正文纯函数（0.6.1）：替换选区 / 插入段落后 / 插入选区后，
// diff 预览、漂移守卫与撤销快照校验。不依赖 Obsidian API，可单测。
// 安全约定：定位必须唯一且段落原文对得上（选区漂移/文件已改一律拒绝，
// 不猜位置）；确认写入时调用方还要全文比对 beforeContent，
// 预览期间文件被改就不写；撤销同理，当前内容与写入后不一致就警告不恢复。
import { normalizeEol, safeInsertLine } from "./markdown";
import type { SelectionContext } from "./session";

export type ApplyMode = "replace" | "insert-paragraph" | "insert-selection";

export type ApplyRefusal =
	| "empty-answer"
	| "selection-not-found"
	| "selection-ambiguous"
	| "paragraph-not-found"
	| "paragraph-ambiguous"
	| "drift"
	| "unsafe-location";

export interface DiffLine {
	type: "context" | "remove" | "add";
	text: string;
}

export interface ApplyPlan {
	mode: ApplyMode;
	/** 预览时的笔记全文（原样，含原行尾）：确认写入前全文比对，防预览期间被改 */
	beforeContent: string;
	/** 写入后的笔记全文（恢复原行尾风格） */
	afterContent: string;
	/** 改动在归一化（LF）全文中的字符区间 [start, end)；插入时 start === end */
	range: { start: number; end: number };
	removedText: string;
	insertedText: string;
	/** 改动区 ±2 行上下文的行级 diff（预览弹窗用） */
	diff: DiffLine[];
}

export type PlanResult =
	| { ok: true; plan: ApplyPlan }
	| { ok: false; reason: ApplyRefusal };

/** 撤销快照：写入前的全文 + 改动区间 + 写入后全文（校验未再被改） */
export interface UndoSnapshot {
	filePath: string;
	mode: ApplyMode;
	beforeContent: string;
	afterContent: string;
	range: { start: number; end: number };
	at: number;
}

export function makeUndoSnapshot(
	filePath: string,
	plan: ApplyPlan,
	at: number
): UndoSnapshot {
	return {
		filePath,
		mode: plan.mode,
		beforeContent: plan.beforeContent,
		afterContent: plan.afterContent,
		range: { ...plan.range },
		at,
	};
}

/**
 * 撤销判定：当前全文与写入后完全一致才恢复写入前全文；
 * 之后又改过（哪怕别处）返回 null，调用方警告且不写，绝不吞掉新编辑。
 */
export function planUndo(
	currentContent: string,
	snapshot: UndoSnapshot
): string | null {
	return currentContent === snapshot.afterContent
		? snapshot.beforeContent
		: null;
}

/** 行级 diff（LCS）：上下文行保留，删行标 remove、增行标 add。超大输入退化为全删全增防卡死。 */
export function diffLines(before: string[], after: string[]): DiffLine[] {
	if (before.length * after.length > 360000) {
		return [
			...before.map((text): DiffLine => ({ type: "remove", text })),
			...after.map((text): DiffLine => ({ type: "add", text })),
		];
	}
	// dp[i][j] = before[i:] 与 after[j:] 的 LCS 长度
	const dp: number[][] = Array.from({ length: before.length + 1 }, () =>
		new Array<number>(after.length + 1).fill(0)
	);
	for (let i = before.length - 1; i >= 0; i--) {
		for (let j = after.length - 1; j >= 0; j--) {
			dp[i][j] =
				before[i] === after[j]
					? dp[i + 1][j + 1] + 1
					: Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}
	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < before.length && j < after.length) {
		if (before[i] === after[j]) {
			out.push({ type: "context", text: before[i] });
			i++;
			j++;
		} else if (dp[i + 1][j] >= dp[i][j + 1]) {
			out.push({ type: "remove", text: before[i] });
			i++;
		} else {
			out.push({ type: "add", text: after[j] });
			j++;
		}
	}
	while (i < before.length) out.push({ type: "remove", text: before[i++] });
	while (j < after.length) out.push({ type: "add", text: after[j++] });
	return out;
}

/** needle 在 haystack 中的全部起始偏移（重叠命中也算，消歧从严） */
function allOffsets(haystack: string, needle: string): number[] {
	const out: number[] = [];
	if (needle === "") return out;
	let from = 0;
	for (;;) {
		const at = haystack.indexOf(needle, from);
		if (at === -1) break;
		out.push(at);
		from = at + 1;
	}
	return out;
}

function lineStartOffset(lines: string[], line: number): number {
	let n = 0;
	// 越界行号（笔记被外部截短）不抛错：只累加到最后一行，
	// 调用方随后按 drift 拒绝
	for (let i = 0; i < line && i < lines.length; i++) n += lines[i].length + 1;
	return n;
}

/** 偏移所在行号（归一化全文） */
function lineOfOffset(text: string, offset: number): number {
	let line = 0;
	for (let i = 0; i < offset && i < text.length; i++) {
		if (text[i] === "\n") line++;
	}
	return line;
}

interface Located {
	/** 选区在归一化全文中的区间 */
	selStart: number;
	selEnd: number;
	/** 段落起止行（含） */
	paraStartLine: number;
	paraEndLine: number;
}

/**
 * 定位选区与段落：
 * - 编辑模式带精确行列（selectionFrom/To）：先验段落原文与选区文本都对得上，
 *   对不上就是漂移（drift），不退化去全文猜；
 * - 阅读模式/恢复会话无精确位置：段落原文必须在全文恰好出现一次，
 *   选区必须在段落内恰好出现一次（insert-paragraph 不需要选区唯一）。
 *   段落退化为选区本身时（阅读模式反查失败的上下文）按选区全文唯一匹配。
 */
function locate(
	normalized: string,
	ctx: SelectionContext,
	mode: ApplyMode
): Located | ApplyRefusal {
	const lines = normalized.split("\n");
	const selected = normalizeEol(ctx.selectedText);
	const paragraph = normalizeEol(ctx.paragraph);
	if (selected.trim() === "") return "selection-not-found";

	if (ctx.selectionFrom && ctx.selectionTo) {
		// 先判越界再算偏移：行号漂移到文末之外是 drift，不是异常
		if (
			ctx.selectionFrom.line >= lines.length ||
			ctx.selectionTo.line >= lines.length ||
			ctx.selectionFrom.line < 0 ||
			ctx.selectionTo.line < 0
		) {
			return "drift";
		}
		const start =
			lineStartOffset(lines, ctx.selectionFrom.line) + ctx.selectionFrom.ch;
		const end =
			lineStartOffset(lines, ctx.selectionTo.line) + ctx.selectionTo.ch;
		if (
			ctx.selectionFrom.line >= lines.length ||
			ctx.selectionTo.line >= lines.length ||
			start < 0 ||
			end < start ||
			end > normalized.length
		) {
			return "drift";
		}
		const slice = normalized.slice(start, end);
		// 捕获时 selectedText 已 trim：切片 trim 后必须一致，且只动 trim 后的核心区间，
		// 选区两端的空白原样保留。
		if (slice.trim() !== selected.trim()) return "drift";
		const lead = slice.length - slice.trimStart().length;
		const coreStart = start + lead;
		const coreEnd = coreStart + slice.trim().length;
		// 段落原文也要对得上（行号提示处），段落被改过同样算漂移
		const paraLines = paragraph.split("\n");
		const paraEndLine = ctx.paragraphEndLine ?? ctx.selectionTo.line;
		const paraStartLine = paraEndLine - paraLines.length + 1;
		if (
			paraStartLine < 0 ||
			lines.slice(paraStartLine, paraEndLine + 1).join("\n") !== paragraph
		) {
			return "drift";
		}
		return {
			selStart: coreStart,
			selEnd: coreEnd,
			paraStartLine,
			paraEndLine,
		};
	}

	// 无精确位置：段落原文唯一匹配
	if (paragraph.trim() !== "" && paragraph !== selected) {
		const paraOffsets = allOffsets(normalized, paragraph);
		if (paraOffsets.length === 0) return "paragraph-not-found";
		if (paraOffsets.length > 1) return "paragraph-ambiguous";
		const paraStart = paraOffsets[0];
		const paraStartLine = lineOfOffset(normalized, paraStart);
		const paraEndLine = paraStartLine + paragraph.split("\n").length - 1;
		if (mode === "insert-paragraph") {
			return { selStart: paraStart, selEnd: paraStart, paraStartLine, paraEndLine };
		}
		const selOffsets = allOffsets(paragraph, selected.trim());
		if (selOffsets.length === 0) return "selection-not-found";
		if (selOffsets.length > 1) return "selection-ambiguous";
		const selStart = paraStart + selOffsets[0];
		return {
			selStart,
			selEnd: selStart + selected.trim().length,
			paraStartLine,
			paraEndLine,
		};
	}

	// 段落退化为选区本身：选区全文唯一匹配，段落按选区所在行算
	const selOffsets = allOffsets(normalized, selected.trim());
	if (selOffsets.length === 0) return "selection-not-found";
	if (selOffsets.length > 1) return "selection-ambiguous";
	const selStart = selOffsets[0];
	const line = lineOfOffset(normalized, selStart);
	return {
		selStart,
		selEnd: selStart + selected.trim().length,
		paraStartLine: line,
		paraEndLine: line,
	};
}

/**
 * 生成写回计划（不写文件）：定位、拼新全文、算 diff。
 * 答案先 trim；插入一律成块（前后空行分隔），不把答案粘进句子中间不留痕——
 * insert-selection 紧跟选区插入成新段落，选区后原文另起一段，diff 里看得清。
 */
export function planApply(
	content: string,
	ctx: SelectionContext,
	answer: string,
	mode: ApplyMode
): PlanResult {
	const text = normalizeEol(answer).trim();
	if (text === "") return { ok: false, reason: "empty-answer" };
	const eol = content.includes("\r\n") ? "\r\n" : "\n";
	const normalized = normalizeEol(content);
	const located = locate(normalized, ctx, mode);
	if (typeof located === "string") return { ok: false, reason: located };
	const lines = normalized.split("\n");

	let start: number;
	let end: number;
	let inserted: string;
	if (mode === "replace") {
		start = located.selStart;
		end = located.selEnd;
		inserted = text;
	} else if (mode === "insert-selection") {
		start = located.selEnd;
		end = located.selEnd;
		const after = normalized.slice(start);
		// 选区后已是空行/文末：只补前空行；后面紧跟正文：补后空行隔开
		inserted =
			after === "" || after.startsWith("\n\n")
				? `\n\n${text}`
				: after.startsWith("\n")
					? `\n\n${text}\n`
					: `\n\n${text}\n\n`;
	} else {
		// insert-paragraph：段落后成块插入；段落尾在围栏/表格/引用里时
		// 推进到块外（safeInsertLine），未闭合围栏拒绝，不写坏结构
		const safe = safeInsertLine(lines, located.paraEndLine);
		if (safe === null) return { ok: false, reason: "unsafe-location" };
		const insertAt =
			safe + 1 < lines.length
				? lineStartOffset(lines, safe + 1)
				: normalized.length;
		start = insertAt;
		end = insertAt;
		if (insertAt >= normalized.length) {
			// 段落就在文末：补空行 + 答案 + 结尾换行
			inserted = normalized.endsWith("\n")
				? `\n${text}\n`
				: `\n\n${text}\n`;
		} else {
			// 下一行已是空行就不重复加，答案后留一个空行与下文隔开
			inserted =
				lines[safe + 1].trim() === "" ? `${text}\n` : `\n${text}\n\n`;
			if (lines[safe + 1].trim() === "") {
				// 插在已有空行之前：空行变分隔，答案紧跟段落需先补空行
				inserted = `\n${text}\n`;
			}
		}
	}

	const afterNormalized =
		normalized.slice(0, start) + inserted + normalized.slice(end);
	const afterContent =
		eol === "\n" ? afterNormalized : afterNormalized.replace(/\n/g, eol);

	// diff 只看改动区 ±2 行上下文，不把整篇笔记塞进弹窗
	const beforeLines = lines;
	const afterLines = afterNormalized.split("\n");
	const bFrom = Math.max(0, lineOfOffset(normalized, start) - 2);
	const bTo = Math.min(
		beforeLines.length,
		lineOfOffset(normalized, Math.max(start, end - 1)) + 3
	);
	const aFrom = Math.max(0, lineOfOffset(afterNormalized, start) - 2);
	const aTo = Math.min(
		afterLines.length,
		lineOfOffset(afterNormalized, start + inserted.length) + 3
	);
	const diff = diffLines(
		beforeLines.slice(bFrom, bTo),
		afterLines.slice(aFrom, aTo)
	);

	return {
		ok: true,
		plan: {
			mode,
			beforeContent: content,
			afterContent,
			range: { start, end },
			removedText: normalized.slice(start, end),
			insertedText: inserted,
			diff,
		},
	};
}
