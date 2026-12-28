// AI 接口层：OpenAI 兼容的 /chat/completions，流式（SSE）输出。
// DeepSeek、Ollama、OpenAI 等都走这一套，入参是当前生效的一套模型配置
// （profiles.ts 的 ModelProfile），只换 baseUrl / model / key。
import { requestUrl } from "obsidian";
import type { ModelProfile } from "./profiles";
import {
	checkModelsResponse,
	type ChatContent,
	isLocalOrLanBaseUrl,
	MAX_OUTPUT_CHARS,
	parseModelsResponse,
	parseSseChunk,
} from "./utils";
import { t, type Locale } from "./i18n";
import {
	classifyApiError,
	detectProvider,
	formatProviderCapability,
	redactSecrets,
	type ApiErrorCategory,
} from "./provider";

export {
	classifyApiError,
	detectProvider,
	formatProviderCapability,
	redactSecrets,
} from "./provider";
export type {
	ApiErrorCategory,
	ApiErrorClassification,
	ProviderCapability,
	ProviderKind,
} from "./provider";

/**
 * 带分类的 API 错误（0.5.2）：message 已含原文详情（截断+脱敏）与下一步指引，
 * category/retryable 供自动重试判定。绝不包含 API Key。
 */
export class GlossNoteApiError extends Error {
	readonly category: ApiErrorCategory;
	readonly retryable: boolean;
	readonly status?: number;
	constructor(
		message: string,
		classification: { category: ApiErrorCategory; retryable: boolean },
		status?: number
	) {
		super(message);
		this.name = "GlossNoteApiError";
		this.category = classification.category;
		this.retryable = classification.retryable;
		this.status = status;
	}
}

/** 拼一条分类错误：原文详情截断脱敏在前，指引在后（保留旧文案前缀兼容） */
function classifiedError(opts: {
	baseMessage: string;
	detail?: string;
	status?: number;
	phase: "chat" | "models" | "stream";
	locale: Locale;
	apiKey?: string;
}): GlossNoteApiError {
	const detail = redactSecrets((opts.detail ?? "").slice(0, 300), opts.apiKey);
	const cls = classifyApiError({
		status: opts.status,
		message: `${opts.baseMessage} ${detail}`,
		phase: opts.phase,
	});
	const guidance = t(cls.guidanceKey, undefined, opts.locale);
	return new GlossNoteApiError(`${opts.baseMessage} ${guidance}`, cls, opts.status);
}

/** 这个错误能不能安全自动重试（已分类看标记，未分类按文案现分） */
export function isRetryableApiError(e: unknown): boolean {
	if (e instanceof GlossNoteApiError) return e.retryable;
	if (e instanceof DOMException && e.name === "AbortError") return false;
	const msg = e instanceof Error ? e.message : String(e);
	return classifyApiError({ message: msg, phase: "chat" }).retryable;
}

/** 流式空闲超时：60 秒收不到任何数据就中断（Ollama 加载模型慢也不能无限挂） */
const IDLE_TIMEOUT_MS = 60000;

export interface ChatMessage {
	role: "system" | "user" | "assistant";
	/** 纯文本为字符串；带图提问（0.6.4）为内容块数组，流式解析不变 */
	content: ChatContent;
}

/** 把 baseUrl 规范化：去掉末尾斜杠；DeepSeek 官方地址不带 /v1 也能用，保持用户填的样子 */
function chatCompletionsUrl(baseUrl: string): string {
	const base = baseUrl.replace(/\/+$/, "");
	return `${base}/chat/completions`;
}

function modelsUrl(baseUrl: string): string {
	const base = baseUrl.replace(/\/+$/, "");
	return `${base}/models`;
}

/** 发请求前的统一检查，给出中文错误提示；获取模型列表时模型名可空（正是来选的） */
function validateProfile(
	profile: ModelProfile,
	requireModel = true,
	locale: Locale = "en"
): void {
	if (!profile.baseUrl) {
		throw new Error(t("errNoBaseUrl", undefined, locale));
	}
	if (requireModel && !profile.model) {
		throw new Error(t("errNoModel", undefined, locale));
	}
	// 本机/局域网地址（Ollama 跑在另一台机器上也算）允许空 Key
	if (!profile.apiKey && !isLocalOrLanBaseUrl(profile.baseUrl)) {
		throw new Error(t("errNoApiKey", undefined, locale));
	}
}

function authHeaders(profile: ModelProfile): Record<string, string> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};
	// 留空时用占位值，避免某些实现拒绝无头请求；切 Ollama 预设会清空旧 Key 防跨主机发送
	headers["Authorization"] = `Bearer ${profile.apiKey || "ollama"}`;
	return headers;
}

