// 会话与持久化纯函数（0.3.2 从 utils.ts 纯搬移拆出）：选区上下文、
// 持久化会话校验、data.json 设置/会话/浮窗状态拆分合并。不依赖 Obsidian API。
import type { FloatingPanelState } from "./float";
import {
	sanitizeFragments,
	totalFragmentChars,
	type ContextFragment,
} from "./fragments";

/** PDF 来源（0.6.2）：划词来自 PDF 时记录文件与页码（null=页码未知，不猜） */
export interface PdfSource {
	/** PDF 在仓库里的相对路径 */
	pdfPath: string;
	/** 选区所在页（1 起）；DOM 读不到/手填留空时为 null */
	page: number | null;
}

/** 一轮问答 */
export interface Turn {
	question: string;
	answer: string;
	/**
	 * 本轮附带图片的文件名（0.6.4，仅标注用）：图片本体只活在面板
	 * 内存、只随本轮发送，data URL 绝不进 turns/session/data.json；
	 * 这里只留清洗过的文件名，钉回时标注「附带图片」。
	 */
	imageNames?: string[];
}

/** 划词时捕获的上下文（纯数据，放这里方便单测同选区判断） */
export interface SelectionContext {
	/** 选中的文本 */
	selectedText: string;
	/** 选中文本所在的段落（源码原文） */
	paragraph: string;
	/** 标题路径，如 ["原理深挖", "位置编码"] */
	headingPath: string[];
	/** 笔记文件路径 */
	filePath: string;
	/** 编辑模式下段落结束行号（阅读模式为 undefined，靠原文搜索定位） */
	paragraphEndLine?: number;
	/** 编辑模式下选区起始行号（「选区所在行下方」用） */
	selectionLine?: number;
	/** 编辑模式下选区精确起止（行/列，0.6.1 答案替换/插入定位用；阅读模式无） */
	selectionFrom?: { line: number; ch: number };
	selectionTo?: { line: number; ch: number };
	/**
	 * PDF 划词来源（0.6.2）：有值时 filePath 是伴随笔记（同名 .md，
	 * 钉回目标），paragraph 退化为选区本身；钉回追加到伴随笔记并带
	 * [[file.pdf#page=N]] 引用，绝不写进 PDF。
	 */
	pdfSource?: PdfSource;
}

/**
 * 两次划词是不是同一处选区：常驻面板里重复点同一选区的「问 AI」时，
 * 不该把已有对话当新问题清掉。行号提示不参与比较（笔记编辑后行号会漂移，
 * 文件+选区+段落一致就视为同一处）。
 */
export function sameSelectionContext(
	a: SelectionContext | null,
	b: SelectionContext | null
): boolean {
	if (!a || !b) return false;
	return (
		a.filePath === b.filePath &&
		a.selectedText === b.selectedText &&
		a.paragraph === b.paragraph &&
		(a.pdfSource?.pdfPath ?? null) === (b.pdfSource?.pdfPath ?? null) &&
		(a.pdfSource?.page ?? null) === (b.pdfSource?.page ?? null)
	);
}

/**
 * 还有没有没钉回笔记的已完成问答：常驻面板换新选区/清空/关闭前据此确认，
 * 避免误操作丢对话。已钉回的轮次不算（钉回后继续追问，只算新增的轮次）。
 */
export function hasUnsavedTurns(
	completedTurns: number,
	pinnedTurns: number
): boolean {
	return completedTurns > pinnedTurns;
}

/**
 * 持久化的提问会话（0.3.0）：面板关闭/Obsidian 重启后恢复对话。
 * 存在 data.json 的独立 `session` 键，与设置平级，互不覆盖。
 * firstUserContent 是首轮实际发出的消息原文，恢复后原样重发，
 * 历史不可变（同 assembleChatMessages 的约定）。
 */
