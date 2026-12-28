// 批注 → Anki 闪卡导出纯函数（0.6.0）：扫描笔记里已钉回的 GlossNote
// Callout（新版 [!glossnote] + 旧版自家 [!ai]），每轮问答一张卡
// （正面=问题，背面=回答+来源 wikilink），按「归一化正面+来源」去重，
// 输出 Anki 可直接导入的 CSV。不依赖 Obsidian API，可直接 Node 单测。
import {
	calloutBlockAt,
	fenceRanges,
	frontmatterEnd,
	isGlossNoteCalloutTitle,
	normalizeEol,
	parseCallout,
} from "./markdown";
import { t, type Locale } from "./i18n";

/** 默认导出文件（vault 根目录），设置里可改 */
export const DEFAULT_FLASHCARD_EXPORT_PATH = "glossnote-flashcards.csv";

/** Anki 标签列固定值，导入后可按 tag:glossnote 筛选 */
export const FLASHCARD_TAG = "glossnote";

export interface Flashcard {
	/** 正面：问题原文 */
	front: string;
	/** 背面：回答原文 + 来源行（wikilink） */
	back: string;
	/** 来源笔记路径（vault 相对路径，去重键的一部分） */
	source: string;
}

export interface FlashcardNote {
	path: string;
	content: string;
}

export interface FlashcardCollection {
	/** 去重后的卡片（保序，保留首次出现的那张） */
	cards: Flashcard[];
	/** 扫描的笔记数 */
	notesScanned: number;
	/** 成功解析的批注 Callout 数 */
	annotations: number;
	/** 去重前轮次总数 */
	totalTurns: number;
	/** 因重复被去掉的卡数 */
	duplicatesRemoved: number;
}

/** 来源 wikilink：去 .md 后缀；| 与 [] 会破坏 wikilink 语法，换成空格 */
export function sourceWikilink(path: string): string {
	const target = path
		.replace(/\\/g, "/")
		.replace(/\.md$/i, "")
		.replace(/[|[\]]/g, " ")
		.trim();
	return `[[${target}]]`;
}

/**
 * 从一篇笔记提取闪卡：只认顶层自家批注（通用 [!ai]、围栏代码块里
 * 的示例、frontmatter 里的都不算）；相邻无空行连成一片的多个批注
 * 按标题行拆开逐个解析。手改坏了、解析不出的批注跳过，不猜。
 */
export function extractFlashcardsFromNote(
	note: FlashcardNote,
	locale: Locale = "en"
): { cards: Flashcard[]; annotations: number } {
	const lines = normalizeEol(note.content).split("\n");
	const fmEnd = frontmatterEnd(lines);
	const fences = fenceRanges(lines);
	const inFence = (i: number) =>
		fences.some((r) => i >= r.start && i <= r.end);
	const cards: Flashcard[] = [];
	let annotations = 0;
	for (let i = fmEnd + 1; i < lines.length; i++) {
		if (inFence(i) || !isGlossNoteCalloutTitle(lines[i])) continue;
		const block = calloutBlockAt(lines, i);
		if (!block) continue;
		// 连续引用块里可能粘着多个批注：按后续标题行切段
		const starts = [block.start];
		for (let j = block.start + 1; j <= block.end; j++) {
			if (isGlossNoteCalloutTitle(lines[j])) starts.push(j);
		}
		for (let s = 0; s < starts.length; s++) {
			const segEnd =
				s + 1 < starts.length ? starts[s + 1] - 1 : block.end;
			const parsed = parseCallout(
				lines.slice(starts[s], segEnd + 1).join("\n")
			);
			if (!parsed) continue;
			annotations++;
			for (const turn of parsed.turns) {
				cards.push({
					front: turn.question.trim(),
					back: `${turn.answer.trim()}\n\n${t(
						"flashcardSource",
						{ link: sourceWikilink(note.path) },
						locale
					)}`,
					source: note.path,
				});
			}
		}
		i = block.end; // 整块已处理，跳过内部行免得重复计数
	}
	return { cards, annotations };
}