/**
 * 流式对话：每收到一小段文本就调用 onDelta(增量, 累计全文)。
 * 思考过程（delta.reasoning_content）走 onReasoningDelta 单独回调，
 * 只供面板折叠展示，返回值仍只有正文回答（钉回/历史都不带思考）。
 * signal 用于用户停止生成或关闭面板时中断请求。
 */
export async function streamChat(
	profile: ModelProfile,
	messages: ChatMessage[],
	onDelta: (delta: string, full: string) => void,
	signal?: AbortSignal,
	onReasoningDelta?: (delta: string, full: string) => void,
	options?: { idleTimeoutMs?: number; locale?: Locale }
): Promise<string> {
	const idleTimeoutMs = options?.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
	const locale = options?.locale ?? "en";
	validateProfile(profile, true, locale);

	// 内部控制器：链接调用方的取消信号，再叠加 60 秒空闲超时。
	// 区分「用户停止/关窗」和「超时」，错误提示不一样。
	const controller = new AbortController();
	let timedOut = false;
	let idleTimer: ReturnType<typeof setTimeout> | null = null;
	const armIdleTimer = () => {
		if (idleTimer !== null) clearTimeout(idleTimer);
		idleTimer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, idleTimeoutMs);
	};
	const onCallerAbort = () => controller.abort();
	if (signal) {
		if (signal.aborted) controller.abort();
		else signal.addEventListener("abort", onCallerAbort, { once: true });
	}
	const cleanup = () => {
		if (idleTimer !== null) clearTimeout(idleTimer);
		signal?.removeEventListener("abort", onCallerAbort);
	};
	const abortError = (e: unknown): Error => {
		if (timedOut) {
			// 超时可重试（还没收到增量时由 streamChatWithRetry 决定）；
			// 用户主动停止走下面的 AbortError，永不重试。
			return classifiedError({
				baseMessage: t("errTimeout", { seconds: idleTimeoutMs / 1000 }, locale),
				phase: "stream",
				locale,
				apiKey: profile.apiKey,
			});
		}
		return e instanceof Error ? e : new Error(String(e));
	};

	let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
	try {
		armIdleTimer();
		let response: Response;
		try {
			// requestUrl 不支持流式，SSE 必须 fetch（eslint 配置中 scoped 关闭该规则）
			response = await fetch(chatCompletionsUrl(profile.baseUrl), {
				method: "POST",
				headers: authHeaders(profile),
				body: JSON.stringify({
					model: profile.model,
					messages,
					temperature: profile.temperature,
					stream: true,
				}),
				signal: controller.signal,
			});
		} catch (e) {
			if (e instanceof DOMException && e.name === "AbortError") throw abortError(e);
			const rawMsg = e instanceof Error ? e.message : String(e);
			throw classifiedError({
				baseMessage: t(
					"errNetwork",
					{ msg: redactSecrets(rawMsg.slice(0, 300), profile.apiKey) },
					locale
				),
				detail: rawMsg,
				phase: "chat",
				locale,
				apiKey: profile.apiKey,
			});
		}

		if (!response.ok) {
			// 停止/超时触发的 AbortError 不能吞：吞了会把停止误报成 HTTP 错误
			const detail = await response.text().catch((e) => {
				if (e instanceof DOMException && e.name === "AbortError") throw abortError(e);
				return "";
			});
			throw classifiedError({
				baseMessage: t(
					"errHttp",
					{
						status: response.status,
						detail:
							redactSecrets(detail.slice(0, 300), profile.apiKey) ||
							response.statusText,
					},
					locale
				),
				detail,
				status: response.status,
				phase: "chat",
				locale,
				apiKey: profile.apiKey,
			});
		}
		if (!response.body) {
			throw classifiedError({
				baseMessage: t("errNoStreamBody", undefined, locale),
				phase: "stream",
				locale,
				apiKey: profile.apiKey,
			});
		}

		reader = response.body.getReader();
		const decoder = new TextDecoder("utf-8");
		let buffer = "";
		let full = "";
		let reasoningFull = "";
		let reasoningCapped = false;
		let finishReason: string | null = null as string | null;
		let capped = false; // 已达输出上限，停止接收
		const consume = (chunk: string) => {
			const parsed = parseSseChunk(chunk);
			buffer = parsed.rest;
			if (parsed.errors.length > 0) {
				throw classifiedError({
					baseMessage: t(
						"errEndpoint",
						{
							msg: redactSecrets(
								parsed.errors[0].slice(0, 300),
								profile.apiKey
							),
						},
						locale
					),
					detail: parsed.errors[0],
					phase: "stream",
					locale,
					apiKey: profile.apiKey,
				});
			}
			if (parsed.finishReason) finishReason = parsed.finishReason;
			// 思考增量单独转发，同样设上限防异常长输出占内存/界面；超限只标注一次
			if (onReasoningDelta && !reasoningCapped) {
				for (const delta of parsed.reasoningDeltas) {
					if (reasoningFull.length + delta.length > MAX_OUTPUT_CHARS) {
						const room = MAX_OUTPUT_CHARS - reasoningFull.length;
						const note = t(
							"reasoningCapNote",
							{ max: MAX_OUTPUT_CHARS },
							locale
						);
						const piece = (room > 0 ? delta.slice(0, room) : "") + note;
						reasoningFull += piece;
						onReasoningDelta(piece, reasoningFull);
						reasoningCapped = true;
						break;
					}
					reasoningFull += delta;
					onReasoningDelta(delta, reasoningFull);
				}
			}
			for (const delta of parsed.deltas) {
				if (full.length + delta.length > MAX_OUTPUT_CHARS) {
					// 截到上限就停：异常长输出不再继续占网络/内存/界面
					const room = MAX_OUTPUT_CHARS - full.length;
					if (room > 0) {
						full += delta.slice(0, room);
						onDelta(delta.slice(0, room), full);
					}
					capped = true;
					break;
				}
				full += delta;
				onDelta(delta, full);
			}
			return parsed.done || capped;
		};
		for (;;) {
			let result: ReadableStreamReadResult<Uint8Array>;
			try {
				result = await reader.read();
			} catch (e) {
				if (e instanceof DOMException && e.name === "AbortError") throw abortError(e);
				const rawMsg = e instanceof Error ? e.message : String(e);
				throw classifiedError({
					baseMessage: t(
						"errNetwork",
						{ msg: redactSecrets(rawMsg.slice(0, 300), profile.apiKey) },
						locale
					),
					detail: rawMsg,
					phase: "stream",
					locale,
					apiKey: profile.apiKey,
				});
			}
			if (result.done) break;
			armIdleTimer(); // 收到数据就重置空闲计时
			buffer += decoder.decode(result.value, { stream: true });
			if (consume(buffer)) break;
		}
		// 流结束时把 buffer 里残留的最后一截也解析掉（已达上限则不再接收）
		if (!capped && buffer.trim() !== "") consume(buffer + "\n");

		if (full.trim() === "") {
			throw classifiedError({
				baseMessage: finishReason
					? t("errEmptyAnswerFinish", { reason: finishReason }, locale)
					: t("errorEmptyAnswer", undefined, locale),
				phase: "stream",
				locale,
				apiKey: profile.apiKey,
			});
		}
		if (capped) {
			full += t("answerCapNote", { max: MAX_OUTPUT_CHARS }, locale);
		} else if (finishReason === "length") {
			full += t("answerTruncatedLength", undefined, locale);
		} else if (finishReason === "content_filter") {
			full += t("answerTruncatedFilter", undefined, locale);
		}
		return full;
	} finally {
		cleanup();
		// error 帧/超时等提前退出时立刻释放连接，不等服务端自己断
		void reader?.cancel().catch(() => {});
	}
}

