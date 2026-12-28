// 端点兼容纯函数（0.5.2）：服务商能力检测 + API 错误分类。
// 全部确定性推导（主机/端口/模型名/状态码/错误文案），不发任何探测请求；
// /models 是否真的可用仍以测试连接/获取列表的实际结果为准。
// 不依赖 Obsidian API，可直接用 Node 做单元测试。
import { t, type Locale, type StringKey } from "./i18n";

export type ProviderKind = "deepseek" | "openai" | "ollama" | "custom";

export interface ProviderCapability {
	kind: ProviderKind;
	/** 预期支持 GET /models（自定义端点按 OpenAI 兼容假设，失败可手动填模型） */
	supportsModels: boolean;
	/** 预期支持 SSE 流式 /chat/completions */
	supportsStream: boolean;
	/**
	 * 当前模型预期会产出思考过程（reasoning_content）。
	 * 只决定提示文案；面板实际显示什么仍以接口真正返回的字段为准。
	 */
	supportsReasoning: boolean;
	/** 提示文案的 i18n 键（设置页/测试连接按当前语言渲染） */
	notes: StringKey[];
}

/** 模型名像不像推理模型（跨服务商通用启发式，宁可漏报不误报普通模型） */
function modelLooksReasoning(model: string): boolean {
	const m = model.toLowerCase();
	return (
		m.includes("reasoner") ||
		m.includes("reasoning") ||
		m.includes("thinking") ||
		m.includes("qwq") ||
		/(^|[-_/])r1($|[-_:.])/.test(m) ||
		/^o[134](-|$)/.test(m) ||
		m.startsWith("gpt-5") ||
		m.includes("gpt-oss")
	);
}

/**
 * 按 baseUrl 主机/端口 + 模型名检测服务商能力（纯函数，无网络）。
 * 主机决定 kind；模型名只影响 supportsReasoning。
 * 地址解析不了时 kind=custom 且三项能力全 false，提示先修地址。
 */
export function detectProvider(
	baseUrl: string,
	model?: string
): ProviderCapability {
	const modelName = (model ?? "").trim();
	let url: URL;
	try {
		url = new URL(baseUrl.trim());
	} catch {
		return {
			kind: "custom",
			supportsModels: false,
			supportsStream: false,
			supportsReasoning: false,
			notes: ["providerNoteInvalidUrl"],
		};
	}
	const host = url.hostname.toLowerCase();
	const path = url.pathname.replace(/\/+$/, "");
	const reasoningByModel = modelLooksReasoning(modelName);

	if (host === "api.deepseek.com" || host.endsWith(".deepseek.com")) {
		return {
			kind: "deepseek",
			supportsModels: true,
			supportsStream: true,
			// 没填模型时按「该服务商有推理模型可选」报 true；填了按模型名判
			supportsReasoning: modelName === "" ? true : reasoningByModel,
			notes: ["providerNoteDeepseek"],
		};
	}
	if (host === "api.openai.com" || host.endsWith(".openai.com")) {
		const notes: StringKey[] = ["providerNoteOpenai"];
		if (!path.endsWith("/v1")) notes.push("providerNoteMissingV1");
		return {
			kind: "openai",
			supportsModels: true,
			supportsStream: true,
			supportsReasoning: modelName === "" ? true : reasoningByModel,
			notes,
		};
	}
	if (url.port === "11434" || host.includes("ollama")) {
		const notes: StringKey[] = ["providerNoteOllama"];
		if (!path.endsWith("/v1")) notes.push("providerNoteMissingV1");
		return {
			kind: "ollama",
			supportsModels: true,
			supportsStream: true,
			// 本地模型五花八门：没填模型不猜，填了按名字判
			// （qwen3 等混合思考模型名字里不带 thinking，漏报只影响提示）
			supportsReasoning: reasoningByModel || modelName.toLowerCase().startsWith("qwen3"),
			notes,
		};
	}
	return {
		kind: "custom",
		supportsModels: true,
		supportsStream: true,
		supportsReasoning: reasoningByModel,
		notes: ["providerNoteCustom"],
	};
}

const KIND_LABEL_KEYS: Record<ProviderKind, StringKey> = {
	deepseek: "providerKindDeepseek",
	openai: "providerKindOpenai",
	ollama: "providerKindOllama",
	custom: "providerKindCustom",
};

/** 能力摘要一行字（设置页当前配置 / 测试连接成功提示共用） */
export function formatProviderCapability(
	cap: ProviderCapability,
	locale: Locale = "en"
): string {
	const yesNo = (v: boolean) => t(v ? "capYes" : "capNo", undefined, locale);
	const summary = t(
		"providerSummary",
		{
			kind: t(KIND_LABEL_KEYS[cap.kind], undefined, locale),
			models: yesNo(cap.supportsModels),
			stream: yesNo(cap.supportsStream),
			reasoning: yesNo(cap.supportsReasoning),
		},
		locale
	);
	const notes = cap.notes.map((k) => t(k, undefined, locale)).join(" ");
	return notes ? `${summary} ${notes}` : summary;
}

// ---------- API 错误分类 ----------

export type ApiErrorCategory =
	| "auth"
	| "model-not-found"
	| "rate-limit"
	| "context-length"
	| "network"
	| "cors"
	| "timeout"
	| "server"
	| "bad-response"
	| "unknown";

