// 对话与接口纯函数（0.3.2 从 utils.ts 纯搬移拆出）：SSE 流解析、
// 消息组装、token 估算与历史裁剪、/models 响应解析、本机/局域网地址判断。
// 不依赖 Obsidian API，可直接用 Node 做单元测试。
import type { PdfSource, Turn } from "./session";
import { fragmentSourceLabel, type ContextFragment } from "./fragments";
import { t, type Locale } from "./i18n";
import { classifyApiError, redactSecrets } from "./provider";
import { IMAGE_TOKEN_ESTIMATE } from "./vision";

/** 「带整篇」时整篇笔记的最大字符数，超过截断，防止一次请求过大 */
export const FULL_NOTE_CAP = 60000;

/** 单次回答的最大字符数：超过就停止接收，防止异常长输出拖垮界面 */
export const MAX_OUTPUT_CHARS = 100000;

/** OpenAI 兼容多模态内容块（0.6.4 图片提问）：文本块 + 图片块 */
export type ChatContentPart =
	| { type: "text"; text: string }
	| { type: "image_url"; image_url: { url: string; detail: "auto" } };

/** 一条消息的 content：纯文本是字符串，带图时是内容块数组 */
export type ChatContent = string | ChatContentPart[];

/**
 * 组装本轮 user content：没图保持纯字符串（与旧版线格式一字不差，
 * 纯文本端点不受影响）；有图拼 [文本块, 图片块...]，图片走
 * image_url data URL。图片只随本轮发送，历史轮次仍是纯文本。
 */
export function buildUserContent(
	text: string,
	images?: { dataUrl: string }[]
): ChatContent {
	if (!images || images.length === 0) return text;
	return [
		{ type: "text", text },
		...images.map(
			(img): ChatContentPart => ({
				type: "image_url",
				image_url: { url: img.dataUrl, detail: "auto" },
			})
		),
	];
}

/** content 的估算 token：文本按字符估，图片按张粗估（标注估算用） */
export function contentTokens(content: ChatContent): number {
	if (typeof content === "string") return estimateTokens(content);
	return content.reduce(
		(sum, part) =>
			sum +
			(part.type === "text"
				? estimateTokens(part.text)
				: IMAGE_TOKEN_ESTIMATE),
		0
	);
}

/**
 * 接口地址是不是本机/局域网（本地 Ollama 等不需要 API Key）。
 * 按 URL 的 hostname 判断，不用 includes，避免 ?x=localhost 之类绕过。
 */
export function isLocalOrLanBaseUrl(baseUrl: string): boolean {
	let host: string;
	try {
		host = new URL(baseUrl).hostname.toLowerCase();
	} catch {
		return false;
	}
	if (host === "localhost" || host.endsWith(".local") || host === "::1" || host === "[::1]") {
		return true;
	}
	const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
	if (!m) return false;
	const [a, b] = [Number(m[1]), Number(m[2])];
	return (
		a === 127 || // 回环
		a === 10 || // 私网
		(a === 172 && b >= 16 && b <= 31) || // 私网
		(a === 192 && b === 168) || // 私网
		(a === 169 && b === 254) || // 链路本地
		a === 0
	);
}

/** SSE 解析结果：文本/思考增量、是否收到 [DONE]、流内错误帧、结束原因、未解析完的尾巴 */
export interface SseParseResult {
	deltas: string[];
	/** 思考过程增量（delta.reasoning_content，DeepSeek reasoner 等）；只展示，不进问答历史 */
	reasoningDeltas: string[];
	done: boolean;
	/** 流内 error 帧的错误信息（HTTP 200 里夹带错误，中转站常见） */
	errors: string[];
	/** choices[0].finish_reason，如 stop / length / content_filter */
	finishReason: string | null;
	rest: string;
}

/**
 * 解析 OpenAI 兼容接口的 SSE 流片段。
 * 流的格式是一行行 `data: {json}`，以空行分隔，最后是 `data: [DONE]`。
 * 网络分片可能把一行切成两半，所以把没读完的部分作为 rest 返回，
 * 下次和新数据拼起来再解析。
 */
