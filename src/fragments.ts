// 多片段上下文纯函数（0.6.3）：面板打开时把多处选区（Markdown/PDF）
// 加入上下文列表，首轮提问时一并发送。去重、上限、来源标签、
// 持久化清洗都在这里，不依赖 Obsidian API，可直接单测。
import type { PdfSource, SelectionContext } from "./session";
import { pdfSourceLabel } from "./pdf";

/** 一条补充上下文片段（主选区之外额外加入的选区） */
export interface ContextFragment {
	/** 选中的文本 */
	text: string;
	/** 所在段落（PDF 片段退化为选区本身，同主选区约定） */
	paragraph: string;
	/** 标题路径（PDF 片段为 [来源标签]，同 makePdfContext 约定） */
	headingPath: string[];
	/** 来源文件路径（PDF 片段为伴随笔记路径，来源看 pdfSource） */
	filePath: string;
	/** PDF 来源（文件+页码）；Markdown 片段无此字段 */
	pdfSource?: PdfSource;
}

/** 片段个数上限：再多首轮上下文就失控，超了明示拒绝、不静默丢 */
export const MAX_CONTEXT_FRAGMENTS = 8;

/** 片段总字符上限（选区+不同段落计）：超了明示拒绝，不截断冒充完整 */
export const MAX_FRAGMENT_TOTAL_CHARS = 30000;

/** 从划词捕获的上下文提取片段（只留发送需要的字段，不带行号锚点） */
export function fragmentFromContext(ctx: SelectionContext): ContextFragment {
	return {
		text: ctx.selectedText.trim(),
		paragraph: ctx.paragraph,
		headingPath: [...ctx.headingPath],
		filePath: ctx.filePath,
		...(ctx.pdfSource ? { pdfSource: { ...ctx.pdfSource } } : {}),
	};
}

export function cloneFragment(f: ContextFragment): ContextFragment {
	return {
		text: f.text,
		paragraph: f.paragraph,
		headingPath: [...f.headingPath],
		filePath: f.filePath,
		...(f.pdfSource ? { pdfSource: { ...f.pdfSource } } : {}),
	};
}

/**
 * 去重键：同一文件（PDF 同文件同页）+ 归一化文本（折叠空白）。
 * 同一句话出现在不同笔记/不同页算不同片段，来源不同不合并。
 */
export function fragmentKey(f: ContextFragment): string {
	return [
		f.filePath,
		f.pdfSource?.pdfPath ?? "",
		f.pdfSource?.page ?? "",
		f.text.trim().replace(/\s+/g, " "),
	].join("\u0000");
}

/** 片段实际发送的字符数：选区 + 与选区不同的段落（段落重复不双计） */
export function fragmentChars(f: ContextFragment): number {
	const para = f.paragraph.trim();
	return f.text.length + (para !== "" && para !== f.text.trim() ? f.paragraph.length : 0);
}

export function totalFragmentChars(list: ContextFragment[]): number {
	return list.reduce((sum, f) => sum + fragmentChars(f), 0);
}

export type AddFragmentStatus =
	| "added"
	| "duplicate"
	| "full-count"
	| "full-chars"
	| "empty";

export interface AddFragmentResult {
	/** 新列表（未加入时为原列表内容，未修改入参） */
	list: ContextFragment[];
	status: AddFragmentStatus;
}

/**
 * 把候选片段加入列表：空文本、与主选区/已有片段重复、超个数/总字符
 * 上限都拒绝并返回原因，调用方必须明示用户，绝不静默丢弃或截断。
 */
export function addFragment(
	list: ContextFragment[],
	candidate: ContextFragment,
	primary?: ContextFragment | null
): AddFragmentResult {
	const frag = cloneFragment({ ...candidate, text: candidate.text.trim() });
	if (frag.text === "") return { list, status: "empty" };
	const key = fragmentKey(frag);
	if (primary && fragmentKey(primary) === key) {
		return { list, status: "duplicate" };
	}
	if (list.some((f) => fragmentKey(f) === key)) {
		return { list, status: "duplicate" };
	}
	if (list.length >= MAX_CONTEXT_FRAGMENTS) {
		return { list, status: "full-count" };
	}
	if (totalFragmentChars(list) + fragmentChars(frag) > MAX_FRAGMENT_TOTAL_CHARS) {
		return { list, status: "full-chars" };
	}
	return { list: [...list, frag], status: "added" };
}

/** 移除第 index 个片段（越界原样返回，不抛错） */
export function removeFragment(
	list: ContextFragment[],
	index: number
): ContextFragment[] {
	if (!Number.isInteger(index) || index < 0 || index >= list.length) return list;
	return list.filter((_, i) => i !== index);
}

/**
 * 片段来源短标签（面板 chip + 首轮消息共用）：
 * PDF「paper.pdf · p.3」；Markdown「笔记名.md · 标题 > 子标题」，
 * 无标题路径只显示文件名。不编造来源。
 */
export function fragmentSourceLabel(f: ContextFragment): string {
	if (f.pdfSource) return pdfSourceLabel(f.pdfSource);
	const parts = f.filePath.split("/");
	const name = parts[parts.length - 1] || f.filePath;
	return f.headingPath.length > 0 ? `${name} · ${f.headingPath.join(" > ")}` : name;
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function sanitizeOne(raw: unknown): ContextFragment | null {
	if (!isRecord(raw)) return null;
	if (typeof raw.text !== "string" || raw.text.trim() === "") return null;
	if (typeof raw.filePath !== "string" || raw.filePath === "") return null;
	// pdfSource 有则必须形状合法（同 session.ts 的 ctx 校验），
	// 坏形状丢这一条片段，不拖垮整个会话恢复。
	let pdfSource: PdfSource | undefined;
	if (raw.pdfSource !== undefined) {
		const ps = raw.pdfSource;
		if (
			!isRecord(ps) ||
			typeof ps.pdfPath !== "string" ||
			ps.pdfPath.trim() === "" ||
			!/\.pdf$/i.test(ps.pdfPath.trim()) ||
			!(
				ps.page === null ||
				(typeof ps.page === "number" &&
					Number.isInteger(ps.page) &&
					ps.page >= 1 &&
					ps.page <= 100000)
			)
		) {
			return null;
		}
		pdfSource = { pdfPath: ps.pdfPath, page: ps.page };
	}
	const text = raw.text.trim();
	return {
		text,
		paragraph: typeof raw.paragraph === "string" ? raw.paragraph : text,
		headingPath: Array.isArray(raw.headingPath)
			? raw.headingPath.filter((h): h is string => typeof h === "string")
			: [],
		filePath: raw.filePath,
		...(pdfSource ? { pdfSource } : {}),
	};
}

/**
 * 清洗持久化的片段列表：坏条目逐条丢弃（不丢整个会话），
 * 再走 addFragment 的去重与个数/字符上限，手改 data.json 也撑不爆。
 * 非数组（旧版会话无此字段时调用方不传）返回空列表。
 */
export function sanitizeFragments(raw: unknown): ContextFragment[] {
	if (!Array.isArray(raw)) return [];
	let list: ContextFragment[] = [];
	for (const item of raw) {
		const frag = sanitizeOne(item);
		if (frag) list = addFragment(list, frag).list;
	}
	return list;
}
