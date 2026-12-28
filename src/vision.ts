// 图片提问纯函数（0.6.4）：附件校验、视觉能力门、OpenAI 兼容
// image_url 内容组装。全部确定性推导（文件类型/大小、主机/模型名），
// 不发探测请求；不依赖 Obsidian API，可直接用 Node 做单元测试。
// 图片本体只活在面板内存里：本模块不碰持久化，data URL 绝不进
// session/data.json 或钉回的 Callout（只留文件名标注）。
import { detectProvider, type ProviderKind } from "./provider";
import type { StringKey } from "./i18n";

/** 单张图片上限（字节）：5MB，base64 后约 6.7MB，再大请求易被端点拒 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** 一轮最多附几张 */
export const MAX_IMAGES_PER_TURN = 4;
/** 一轮图片总大小上限（字节）：防 4×5MB 把请求撑到端点拒绝 */
export const MAX_IMAGE_TOTAL_BYTES = 10 * 1024 * 1024;
/** token 估算里一张图按多少算（各家计费差异大，只作量级估算并标注） */
export const IMAGE_TOKEN_ESTIMATE = 1024;

/** 支持的图片 MIME（png/jpg/webp/gif）；svg/bmp/tiff 等不收 */
export const SUPPORTED_IMAGE_MIMES = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
] as const;
export type SupportedImageMime = (typeof SUPPORTED_IMAGE_MIMES)[number];

const EXT_TO_MIME: Record<string, SupportedImageMime> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
};

/** 待校验文件形状（浏览器 File 的子集，粘贴/拖放/文件选择共用） */
export interface ImageFileLike {
	name: string;
	type: string;
	size: number;
}

export type ImageRejectReason = "type" | "size" | "empty" | "count" | "total";

export type ImageValidation =
	| { ok: true; mime: SupportedImageMime }
	| { ok: false; reason: ImageRejectReason };

/**
 * 校验一张待附图片：MIME 在白名单才收；MIME 为空（部分拖放来源）
 * 时按扩展名判。MIME 明确是别的类型（如 svg）时哪怕扩展名像 png
 * 也拒——以真实类型为准，不被改名骗过。大小 0 或超 5MB 拒。
 */
export function validateImageFile(file: ImageFileLike): ImageValidation {
	if (!Number.isFinite(file.size) || file.size <= 0) {
		return { ok: false, reason: "empty" };
	}
	if (file.size > MAX_IMAGE_BYTES) return { ok: false, reason: "size" };
	const type = (file.type ?? "").trim().toLowerCase();
	if (type !== "") {
		return (SUPPORTED_IMAGE_MIMES as readonly string[]).includes(type)
			? { ok: true, mime: type as SupportedImageMime }
			: { ok: false, reason: "type" };
	}
	const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
	const mime = EXT_TO_MIME[ext];
	return mime ? { ok: true, mime } : { ok: false, reason: "type" };
}

/**
 * 在已有附件基础上再加一张是否超限：张数 ≤4、总大小 ≤10MB。
 * existingSizes 是已附图片的字节数列表。
 */
export function validateImageSelection(
	existingSizes: number[],
	candidate: ImageFileLike
): ImageValidation {
	const single = validateImageFile(candidate);
	if (!single.ok) return single;
	if (existingSizes.length >= MAX_IMAGES_PER_TURN) {
		return { ok: false, reason: "count" };
	}
	const total = existingSizes.reduce((a, b) => a + b, 0) + candidate.size;
	if (total > MAX_IMAGE_TOTAL_BYTES) return { ok: false, reason: "total" };
	return single;
}

/** 拼 data URL（OpenAI 兼容 image_url.url 直接收这个形状） */
export function imageDataUrl(mime: SupportedImageMime, base64: string): string {
	return `data:${mime};base64,${base64}`;
}

/** data URL 是不是本插件支持的图片形状（FileReader 结果复核用） */
export function isSupportedImageDataUrl(url: string): boolean {
	return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url);
}

/**
 * 文件名清洗（面板/钉回标注用）：去路径、换行与 Markdown 特殊字符，
 * 截到 80 字。粘贴图常无名，调用方给默认名后再过这里。
 */