export function parseSseChunk(buffer: string): SseParseResult {
	const deltas: string[] = [];
	const reasoningDeltas: string[] = [];
	const errors: string[] = [];
	let finishReason: string | null = null;
	let done = false;
	const lines = buffer.split("\n");
	// 最后一截可能不完整（没有以 \n 结尾），留到下次
	const rest = buffer.endsWith("\n") ? "" : lines.pop() ?? "";
	if (buffer.endsWith("\n")) lines.pop(); // 去掉末尾空串
	for (const raw of lines) {
		const line = raw.trim();
		if (!line.startsWith("data:")) continue;
		const payload = line.slice(5).trim();
		if (payload === "[DONE]") {
			done = true;
			continue;
		}
		if (payload === "") continue;
		try {
			const json = JSON.parse(payload) as {
				error?: unknown;
				choices?: {
					finish_reason?: unknown;
					delta?: { content?: unknown; reasoning_content?: unknown };
				}[];
			} | null;
			// 流内错误帧：{"error": {"message": "..."}} 或 {"error": "..."}
			if (json?.error) {
				const err = json.error;
				const msg =
					typeof err === "string"
						? err
						: ((err as { message?: unknown }).message ?? JSON.stringify(err));
				errors.push(typeof msg === "string" ? msg : JSON.stringify(msg));
				continue;
			}
			const choice = json?.choices?.[0];
			if (typeof choice?.finish_reason === "string") {
				finishReason = choice.finish_reason;
			}
			const delta = choice?.delta?.content;
			if (typeof delta === "string" && delta !== "") {
				deltas.push(delta);
			}
			// 思考过程与正文分开收集：面板折叠展示，绝不混进回答/钉回内容
			const reasoning = choice?.delta?.reasoning_content;
			if (typeof reasoning === "string" && reasoning !== "") {
				reasoningDeltas.push(reasoning);
			}
		} catch {
			// 单行 JSON 解析失败就跳过，不中断整个流
		}
	}
	return { deltas, reasoningDeltas, done, errors, finishReason, rest };
}

/** 组装第一轮提问：把选区、段落、标题路径（可选整篇）拼成给模型的上下文 */
export function buildFirstUserMessage(opts: {
	selectedText: string;
	paragraph: string;
	headingPath: string[];
	question: string;
	fullNote?: string;
	/** PDF 来源（0.6.2）：首轮消息带文件名+页码，模型知道出处 */
	pdfSource?: PdfSource;
	/** 补充上下文片段（0.6.3）：逐条带来源标签，排在主选区之后、整篇之前 */
	fragments?: ContextFragment[];
	/** 上下文标签语言（跟随 UI 语言；回答语言由系统提示词按提问语言决定） */
	locale?: Locale;
}): string {
	const locale = opts.locale ?? "en";
	const parts: string[] = [];
	if (opts.pdfSource) {
		parts.push(
			t(
				"ctxPdfSource",
				{
					file: opts.pdfSource.pdfPath,
					page:
						opts.pdfSource.page === null
							? t("pdfPageUnknown", undefined, locale)
							: t("pdfPageSuffix", { page: opts.pdfSource.page }, locale),
				},
				locale
			)
		);
	} else if (opts.headingPath.length > 0) {
		parts.push(t("ctxSection", { path: opts.headingPath.join(" > ") }, locale));
	}
	parts.push(t("ctxSelected", { text: opts.selectedText }, locale));
	if (opts.paragraph && opts.paragraph.trim() !== opts.selectedText.trim()) {
		parts.push(t("ctxParagraph", { text: opts.paragraph }, locale));
	}
	// 补充片段：每条标号+来源，段落与选区不同才附段落（同主选区规则）
	(opts.fragments ?? []).forEach((frag, i) => {
		parts.push(
			t(
				"ctxFragment",
				{ n: i + 1, source: fragmentSourceLabel(frag), text: frag.text },
				locale
			)
		);
		if (frag.paragraph && frag.paragraph.trim() !== frag.text.trim()) {
			parts.push(t("ctxParagraph", { text: frag.paragraph }, locale));
		}
	});
	if (opts.fullNote) {
		const capped =
			opts.fullNote.length > FULL_NOTE_CAP
				? opts.fullNote.slice(0, FULL_NOTE_CAP) +
					t("ctxFullNoteTruncated", undefined, locale)
				: opts.fullNote;
		parts.push(t("ctxFullNote", { text: capped }, locale));
	}
	parts.push(t("ctxQuestion", { text: opts.question }, locale));
	return parts.join("\n\n");
}

/**
 * 组装多轮消息：系统提示词 + 历史 + 本轮问题。
 * 第一轮 user 消息用 firstUserContent（首轮实际发出的原文缓存），
 * 后续轮次原样重发，绝不按当前开关/文件内容重建——历史不可变，
 * 否则切换「带整篇」或编辑笔记会静默改写模型看过的上下文。
 */