export interface ApiErrorClassification {
	category: ApiErrorCategory;
	/** 能不能安全自动重试一次（还没收到任何增量时）：网络/限流/服务端/超时才行 */
	retryable: boolean;
	/** 下一步指引的 i18n 键 */
	guidanceKey: StringKey;
}

const GUIDANCE_KEYS: Record<ApiErrorCategory, StringKey> = {
	auth: "errGuideAuth",
	"model-not-found": "errGuideModelNotFound",
	"rate-limit": "errGuideRateLimit",
	"context-length": "errGuideContextLength",
	network: "errGuideNetwork",
	cors: "errGuideCors",
	timeout: "errGuideTimeout",
	server: "errGuideServer",
	"bad-response": "errGuideBadResponse",
	unknown: "errGuideUnknown",
};

function result(
	category: ApiErrorCategory,
	retryable: boolean
): ApiErrorClassification {
	return { category, retryable, guidanceKey: GUIDANCE_KEYS[category] };
}

/**
 * 把一次 API 失败分类（纯函数）：状态码优先，文案兜底。
 * phase 只作辅助（models 阶段的 404 更像地址不对而非模型不存在）。
 * 判定顺序刻意为之：上下文超限常是 400、模型不存在常是 404/400，
 * 必须先按文案认出来，才不会被状态码的粗分类吞掉。
 */
export function classifyApiError(input: {
	status?: number;
	message: string;
	phase?: "chat" | "models" | "stream";
}): ApiErrorClassification {
	const status = input.status;
	const msg = (input.message ?? "").toLowerCase();

	// CORS：浏览器文案里明说跨域才算（fetch failed 本身分不清 CORS 与断网，
	// 那种归 network，指引里会同时提醒 Ollama 的 OLLAMA_ORIGINS）
	if (
		msg.includes("cors") ||
		msg.includes("cross-origin") ||
		msg.includes("access-control-allow-origin")
	) {
		return result("cors", false);
	}
	if (
		msg.includes("context length") ||
		msg.includes("context_length") ||
		msg.includes("maximum context") ||
		msg.includes("too many tokens") ||
		msg.includes("prompt is too long") ||
		msg.includes("input is too long") ||
		/上下文/.test(msg) && /超|过长/.test(msg)
	) {
		return result("context-length", false);
	}
	if (
		status === 401 ||
		status === 403 ||
		msg.includes("invalid api key") ||
		msg.includes("incorrect api key") ||
		msg.includes("unauthorized") ||
		msg.includes("authentication") ||
		msg.includes("no api key") ||
		/还没有填 api key/.test(msg)
	) {
		return result("auth", false);
	}
	if (
		(msg.includes("model") &&
			(msg.includes("not found") ||
				msg.includes("does not exist") ||
				msg.includes("unknown model") ||
				msg.includes("invalid model") ||
				msg.includes("no such model"))) ||
		/模型不存在/.test(msg) ||
		/找不到模型/.test(msg)
	) {
		return result("model-not-found", false);
	}
	if (
		status === 429 ||
		msg.includes("rate limit") ||
		msg.includes("rate_limit") ||
		msg.includes("too many requests")
	) {
		// 额度/账单类 429 重试没用；普通限流等一下重试一次有机会
		const quota =
			msg.includes("insufficient_quota") ||
			msg.includes("insufficient quota") ||
			msg.includes("billing") ||
			/余额不足/.test(msg) ||
			/额度不足/.test(msg);
		return result("rate-limit", !quota);
	}
	if (
		msg.includes("timed out") ||
		msg.includes("timeout") ||
		/超时/.test(msg)
	) {
		return result("timeout", true);
	}
	if (status !== undefined && status >= 500) {
		return result("server", true);
	}
	if (
		msg.includes("failed to fetch") ||
		msg.includes("fetch failed") ||
		msg.includes("networkerror") ||
		msg.includes("network request failed") ||
		msg.includes("econnrefused") ||
		msg.includes("enotfound") ||
		msg.includes("econnreset") ||
		msg.includes("connection refused") ||
		/网络请求失败/.test(msg)
	) {
		return result("network", true);
	}
	if (
		msg.includes("not json") ||
		msg.includes("expected json") ||
		msg.includes("did not return json") ||
		/不是 json/.test(msg) ||
		msg.includes("no data array") ||
		/缺少 data/.test(msg) ||
		msg.includes("empty answer") ||
		/空回答/.test(msg) ||
		msg.includes("no streaming data") ||
		msg.includes("response.body") ||
		msg.includes("empty model list") ||
		/模型列表为空/.test(msg)
	) {
		return result("bad-response", false);
	}
	// 裸 404：chat 阶段多半是模型/路径，models 阶段多半是地址少了 /v1 之类；
	// 两者重试都没用，指引都指向检查模型名与地址
	if (status === 404) {
		return result(
			input.phase === "models" ? "bad-response" : "model-not-found",
			false
		);
	}
	if (status !== undefined && status >= 400) {
		return result("unknown", false);
	}
	return result("unknown", false);
}

/**
 * 错误详情脱敏：接口偶尔会把请求头/Key 回显进错误信息，
 * 显示/落诊断前必须抹掉。已知 Key 精确替换 + Bearer/sk- 形状兜底。
 */
export function redactSecrets(text: string, apiKey?: string): string {
	let out = text;
	if (apiKey && apiKey.trim() !== "") {
		out = out.split(apiKey).join("[redacted]");
	}
	out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
	out = out.replace(/\bsk-[A-Za-z0-9._-]{6,}/g, "sk-[redacted]");
	return out;
}