export function sanitizeImageName(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? "";
	const clean = base.replace(/[\r\n`*_[\]<>]/g, "").trim();
	return clean === "" ? "image" : clean.slice(0, 80);
}

/** 字节数人话显示（KB/MB 一位小数） */
export function formatImageSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------- 视觉能力门 ----------

/**
 * supported：已知视觉模型，直接发；
 * blocked：已知不支持（DeepSeek chat/reasoner 等），不发并说明；
 * unknown：无法确定（自定义端点 / Ollama 非已知视觉模型等），
 * 发送前弹确认，用户点头才发（确认只记面板内存，不落盘）。
 */
export type VisionStatus = "supported" | "blocked" | "unknown";

export interface VisionAssessment {
	status: VisionStatus;
	kind: ProviderKind;
	/** 说明文案 i18n 键（面板提示 / 确认弹窗 / 拦截通知共用） */
	messageKey: StringKey;
}

/** 模型名像不像已知视觉模型（跨服务商通用启发式，宁可漏报走确认） */
export function modelLooksVision(model: string): boolean {
	const m = model.toLowerCase();
	return (
		// OpenAI 系
		m.includes("gpt-4o") ||
		m.includes("gpt-4.1") ||
		m.startsWith("gpt-5") ||
		m.includes("gpt-4-turbo") ||
		m.includes("gpt-4-vision") ||
		m.includes("chatgpt-4o") ||
		/^o[134](-|$)/.test(m) ||
		// 通用视觉标记
		m.includes("vision") ||
		/(^|[-_/])vl($|[-_:.0-9])/.test(m) ||
		m.includes("-vl-") ||
		m.includes("llava") ||
		m.includes("bakllava") ||
		m.includes("moondream") ||
		m.includes("pixtral") ||
		m.includes("minicpm-v") ||
		m.includes("smolvlm") ||
		m.includes("internvl") ||
		m.includes("glm-4v") ||
		m.includes("glm-4.1v") ||
		m.includes("kimi-vl") ||
		m.includes("deepseek-vl") ||
		(m.includes("qwen") && m.includes("vl")) ||
		// Ollama 常见多模态（名字里不带 vision/vl 的）
		m.includes("llama3.2-vision") ||
		/(^|[-_/])llama4($|[-_:.])/.test(m) ||
		m.includes("gemma3") ||
		m.includes("mistral-small3.1") ||
		m.includes("granite3.2-vision") ||
		// 其他云端多模态（经自定义/OpenAI 兼容端点接入时认名）
		m.includes("claude-3") ||
		m.includes("claude-4") ||
		m.includes("claude-sonnet-4") ||
		m.includes("claude-opus-4") ||
		m.includes("claude-haiku-4") ||
		m.includes("gemini-") ||
		(m.includes("doubao") && m.includes("vision"))
	);
}

/** 模型名像不像已知纯文本模型（只对官方端点作拦截依据，自定义不拦） */
function modelLooksTextOnly(model: string): boolean {
	const m = model.toLowerCase();
	return (
		m.includes("deepseek-chat") ||
		m.includes("deepseek-reasoner") ||
		m.includes("gpt-3.5") ||
		/^gpt-4($|-\d{4})/.test(m) ||
		m.includes("text-embedding") ||
		m.includes("whisper") ||
		m.includes("tts-") ||
		m.includes("dall-e")
	);
}

/**
 * 按端点类型 + 模型名评估能不能发图（纯函数，无网络）。
 * - DeepSeek 官方：chat/reasoner 是纯文本，拦截并说明换视觉模型；
 *   名字带视觉标记的未知模型走确认（不假装知道官方新模型）。
 * - OpenAI 官方：已知视觉模型放行，已知纯文本拦截，其余确认。
 * - Ollama：已知视觉模型（llava 等）放行，其余确认并提示例子
 *   （本地模型五花八门，名字认不出不等于不支持）。
 * - 自定义端点：模型像视觉也只走确认（端点是否透传 image_url 未知）；
 *   完全未知同样确认，文案更谨慎。
 * 模型名为空直接拦截（先填模型，免得确认完才报没模型）。
 */
export function assessVisionCapability(
	baseUrl: string,
	model: string
): VisionAssessment {
	const kind = detectProvider(baseUrl, model).kind;
	const name = (model ?? "").trim();
	if (name === "") {
		return { status: "blocked", kind, messageKey: "visionBlockedNoModel" };
	}
	const vision = modelLooksVision(name);
	switch (kind) {
		case "deepseek":
			return vision
				? { status: "unknown", kind, messageKey: "visionUnknownDeepseek" }
				: { status: "blocked", kind, messageKey: "visionBlockedDeepseek" };
		case "openai":
			if (vision)
				return { status: "supported", kind, messageKey: "visionSupported" };
			return modelLooksTextOnly(name)
				? { status: "blocked", kind, messageKey: "visionBlockedTextOnly" }
				: { status: "unknown", kind, messageKey: "visionUnknownOpenai" };
		case "ollama":
			return vision
				? { status: "supported", kind, messageKey: "visionSupported" }
				: { status: "unknown", kind, messageKey: "visionUnknownOllama" };
		default:
			return vision
				? { status: "unknown", kind, messageKey: "visionUnknownCustomVisionModel" }
				: { status: "unknown", kind, messageKey: "visionUnknownCustom" };
	}
}