export interface PersistedSession {
	version: 1;
	ctx: SelectionContext;
	turns: Turn[];
	/** 已钉回笔记的轮次数（0..turns.length） */
	pinnedTurns: number;
	includeFullNote: boolean;
	/** 输入框未发送的草稿 */
	draft: string;
	firstUserContent: string | null;
	/**
	 * 补充上下文片段（0.6.3）：可选字段，旧版会话没有它，恢复时按空列表；
	 * 首轮已发送的会话里它只作面板展示（内容已在 firstUserContent 里）。
	 */
	fragments?: ContextFragment[];
	/** 保存时间戳（ms），恢复提示用 */
	savedAt: number;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

function optPos(v: unknown): { line: number; ch: number } | undefined {
	if (!isRecord(v)) return undefined;
	const line = optLineNo(v.line);
	const ch = optLineNo(v.ch);
	return line === undefined || ch === undefined ? undefined : { line, ch };
}

function optLineNo(v: unknown): number | undefined {
	return typeof v === "number" && Number.isFinite(v) && v >= 0
		? Math.floor(v)
		: undefined;
}

/**
 * 校验 data.json 里读出的会话：字段类型不对就丢弃整个会话（返回 null），
 * 绝不让损坏/手改的数据把面板带崩；pinnedTurns 夹到合法范围。
 */
export function sanitizePersistedSession(raw: unknown): PersistedSession | null {
	if (!isRecord(raw) || raw.version !== 1) return null;
	const c = raw.ctx;
	if (!isRecord(c)) return null;
	if (
		typeof c.selectedText !== "string" ||
		typeof c.paragraph !== "string" ||
		typeof c.filePath !== "string" ||
		c.filePath === "" ||
		!Array.isArray(c.headingPath) ||
		!c.headingPath.every((h) => typeof h === "string")
	) {
		return null;
	}
	// pdfSource 有则必须形状合法（路径非空 .pdf、页码 null 或正整数），
	// 坏形状丢弃整个会话——宁可不恢复，也不钉回无来源的伴随笔记。
	let pdfSource: PdfSource | undefined;
	if (c.pdfSource !== undefined) {
		const ps = c.pdfSource;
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
	if (!Array.isArray(raw.turns)) return null;
	const turns: Turn[] = [];
	for (const t of raw.turns) {
		if (!isRecord(t) || typeof t.question !== "string" || typeof t.answer !== "string") {
			return null;
		}
		// imageNames 只认字符串数组（截张数/长度）；形状不对只丢该字段，
		// 不丢整个会话。里面绝不该有 data URL——超长串直接滤掉防手改塞入。
		const imageNames = Array.isArray(t.imageNames)
			? t.imageNames
					.filter(
						(n): n is string =>
							typeof n === "string" && n !== "" && n.length <= 80 &&
							!n.startsWith("data:")
					)
					.slice(0, 4)
			: [];
		turns.push({
			question: t.question,
			answer: t.answer,
			...(imageNames.length > 0 ? { imageNames } : {}),
		});
	}
	const pinnedRaw =
		typeof raw.pinnedTurns === "number" && Number.isFinite(raw.pinnedTurns)
			? Math.floor(raw.pinnedTurns)
			: 0;
	return {
		version: 1,
		ctx: {
			selectedText: c.selectedText,
			paragraph: c.paragraph,
			headingPath: [...c.headingPath],
			filePath: c.filePath,
			paragraphEndLine: optLineNo(c.paragraphEndLine),
			selectionLine: optLineNo(c.selectionLine),
			...(optPos(c.selectionFrom)
				? { selectionFrom: optPos(c.selectionFrom) }
				: {}),
			...(optPos(c.selectionTo) ? { selectionTo: optPos(c.selectionTo) } : {}),
			...(pdfSource ? { pdfSource } : {}),
		},
		turns,
		pinnedTurns: Math.min(Math.max(pinnedRaw, 0), turns.length),
		includeFullNote: raw.includeFullNote === true,
		draft: typeof raw.draft === "string" ? raw.draft : "",
		firstUserContent:
			typeof raw.firstUserContent === "string" ? raw.firstUserContent : null,
		// 旧版无 fragments 字段：不写出该键，往返形状不变；有则逐条清洗，
		// 坏片段只丢片段本身，不丢整个会话。
		...(raw.fragments !== undefined
			? { fragments: sanitizeFragments(raw.fragments) }
			: {}),
		savedAt:
			typeof raw.savedAt === "number" && Number.isFinite(raw.savedAt)
				? raw.savedAt
				: 0,
	};
}

/**
 * 把 data.json 原始内容拆成设置 + 会话：设置只取默认值里有的键且类型对得上，
 * `session` 键单独拿走，绝不混进设置对象（否则保存设置时会把会话写进设置、
 * 或保存会话时把 API Key 覆盖掉）。旧版 data.json 没有 session 键，兼容。
 */
export function splitPersistedData<T extends object>(
	raw: unknown,
	defaults: T
): { settings: T; session: PersistedSession | null } {
	const settings = { ...defaults };
	if (!isRecord(raw)) return { settings, session: null };
	const rec = settings as Record<string, unknown>;
	for (const key of Object.keys(defaults)) {
		const v = raw[key];
		// 类型与默认值一致才采纳（手改坏的数值/字符串不带崩设置页）
		if (typeof v === typeof rec[key] && (typeof v !== "number" || Number.isFinite(v))) {
			rec[key] = v;
		}
	}
	return { settings, session: sanitizePersistedSession(raw.session) };
}

/**
 * 组装要写回 data.json 的完整对象：设置字段平铺 + 独立 session / panel 键。
 * session 为 null 时显式写 null（清空/关闭丢弃会话），
 * 设置对象里万一混进了 session/panel 键也先剥掉，以参数为准。
 * panel（0.4.0 浮窗位置/大小/最小化）与设置、会话三方互不覆盖。
 */
export function mergePersistedData<T extends object>(
	settings: T,
	session: PersistedSession | null,
	panel: FloatingPanelState | null = null
): Record<string, unknown> {
	const {
		session: _ignoredSession,
		panel: _ignoredPanel,
		...rest
	} = settings as Record<string, unknown>;
	void _ignoredSession;
	void _ignoredPanel;
	return { ...rest, session, panel };
}

/** 持久化会话体量上限（字符，约数）：防 data.json 被极长会话撑大拖慢同步。 */
export const PERSISTED_SESSION_CAP_CHARS = 200000;

/** 会话大概占多少字符（各文本字段长度和，量级判断够用）。 */
export function persistedSessionChars(s: PersistedSession): number {
	let n =
		s.ctx.selectedText.length +
		s.ctx.paragraph.length +
		s.ctx.filePath.length +
		(s.ctx.pdfSource?.pdfPath.length ?? 0) +
		s.draft.length +
		(s.firstUserContent?.length ?? 0) +
		totalFragmentChars(s.fragments ?? []);
	for (const t of s.turns) {
		n += t.question.length + t.answer.length;
		for (const name of t.imageNames ?? []) n += name.length;
	}
	return n;
}

/**
 * 持久化体量保护：超上限时从最旧的「未钉回」轮次开始丢弃（已钉回的
 * 在笔记里有副本但续问靠它，不动），至少保留最近一轮未钉回；
 * 仍超则截断草稿。返回新会话与丢弃轮数，调用方必须明示用户。
 */
export function capPersistedSession(
	s: PersistedSession,
	capChars: number = PERSISTED_SESSION_CAP_CHARS
): { session: PersistedSession; droppedTurns: number; droppedFragments: number } {
	if (persistedSessionChars(s) <= capChars) {
		return { session: s, droppedTurns: 0, droppedFragments: 0 };
	}
	const turns = [...s.turns];
	let dropped = 0;
	// 未钉回区间 [pinnedTurns, turns.length)，保留最后一轮
	while (
		turns.length - s.pinnedTurns > 1 &&
		persistedSessionChars({ ...s, turns }) > capChars
	) {
		turns.splice(s.pinnedTurns, 1);
		dropped++;
	}
	let session: PersistedSession = { ...s, turns };
	// 片段可重新划词加入，优先级低于草稿：仍超限先从末尾丢片段
	let droppedFragments = 0;
	while (
		persistedSessionChars(session) > capChars &&
		(session.fragments?.length ?? 0) > 0
	) {
		session = { ...session, fragments: session.fragments!.slice(0, -1) };
		droppedFragments++;
	}
	if (persistedSessionChars(session) > capChars && session.draft.length > 0) {
		const over = persistedSessionChars(session) - capChars;
		session = {
			...session,
			draft: session.draft.slice(0, Math.max(0, session.draft.length - over)),
		};
	}
	return { session, droppedTurns: dropped, droppedFragments };
}