/**
 * 正面归一化（去重键）：NFKC、全角转半角后小写、空白折叠、
 * 去尾部问号/句号——「什么是 RoPE？」与「什么是  rope」算同一张卡。
 */
export function normalizeFlashcardFront(front: string): string {
	return front
		.normalize("NFKC")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim()
		.replace(/[?？。.!！\s]+$/, "");
}

/** 按「归一化正面 + 来源」去重，保序保留首次出现；同题不同笔记都保留 */
export function dedupeFlashcards(cards: Flashcard[]): Flashcard[] {
	const seen = new Set<string>();
	const out: Flashcard[] = [];
	for (const card of cards) {
		const key = `${normalizeFlashcardFront(card.front)}\0${card.source.replace(/\\/g, "/")}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(card);
	}
	return out;
}

/** 多篇笔记汇总提取 + 去重，并给出通知要报的计数 */
export function collectFlashcards(
	notes: FlashcardNote[],
	locale: Locale = "en"
): FlashcardCollection {
	const all: Flashcard[] = [];
	let annotations = 0;
	for (const note of notes) {
		const found = extractFlashcardsFromNote(note, locale);
		annotations += found.annotations;
		all.push(...found.cards);
	}
	const cards = dedupeFlashcards(all);
	return {
		cards,
		notesScanned: notes.length,
		annotations,
		totalTurns: all.length,
		duplicatesRemoved: all.length - cards.length,
	};
}

/** HTML 转义 + 换行转 <br>（#html:true 时 Anki 按 HTML 渲染背面） */
function toAnkiHtml(text: string): string {
	return normalizeEol(text)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/\n/g, "<br>");
}

/** CSV 字段：恒加引号，内部引号双写（逗号/换行/引号都安全） */
function csvField(text: string): string {
	return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Anki 可导入 CSV：文件头声明分隔符/HTML/标签列（Anki 2.1.54+ 认），
 * 每行 正面,背面,标签。正面/背面先 HTML 转义再 CSV 转义，
 * 回答里的代码、<标签>、逗号、引号都不会写坏导入。
 */
export function buildAnkiCsv(cards: Flashcard[]): string {
	const rows = [
		"#separator:comma",
		"#html:true",
		"#tags column:3",
		...dedupeFlashcards(cards).map(
			(card) =>
				`${csvField(toAnkiHtml(card.front))},${csvField(
					toAnkiHtml(card.back)
				)},${FLASHCARD_TAG}`
		),
	];
	return rows.join("\n") + "\n";
}

/**
 * 清洗设置里的导出路径（vault 相对路径）：空 → 默认文件；
 * 反斜杠转正斜杠、去前导 / 与 ./、折叠重复斜杠、缺 .csv 后缀自动补
 * （所以填到已有笔记名也只会写成「笔记.md.csv」，绝不覆盖笔记）。
 * 含 ..、Windows 非法字符或指向 .obsidian 配置目录时返回 null，
 * 调用方提示改路径，不硬写。
 */
export function sanitizeFlashcardExportPath(raw: string): string | null {
	let path = raw.trim().replace(/\\/g, "/");
	if (path === "") return DEFAULT_FLASHCARD_EXPORT_PATH;
	path = path.replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/{2,}/g, "/");
	path = path.replace(/\/+$/, "");
	if (path === "") return DEFAULT_FLASHCARD_EXPORT_PATH;
	const segments = path.split("/");
	if (segments[0].toLowerCase() === ".obsidian") return null;
	for (const seg of segments) {
		if (seg === "" || seg === "." || seg === "..") return null;
		if (/[<>:"|?*]/.test(seg)) return null;
		if ([...seg].some((ch) => ch.charCodeAt(0) < 32)) return null;
	}
	if (!/\.csv$/i.test(path)) path += ".csv";
	return path;
}