/**
 * 请求 /models 并解析 JSON（测试连接与获取模型列表共用）：
 * requestUrl 绕 CORS、符合官方规范；30 秒超时、HTTP/JSON 错误都抛中文提示。
 */
async function requestModelsJson(
	profile: ModelProfile,
	requireModel: boolean,
	locale: Locale = "en"
): Promise<unknown> {
	validateProfile(profile, requireModel, locale);
	// requestUrl 不支持 AbortSignal：用 Promise.race 做 30 秒超时，
	// 超时后界面先返回（底层请求自行结束），校验逻辑与旧 fetch 版一致。
	let timer: ReturnType<typeof setTimeout> | null = null;
	// 超时错误打标记识别，不靠匹配文案（文案随语言变）
	const timeoutError = classifiedError({
		baseMessage: t("errConnectTimeout", undefined, locale),
		phase: "models",
		locale,
		apiKey: profile.apiKey,
	});
	(timeoutError as Error & { glossnoteTimeout?: boolean }).glossnoteTimeout = true;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(timeoutError), 30000);
	});
	try {
		let response;
		try {
			response = await Promise.race([
				requestUrl({
					url: modelsUrl(profile.baseUrl),
					method: "GET",
					headers: authHeaders(profile),
					throw: false,
				}),
				timeout,
			]);
		} catch (e) {
			if (
				e instanceof Error &&
				(e as Error & { glossnoteTimeout?: boolean }).glossnoteTimeout
			) {
				throw e;
			}
			const rawMsg = e instanceof Error ? e.message : String(e);
			throw classifiedError({
				baseMessage: t(
					"errNetworkModels",
					{ msg: redactSecrets(rawMsg.slice(0, 300), profile.apiKey) },
					locale
				),
				detail: rawMsg,
				phase: "models",
				locale,
				apiKey: profile.apiKey,
			});
		}
		if (response.status < 200 || response.status >= 300) {
			throw classifiedError({
				baseMessage: `HTTP ${response.status}: ${redactSecrets(response.text.slice(0, 200), profile.apiKey)}`,
				detail: response.text,
				status: response.status,
				phase: "models",
				locale,
				apiKey: profile.apiKey,
			});
		}
		let json: unknown;
		try {
			json = JSON.parse(response.text);
		} catch {
			throw classifiedError({
				baseMessage: t("errNotJson", undefined, locale),
				phase: "models",
				locale,
				apiKey: profile.apiKey,
			});
		}
		return json;
	} finally {
		if (timer !== null) clearTimeout(timer);
	}
}

