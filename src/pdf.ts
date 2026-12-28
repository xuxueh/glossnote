// PDF 划词问答纯函数（0.6.2）：页码解析、页引用 wikilink、伴随笔记路径、
// PDF 选区上下文组装。不依赖 Obsidian API，可单测。
//
// API 现实（诚实标注）：obsidian.d.ts 没有公开的 PDF view 类、选区或
// 当前页接口（只有 loadPdfJs() 加载 PDF.js 库本身）。main.ts 因此走
// DOM：window.getSelection() 读选区文本，选区锚点的祖先
// `.page[data-page-number]`（Obsidian 内置 PDF.js viewer 的页容器，
// 非公开 API、未来版本可能变）读页码。读不到页码时 page=null，
// 引用退化为不带页码的 [[file.pdf]]，绝不猜页码；命令面板另有
// 「粘贴文本 + 手填页码」兜底入口。
import type { PdfSource, SelectionContext } from "./session";

/** 路径是不是 PDF（扩展名大小写不敏感） */
export function isPdfPath(path: string): boolean {
	return /\.pdf$/i.test(path.trim());
}

/**
 * 解析页码：接受正整数（数字或纯数字字符串，允许首尾空白）。
 * 0/负数/小数/带字母/空/超大值一律 null——页码读不到就明说未知，
 * 不把 data 属性的垃圾值当页码写进引用。
 */
export function parsePageNumber(raw: unknown): number | null {
	let n: number;
	if (typeof raw === "number") {
		n = raw;
	} else if (typeof raw === "string") {
		const s = raw.trim();
		if (!/^\d+$/.test(s)) return null;
		n = Number(s);
	} else {
		return null;
	}
	if (!Number.isInteger(n) || n < 1 || n > 100000) return null;
	return n;
}

/**
 * 伴随笔记路径：同目录同名 .md（paper.pdf → paper.md）。
 * PDF 本身钉不进问答（只读），钉回落到这篇伴随笔记；
 * 已有同名笔记就追加，没有则钉回时新建。
 */
export function companionNotePath(pdfPath: string): string {
	const p = pdfPath.trim();
	if (/\.pdf$/i.test(p)) return p.replace(/\.pdf$/i, ".md");
	return `${p}.md`;
}

/**
 * 页引用 wikilink：[[path/file.pdf#page=N]]（Obsidian 原生页链接，
 * 点击跳到该页）；页码未知时退化为 [[path/file.pdf]]，不编页码。
 * 路径里的 ]/| 会破坏 wikilink 语法——Obsidian 文件名本就不允许
 * 这些字符，这里仍兜底剥掉，避免生成坏链接。
 */
export function pdfCitation(pdfPath: string, page: number | null): string {
	const clean = pdfPath.trim().replace(/[[\]|]/g, "");
	const p = parsePageNumber(page);
	return p === null ? `[[${clean}]]` : `[[${clean}#page=${p}]]`;
}

/**
 * 从一行文本里解析 PDF 页引用（续问时认伴随笔记里 callout 上方的
 * 引用行，重建 pdfSource）。认 [[x.pdf#page=N]]、[[x.pdf#page=N|别名]]、
 * [[x.pdf]]；非 PDF 链接/无链接返回 null。多条取第一条。
 */
export function parsePdfCitation(text: string): PdfSource | null {
	const m = text.match(/\[\[([^[\]|#]+\.pdf)(?:#page=(\d+))?(?:\|[^\]]*)?\]\]/i);
	if (!m) return null;
	return { pdfPath: m[1].trim(), page: m[2] ? parsePageNumber(m[2]) : null };
}

/** PDF 文件名（路径最后一段），面板预览用 */
export function pdfBasename(pdfPath: string): string {
	const parts = pdfPath.split("/");
	return parts[parts.length - 1] || pdfPath;
}

/** 来源短标签，如「paper.pdf · p.3」/ 页码未知「paper.pdf」 */
export function pdfSourceLabel(source: PdfSource): string {
	const name = pdfBasename(source.pdfPath);
	return source.page === null ? name : `${name} · p.${source.page}`;
}

/**
 * 组装 PDF 选区上下文：filePath 指向伴随笔记（钉回目标），
 * paragraph 退化为选区本身（PDF 没有可反查的段落原文，
 * 首轮消息靠 pdfSource 带文件名+页码，不假装有段落上下文）。
 */
export function makePdfContext(
	selectedText: string,
	pdfPath: string,
	page: number | null
): SelectionContext {
	const source: PdfSource = { pdfPath: pdfPath.trim(), page: parsePageNumber(page) };
	const text = selectedText.trim();
	return {
		selectedText: text,
		paragraph: text,
		headingPath: [pdfSourceLabel(source)],
		filePath: companionNotePath(source.pdfPath),
		pdfSource: source,
	};
}