export function assembleChatMessages(opts: {
	systemPrompt: string;
	turns: Turn[];
	firstUserContent: string | null;
	question: string;
	/** 本轮是第一轮时实际要发的第一轮消息（带上下文） */
	firstQuestionContent?: string;
	/**
	 * 本轮附带的图片（0.6.4）：只挂在本轮 user 消息上，
	 * 历史轮次不重发图片（data URL 不进 turns/持久化）。
	 */
	currentImages?: { dataUrl: string }[];
}): { role: "system" | "user" | "assistant"; content: ChatContent }[] {
	const messages: { role: "system" | "user" | "assistant"; content: ChatContent }[] = [
		{ role: "system", content: opts.systemPrompt },
	];
	for (let i = 0; i < opts.turns.length; i++) {
		const t = opts.turns[i];
		messages.push({
			role: "user",
			content: i === 0 ? (opts.firstUserContent ?? t.question) : t.question,
		});
		messages.push({ role: "assistant", content: t.answer });
	}
	messages.push({
		role: "user",
		content: buildUserContent(
			opts.turns.length === 0
				? (opts.firstQuestionContent ?? opts.question)
				: opts.question,
			opts.currentImages
		),
	});
	return messages;
}

/**
 * 粗略估算 token 数（0.3.1 成本可见性）：约 2 字符 ≈ 1 token。
 * 这只是量级估算（中文实际约 1.5 字符/token、英文更省），
 * 界面上一律标注「估算」，绝不冒充接口的真实计费数字。
 */
export function estimateTokens(text: string): number {
	return Math.ceil(text.length / 2);
}