/**
 * 测试连接：请求 /models 验证地址/Key/模型，成功返回说明 + 能力摘要
 * （含思考过程提示）。能力是按地址/模型名确定性推导的，不额外探测。
 */
export async function testConnection(
	profile: ModelProfile,
	locale: Locale = "en"
): Promise<string> {
	const json = await requestModelsJson(profile, true, locale);
	const cap = detectProvider(profile.baseUrl, profile.model);
	return `${checkModelsResponse(json, profile.model, locale)} ${formatProviderCapability(cap, locale)}`;
}

/**
 * 获取模型列表（设置页下拉用）：用当前 baseUrl/Key 请求 /models。
 * 模型名可空（正是来选的）；列表为空抛错，调用方显示错误并保留手动填写。
 */
export async function fetchModels(
	profile: ModelProfile,
	locale: Locale = "en"
): Promise<string[]> {
	const json = await requestModelsJson(profile, false, locale);
	const ids = parseModelsResponse(json, locale);
	if (ids.length === 0) {
		const cap = detectProvider(profile.baseUrl, profile.model);
		throw classifiedError({
			baseMessage: `${t("errModelsEmpty", undefined, locale)} ${formatProviderCapability(cap, locale)}`,
			phase: "models",
			locale,
			apiKey: profile.apiKey,
		});
	}
	return ids;
}

/**
 * 安全自动重试一次（0.5.2）：仅当错误可重试（网络/限流/服务端/超时）
 * 且还没收到任何增量（正文或思考）时，用同一 profile/同一 messages 重发一次。
 * 已流出部分内容绝不重试（防重复拼接）；用户停止（AbortError）绝不重试；
 * 认证/模型不存在/上下文超限等改配置才有用的错误也不重试。
 * 草稿/会话由调用方原样保留——本函数不碰任何状态。
 */
export async function streamChatWithRetry(
	profile: ModelProfile,
	messages: ChatMessage[],
	onDelta: (delta: string, full: string) => void,
	signal?: AbortSignal,
	onReasoningDelta?: (delta: string, full: string) => void,
	options?: {
		idleTimeoutMs?: number;
		locale?: Locale;
		/** 重试前通知（界面提示用）；error 是第一次失败的错误 */
		onRetry?: (info: { error: Error; category: ApiErrorCategory }) => void;
		/** 重试前等待毫秒（默认 600，给限流一点喘息；测试可传 0） */
		retryDelayMs?: number;
	}
): Promise<string> {
	let receivedDelta = false;
	const wrappedDelta = (delta: string, full: string) => {
		receivedDelta = true;
		onDelta(delta, full);
	};
	const wrappedReasoning = onReasoningDelta
		? (delta: string, full: string) => {
				receivedDelta = true;
				onReasoningDelta(delta, full);
			}
		: undefined;
	try {
		return await streamChat(
			profile,
			messages,
			wrappedDelta,
			signal,
			wrappedReasoning,
			options
		);
	} catch (e) {
		if (
			receivedDelta ||
			signal?.aborted ||
			(e instanceof DOMException && e.name === "AbortError") ||
			!isRetryableApiError(e)
		) {
			throw e;
		}
		const error = e instanceof Error ? e : new Error(String(e));
		const category =
			error instanceof GlossNoteApiError
				? error.category
				: classifyApiError({ message: error.message, phase: "chat" }).category;
		options?.onRetry?.({ error, category });
		const delayMs = options?.retryDelayMs ?? 600;
		if (delayMs > 0) {
			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(resolve, delayMs);
				signal?.addEventListener(
					"abort",
					() => {
						clearTimeout(timer);
						reject(new DOMException("Aborted", "AbortError"));
					},
					{ once: true }
				);
			});
		}
		if (signal?.aborted) {
			throw new DOMException("Aborted", "AbortError");
		}
		// 第二次失败原样抛出（不再重试）；已收到增量与否由调用方按现状处理
		return streamChat(
			profile,
			messages,
			wrappedDelta,
			signal,
			wrappedReasoning,
			options
		);
	}
}