/** 数字加千分位逗号，界面显示用（如 12,345） */
export function formatCount(n: number): string {
	return Math.round(n)
		.toString()
		.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 历史估算超过这个 token 数就警告并在发送时裁剪中间轮次 */
export const HISTORY_TOKEN_THRESHOLD = 30000;

export interface ChatMessageLike {
	role: "system" | "user" | "assistant";
	content: ChatContent;
}

/** 一组消息的估算 token 总数（图片按张粗估） */
export function estimateMessagesTokens(messages: ChatMessageLike[]): number {
	return messages.reduce((sum, m) => sum + contentTokens(m.content), 0);
}

/**
 * 面板历史的估算大小：首轮 user 按实际发出的 firstUserContent 算
 * （含选区/段落/整篇），其余轮次按问题+回答算。不含系统提示词与本轮问题。
 */
export function estimateHistoryTokens(
	turns: Turn[],
	firstUserContent: string | null
): number {
	let sum = 0;
	for (let i = 0; i < turns.length; i++) {
		sum += estimateTokens(
			i === 0 ? (firstUserContent ?? turns[i].question) : turns[i].question
		);
		sum += estimateTokens(turns[i].answer);
	}
	return sum;
}

export interface TrimResult<T extends ChatMessageLike> {
	/** 实际发送的消息（未裁剪时就是原数组内容） */
	messages: T[];
	/** 被裁掉的中间轮次数（0 = 没裁） */
	trimmedTurns: number;
	/** 裁剪前估算 token */
	estimatedTokens: number;
	/** 裁剪后实际发送估算 token */
	sentTokens: number;
	/** 裁剪前是否已超阈值（超了但无可裁时调用方也要明示，不许静默） */
	overThreshold: boolean;
}

/**
 * 发送前裁剪过长历史：只改「发出去的消息」，面板完整记录不动。
 * 保留系统提示词 + 首轮问答 + 最近的连续轮次 + 本轮问题，
 * 从中间最旧的轮次开始整轮丢弃（user+assistant 成对，角色交替不乱），
 * 直到估算 ≤ 阈值。最近一轮无论如何保留（本轮问题多半接它的话），
 * 哪怕它本身就超阈值——那种情况 trimmedTurns 可能为 0，
 * 调用方凭 overThreshold 明示用户，绝不静默超发或静默丢弃。
 */
export function trimMessagesForSend<T extends ChatMessageLike>(
	messages: T[],
	threshold: number = HISTORY_TOKEN_THRESHOLD
): TrimResult<T> {
	const estimatedTokens = estimateMessagesTokens(messages);
	const base: TrimResult<T> = {
		messages,
		trimmedTurns: 0,
		estimatedTokens,
		sentTokens: estimatedTokens,
		overThreshold: estimatedTokens > threshold,
	};
	if (!base.overThreshold) return base;
	// 结构约定（assembleChatMessages 产出）：[system, (user, assistant)*, user本轮]
	// 历史轮次对数 = (总数 - system - 本轮) / 2；结构对不上就不裁（宁可超发并明示）
	if (
		messages.length < 2 ||
		messages[0].role !== "system" ||
		messages[messages.length - 1].role !== "user" ||
		(messages.length - 2) % 2 !== 0
	) {
		return base;
	}
	const pairCount = (messages.length - 2) / 2;
	// 首轮 + 最近一轮都保留，中间至少要有 1 轮才裁得动
	if (pairCount < 3) return base;
	const pair = (i: number): T[] => [messages[1 + i * 2], messages[2 + i * 2]];
	const pairTokens = (i: number): number => estimateMessagesTokens(pair(i));
	const mandatory =
		contentTokens(messages[0].content) +
		pairTokens(0) +
		contentTokens(messages[messages.length - 1].content);
	// 从最近一轮往前攒连续后缀，塞得下才收；最近一轮强制保留
	let suffixStart = pairCount; // 后缀为 pair(suffixStart..pairCount-1)
	let suffixTokens = 0;
	for (let i = pairCount - 1; i >= 1; i--) {
		const t = pairTokens(i);
		if (i === pairCount - 1 || mandatory + suffixTokens + t <= threshold) {
			suffixStart = i;
			suffixTokens += t;
		} else {
			break;
		}
	}
	const trimmedTurns = suffixStart - 1; // 首轮与后缀之间的轮次
	if (trimmedTurns <= 0) return base;
	const kept: T[] = [messages[0], ...pair(0)];
	for (let i = suffixStart; i < pairCount; i++) kept.push(...pair(i));
	kept.push(messages[messages.length - 1]);
	return {
		messages: kept,
		trimmedTurns,
		estimatedTokens,
		sentTokens: estimateMessagesTokens(kept),
		overThreshold: true,
	};
}

/**
 * 解析 /models 响应拿模型 id 列表（设置页下拉用）：{error}、缺少 data
 * 数组、非对象都抛中文错误；id 去重保序，空列表返回 [] 由调用方提示。
 */
export function parseModelsResponse(json: unknown, locale: Locale = "en"): string[] {
	if (json === null || typeof json !== "object" || Array.isArray(json)) {
		const base = t("errNotExpectedJson", undefined, locale);
		const cls = classifyApiError({ message: base, phase: "models" });
		throw new Error(`${base} ${t(cls.guidanceKey, undefined, locale)}`);
	}
	const obj = json as { error?: unknown; data?: unknown };
	if (obj.error) {
		const msg =
			typeof obj.error === "string"
				? obj.error
				: ((obj.error as { message?: unknown })?.message ?? JSON.stringify(obj.error));
		const rawMsg = typeof msg === "string" ? msg : JSON.stringify(msg);
		const base = t(
			"errEndpoint",
			{ msg: redactSecrets(rawMsg.slice(0, 300)) },
			locale
		);
		const cls = classifyApiError({ message: rawMsg, phase: "models" });
		throw new Error(`${base} ${t(cls.guidanceKey, undefined, locale)}`);
	}
	if (!Array.isArray(obj.data)) {
		const base = t("errMissingDataArray", undefined, locale);
		const cls = classifyApiError({ message: base, phase: "models" });
		throw new Error(`${base} ${t(cls.guidanceKey, undefined, locale)}`);
	}
	const ids: string[] = [];
	for (const m of obj.data) {
		const id = (m as { id?: unknown })?.id;
		if (typeof id === "string" && id !== "" && !ids.includes(id)) ids.push(id);
	}
	return ids;
}

/**
 * 校验 /models 响应并生成中文说明。2xx 不等于成功：
 * 解析失败、{error}、缺少 data 数组都抛错；模型列表为空只报「未验证」，
 * 不误报连接成功。返回给用户看的说明文字。
 */
export function checkModelsResponse(
	json: unknown,
	model: string,
	locale: Locale = "en"
): string {
	const ids = parseModelsResponse(json, locale);
	if (ids.length === 0) {
		return t("modelsEmptyUnverified", { model }, locale);
	}
	if (!ids.includes(model)) {
		return t(
			"modelsNotInList",
			{ model, list: ids.slice(0, 8).join(t("listJoiner", undefined, locale)) },
			locale
		);
	}
	return t("modelsOk", { model }, locale);
}

// ---------- 0.3.3 隐私护栏 / Ollama 提示 / 诊断（纯函数） ----------

/** 接口地址的主机名（小写）；解析不了返回空串。诊断信息只露主机，不露完整地址/Key。 */
export function baseUrlHost(baseUrl: string): string {
	try {
		return new URL(baseUrl).hostname.toLowerCase();
	} catch {
		return "";
	}
}

/**
 * 两个地址是不是不同 origin（协议 + 主机名 + 有效端口；都解析得出
 * 且 origin 不同才算换端点）。同主机换端口/协议可能是另一个服务
 * 实例、甚至明文通道，旧 Key 不能跟着过去；只改路径（如补 /v1）
 * 不算换端点。默认端口归一：https://x:443 与 https://x 同 origin。
 */
export function baseUrlHostChanged(oldUrl: string, newUrl: string): boolean {
	const origin = (u: string): string => {
		try {
			const parsed = new URL(u);
			const port =
				parsed.port ||
				(parsed.protocol === "https:"
					? "443"
					: parsed.protocol === "http:"
						? "80"
						: "");
			return `${parsed.protocol}//${parsed.hostname.toLowerCase()}:${port}`;
		} catch {
			return "";
		}
	};
	const a = origin(oldUrl);
	const b = origin(newUrl);
	return a !== "" && b !== "" && a !== b;
}

/**
 * 非 HTTPS 且不是本机/局域网：Key 与笔记内容会明文过公网，
 * 设置页据此强确认。解析不了的地址不判危险（交给连接测试报错）。
 */
export function isInsecureRemoteBaseUrl(baseUrl: string): boolean {
	let protocol: string;
	try {
		protocol = new URL(baseUrl).protocol;
	} catch {
		return false;
	}
	return protocol === "http:" && !isLocalOrLanBaseUrl(baseUrl);
}

/** 是不是 Ollama 常见地址（11434 端口或主机名含 ollama）。 */
export function isOllamaBaseUrl(baseUrl: string): boolean {
	try {
		const u = new URL(baseUrl);
		return u.port === "11434" || u.hostname.toLowerCase().includes("ollama");
	} catch {
		return false;
	}
}

/** Ollama 未设 num_ctx 时常见上下文窗口量级（提示阈值，非精确值）。 */
export const OLLAMA_COMMON_CTX_TOKENS = 8192;

/**
 * Ollama 上下文超限提示：估算超过常见窗口就警告会被静默截断，
 * 建议关「带整篇」/缩短历史，或在 Ollama 侧调大 num_ctx。不超/非 Ollama 返回空串。
 */
export function ollamaContextWarning(
	baseUrl: string,
	estimatedTokens: number,
	locale: Locale = "en"
): string {
	if (!isOllamaBaseUrl(baseUrl)) return "";
	if (estimatedTokens <= OLLAMA_COMMON_CTX_TOKENS) return "";
	return t(
		"ollamaWarning",
		{
			tokens: formatCount(estimatedTokens),
			ctx: formatCount(OLLAMA_COMMON_CTX_TOKENS),
		},
		locale
	);
}

/**
 * 复制诊断信息（无遥测、用户主动复制）：只含版本/主机/模型/状态，
 * 绝不含 API Key、笔记正文、选区或问答内容。
 */
export function buildDiagnostics(opts: {
	version: string;
	baseUrl: string;
	model: string;
	profileName: string;
	turns: number;
	includeFullNote: boolean;
	lastError: string | null;
	locale?: Locale;
}): string {
	const locale = opts.locale ?? "en";
	return [
		`GlossNote ${opts.version}`,
		t("diagProfile", { name: opts.profileName }, locale),
		t(
			"diagHost",
			{ host: baseUrlHost(opts.baseUrl) || t("diagHostMissing", undefined, locale) },
			locale
		),
		t(
			"diagModel",
			{ model: opts.model || t("diagNotSet", undefined, locale) },
			locale
		),
		t(
			"diagTurns",
			{
				count: opts.turns,
				full: t(opts.includeFullNote ? "diagOn" : "diagOff", undefined, locale),
			},
			locale
		),
		t(
			"diagLastError",
			{ error: opts.lastError ?? t("diagNone", undefined, locale) },
			locale
		),
	].join("\n");
}
