// 多模型配置（Profiles）纯函数（0.3.2）：数据结构、旧版扁平设置迁移、
// 新增/重命名/删除/切换/预设。不依赖 Obsidian API，可直接用 Node 单测。
//
// 数据形状（data.json）：
//   旧版（≤0.3.1）：{ baseUrl, apiKey, model, systemPrompt, temperature, session }
//   新版（0.3.2+）：{ profiles: ModelProfile[], activeProfileId, session }
// 迁移铁律：旧扁平字段原样变成一个配置（API Key 一字不改），session 独立键
// 原样保留；损坏数据逐字段回退默认，绝不让手改坏的 data.json 带崩插件。
import {
	isRecord,
	sanitizePersistedSession,
	type PersistedSession,
} from "./session";
import {
	sanitizeFloatingPanelState,
	type FloatingPanelState,
} from "./float";
import {
	defaultSystemPrompt,
	isDefaultSystemPrompt,
	sanitizeLocaleSetting,
	t,
	type Locale,
	type LocaleSetting,
} from "./i18n";
import { DEFAULT_FLASHCARD_EXPORT_PATH } from "./flashcards";
import {
	sanitizeTemplates,
	seedPresetTemplates,
	type QuestionTemplate,
} from "./templates";

export type { QuestionTemplate } from "./templates";

/** 一套模型配置：地址/模型/Key/系统提示词/温度成套切换 */
export interface ModelProfile {
	id: string;
	/** 显示名，如「DeepSeek」「本地 Ollama」 */
	name: string;
	/** OpenAI 兼容接口地址，如 https://api.deepseek.com 或 http://localhost:11434/v1 */
	baseUrl: string;
	/** API Key，用户自己填；本地 Ollama 可留空。仅内存与旧版回退落盘，
	 *  Obsidian 1.11.4+ 落盘时清掉明文、只留 secretId（见 secrets.ts） */
	apiKey: string;
	/** SecretStorage 引用 id（0.6.6）；无 Key/旧数据可缺失，落盘时补齐 */
	secretId?: string;
	/** 模型名，如 deepseek-chat、qwen3:8b */
	model: string;
	/** 系统提示词，决定回答风格 */
	systemPrompt: string;
	/** 采样温度 0~2 */
	temperature: number;
}

/** 配置的业务字段（不含 id/name），默认值与预设都用这个形状 */
export type ProfileFields = Omit<ModelProfile, "id" | "name">;

export interface GlossNoteSettings {
	profiles: ModelProfile[];
	activeProfileId: string;
	/** 常用模型收藏（设置页下拉用，浮窗不出现）：获取模型列表时自动收录，上限 20 */
	favoriteModels: string[];
	/** 界面语言（0.5.0）：auto 跟随 Obsidian，en/zh 强制；旧数据无此字段回退 auto */
	language: LocaleSetting;
	/**
	 * 提问模板（0.5.1）：设置页管理，面板打 / 调用。
	 * 旧数据无此字段时按当时 UI 语言种子 5 条预设示例并写回；
	 * 字段存在（哪怕空数组）就尊重它，删掉的预设不会复活。
	 */
	templates: QuestionTemplate[];
	/**
	 * Anki 闪卡导出路径（0.6.0）：vault 相对路径，默认根目录
	 * glossnote-flashcards.csv；旧数据无此字段回退默认，下次保存落盘。
	 */
	flashcardExportPath: string;
}

const FLAT_KEYS = ["baseUrl", "apiKey", "model", "systemPrompt", "temperature"] as const;

/** 温度夹到设置页滑杆范围 0~2；非有限数回退 fallback */
function sanitizeTemperature(v: unknown, fallback: number): number {
	if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
	return Math.min(2, Math.max(0, v));
}

function sanitizeString(v: unknown, fallback: string): string {
	return typeof v === "string" ? v : fallback;
}

/**
 * 逐字段清洗一套配置字段：类型不对的字段回退 fallback，其余原样保留
 * （尤其 apiKey：字符串就一字不改，缺失/损坏才回退空串，绝不借用别的 Key）。
 */
export function sanitizeProfileFields(
	raw: Record<string, unknown>,
	fallback: ProfileFields
): ProfileFields {
	const fields: ProfileFields = {
		baseUrl: sanitizeString(raw.baseUrl, fallback.baseUrl),
		apiKey: sanitizeString(raw.apiKey, ""),
		model: sanitizeString(raw.model, fallback.model),
		systemPrompt: sanitizeString(raw.systemPrompt, fallback.systemPrompt),
		temperature: sanitizeTemperature(raw.temperature, fallback.temperature),
	};
	// secretId 只认非空字符串（合法性/去重在 secrets.ts 落盘时处理）；
	// 缺失时不写 undefined，保持旧数据形状不变
	if (typeof raw.secretId === "string" && raw.secretId.trim() !== "") {
		fields.secretId = raw.secretId.trim();
	} else if (fallback.secretId) {
		fields.secretId = fallback.secretId;
	}
	return fields;
}

/** 全新安装的默认设置：一个配置，id 固定 "default" */
export function defaultProfileSettings(
	fallback: ProfileFields,
	name?: string,
	locale: Locale = "en"
): GlossNoteSettings {
	return {
		profiles: [
			{ id: "default", name: name ?? t("profileDefaultName", undefined, locale), ...fallback },
		],
		activeProfileId: "default",
		favoriteModels: [],
		language: "auto",
		templates: seedPresetTemplates(locale),
		flashcardExportPath: DEFAULT_FLASHCARD_EXPORT_PATH,
	};
}

/** 当前生效的配置：activeProfileId 对不上时退回第一个，永不返回 undefined */
export function activeProfile(settings: GlossNoteSettings): ModelProfile {
	return (
		settings.profiles.find((p) => p.id === settings.activeProfileId) ??
		settings.profiles[0]
	);
}

/** 生成不与现有配置冲突的 id（profile-2、profile-3…，确定性方便测试） */
export function nextProfileId(settings: GlossNoteSettings): string {
	const used = new Set(settings.profiles.map((p) => p.id));
	let n = 2;
	while (used.has(`profile-${n}`)) n++;
	return `profile-${n}`;
}

/** 名字去重：「本地 Ollama」已被占用时给「本地 Ollama 2」 */
export function uniqueProfileName(
	settings: GlossNoteSettings,
	base: string
): string {
	const used = new Set(settings.profiles.map((p) => p.name));
	if (!used.has(base)) return base;
	let n = 2;
	while (used.has(`${base} ${n}`)) n++;
	return `${base} ${n}`;
}

/** 切换当前配置；id 不存在或已是当前时原样返回（不产生无谓保存） */
export function switchProfile(
	settings: GlossNoteSettings,
	id: string
): GlossNoteSettings {
	if (id === settings.activeProfileId) return settings;
	if (!settings.profiles.some((p) => p.id === id)) return settings;
	return { ...settings, activeProfileId: id };
}

/** 新增配置并切换过去（设置页「新增」复制当前字段走这里） */
export function addProfile(
	settings: GlossNoteSettings,
	fields: ProfileFields,
	name: string,
	locale: Locale = "en"
): { settings: GlossNoteSettings; profile: ModelProfile } {
	const newId = nextProfileId(settings);
	// 复制配置会带上原 secretId：与现有配置撞了就换新引用，
	// 否则两套配置共用一个 secret，改一套的 Key 会串到另一套
	const fieldsCopy: ProfileFields = { ...fields };
	if (
		fieldsCopy.secretId &&
		settings.profiles.some((p) => p.secretId === fieldsCopy.secretId)
	) {
		delete fieldsCopy.secretId;
	}
	const profile: ModelProfile = {
		id: newId,
		name: uniqueProfileName(
			settings,
			name.trim() || t("profileUnnamed", undefined, locale)
		),
		...fieldsCopy,
	};
	return {
		settings: {
			...settings,
			profiles: [...settings.profiles, profile],
			activeProfileId: profile.id,
		},
		profile,
	};
}

/** 重命名；空名/未知 id 原样返回（输入框清空重打时不丢旧名） */
export function renameProfile(
	settings: GlossNoteSettings,
	id: string,
	name: string
): GlossNoteSettings {
	const trimmed = name.trim();
	if (trimmed === "") return settings;
	if (!settings.profiles.some((p) => p.id === id)) return settings;
	return {
		...settings,
		profiles: settings.profiles.map((p) =>
			p.id === id ? { ...p, name: trimmed } : p
		),
	};
}

/**
 * 删除配置：只剩一个时拒绝（插件必须有一套可用配置）；
 * 删的是当前配置时自动切到剩下的第一个。
 */
export function deleteProfile(
	settings: GlossNoteSettings,
	id: string
): { settings: GlossNoteSettings; deleted: boolean } {
	if (settings.profiles.length <= 1) return { settings, deleted: false };
	if (!settings.profiles.some((p) => p.id === id)) {
		return { settings, deleted: false };
	}
	const profiles = settings.profiles.filter((p) => p.id !== id);
	return {
		settings: {
			...settings,
			profiles,
			activeProfileId:
				settings.activeProfileId === id
					? profiles[0].id
					: settings.activeProfileId,
		},
		deleted: true,
	};
}

function normalizeBaseUrl(url: string): string {
	return url.trim().replace(/\/+$/, "").toLowerCase();
}

export interface ProfilePreset {
	name: string;
	baseUrl: string;
	model: string;
}

/**
 * 快速预设（DeepSeek / 本地 Ollama）：已有同地址的配置就直接切换过去
 * （保留它自己的模型/Key/提示词，不覆盖、不清空）；没有才新建一套
 * （Key 留空，系统提示词/温度继承当前配置）并切换。
 * 旧版 Ollama 预设会清空当前 Key 防云端 Key 发往本地——新版靠「配置隔离」
 * 达成同一目的：云端配置和它的 Key 原样留在自己的配置里，不会被清掉。
 */
export function applyPreset(
	settings: GlossNoteSettings,
	preset: ProfilePreset,
	locale: Locale = "en"
): {
	settings: GlossNoteSettings;
	profile: ModelProfile;
	action: "created" | "switched";
} {
	const target = normalizeBaseUrl(preset.baseUrl);
	const existing = settings.profiles.find(
		(p) => normalizeBaseUrl(p.baseUrl) === target
	);
	if (existing) {
		return {
			settings: switchProfile(settings, existing.id),
			profile: existing,
			action: "switched",
		};
	}
	const current = activeProfile(settings);
	const added = addProfile(
		settings,
		{
			baseUrl: preset.baseUrl,
			apiKey: "",
			model: preset.model,
			// 默认提示词跟随 UI 语言换新版；用户自定义提示词原样继承，绝不覆盖
			systemPrompt: isDefaultSystemPrompt(current.systemPrompt)
				? defaultSystemPrompt(locale)
				: current.systemPrompt,
			temperature: current.temperature,
		},
		preset.name,
		locale
	);
	return { settings: added.settings, profile: added.profile, action: "created" };
}

/** 面板/设置页下拉里的一行字：「DeepSeek · deepseek-chat」 */
export function profileOptionLabel(
	profile: ModelProfile,
	locale: Locale = "en"
): string {
	const name = profile.name.trim() || t("profileUnnamed", undefined, locale);
	return profile.model.trim() ? `${name} · ${profile.model.trim()}` : name;
}

/** 配置列表签名：面板据此判断下拉选项是否需要重建（设置页改过名/增删） */
export function profilesSignature(settings: GlossNoteSettings): string {
	return JSON.stringify([
		settings.activeProfileId,
		...settings.profiles.map((p) => [p.id, p.name, p.model]),
	]);
}

/** 常用模型收藏清洗：只留非空字符串、去重、上限 20，坏数据回退空表。 */
export function sanitizeFavoriteModels(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	for (const m of raw) {
		if (typeof m === "string" && m.trim() !== "" && !out.includes(m.trim())) {
			out.push(m.trim());
		}
		if (out.length >= 20) break;
	}
	return out;
}

/** 把模型收进收藏（已在则原样返回）；超上限挤掉最旧的。 */
export function rememberFavoriteModels(
	settings: GlossNoteSettings,
	models: string[]
): GlossNoteSettings {
	const merged: string[] = [];
	for (const m of [...settings.favoriteModels, ...models]) {
		const t = m.trim();
		if (t !== "" && !merged.includes(t)) merged.push(t);
	}
	const capped = merged.slice(-20);
	if (JSON.stringify(capped) === JSON.stringify(settings.favoriteModels)) {
		return settings;
	}
	return { ...settings, favoriteModels: capped };
}

/**
 * 常用模型选项（设置页用）：当前模型打头，其后收藏、各配置在用的模型、
 * 刚拉取的列表，去重保序。DeepSeek 主机默认带 chat/reasoner 两个常用名，
 * 没拉过列表也能一键切深度思考。
 */
export function commonModelOptions(
	settings: GlossNoteSettings,
	fetched: string[] = []
): string[] {
	const cur = activeProfile(settings);
	const seeds: string[] = [];
	if (cur.baseUrl.toLowerCase().includes("api.deepseek.com")) {
		seeds.push("deepseek-chat", "deepseek-reasoner");
	}
	const out: string[] = [];
	for (const m of [
		cur.model,
		...seeds,
		...settings.favoriteModels,
		...settings.profiles.map((p) => p.model),
		...fetched,
	]) {
		const t = m.trim();
		if (t !== "" && !out.includes(t)) out.push(t);
	}
	return out;
}

/** 旧扁平配置迁移时按地址猜一个显示名，猜不出就叫「默认/Default」（按 locale） */
function guessProfileName(baseUrl: string, locale: Locale = "en"): string {
	const url = normalizeBaseUrl(baseUrl);
	if (url.includes("api.deepseek.com")) return "DeepSeek";
	if (
		url.includes("localhost") ||
		url.includes("127.0.0.1") ||
		url.includes(":11434")
	) {
		return t("presetOllamaName", undefined, locale);
	}
	return t("profileDefaultName", undefined, locale);
}

export interface MigratedSettings {
	settings: GlossNoteSettings;
	/**
	 * 是否需要把迁移/修复结果写回 data.json：
	 * 旧扁平格式、配置被修复（丢坏条目/补 id/修正当前 id）、
	 * 或新旧字段并存（旧扁平 Key 残留必须清掉）时为 true；
	 * 全新安装/整体损坏回退默认时为 false（不主动覆盖原文件）。
	 */
	migrated: boolean;
	/** 数据来源：已是新版配置 / 旧扁平迁移 / 无可用数据回退默认 */
	source: "profiles" | "flat" | "default";
}

/**
 * 把 data.json 里的设置部分迁移/清洗成新版多配置形状（纯函数）：
 * - 已有 profiles 数组：逐条清洗（坏条目丢弃、缺 id 补、重复 id 换新、
 *   空名补「未命名配置」、字段逐个回退），activeProfileId 修正；
 * - profiles 全坏/为空但有旧扁平字段：按旧扁平迁移（恢复路径）；
 * - 只有旧扁平字段（≤0.3.1）：原样变成一个配置，Key 一字不改；
 * - 什么都没有/整体损坏：回退默认配置。
 */
export function migrateProfileSettings(
	raw: unknown,
	fallback: ProfileFields,
	locale: Locale = "en"
): MigratedSettings {
	if (!isRecord(raw)) {
		return {
			settings: defaultProfileSettings(
				fallback,
				guessProfileName(fallback.baseUrl, locale),
				locale
			),
			migrated: false,
			source: "default",
		};
	}
	// language（0.5.0）：旧数据无此字段回退 auto（不强制写回，下次保存落盘）；
	// 有但非法则清洗为 auto 并标记修复写回。其余字段（Key/session/panel/收藏）原样保留。
	const language = sanitizeLocaleSetting(raw.language);
	const languageRepaired = "language" in raw && raw.language !== language;
	// templates（0.5.1）：字段缺失 = 旧版数据，按当前 UI 语言种子预设并标记
	// 写回（种子语言就此定格）；字段存在（含空数组/损坏值）一律尊重清洗结果，
	// 删掉的预设绝不复活，清洗改动过才标记修复写回。
	const templatesAbsent = !("templates" in raw);
	const templates = templatesAbsent
		? seedPresetTemplates(locale)
		: sanitizeTemplates(raw.templates);
	const templatesRepaired =
		templatesAbsent ||
		JSON.stringify(templates) !== JSON.stringify(raw.templates);
	// flashcardExportPath（0.6.0）：缺失回退默认（不强制写回）；类型不对
	// 清洗为默认并标记修复写回。路径合法性在导出时再验（sanitizeFlashcardExportPath）。
	const flashcardExportPath =
		typeof raw.flashcardExportPath === "string"
			? raw.flashcardExportPath
			: DEFAULT_FLASHCARD_EXPORT_PATH;
	const flashcardPathRepaired =
		"flashcardExportPath" in raw &&
		raw.flashcardExportPath !== flashcardExportPath;
	const hasFlat = FLAT_KEYS.some((k) => k in raw);

	if (Array.isArray(raw.profiles)) {
		const profiles: ModelProfile[] = [];
		const usedIds = new Set<string>();
		let repaired = hasFlat; // 新旧并存：旧扁平字段（含 Key）残留要清
		for (const entry of raw.profiles) {
			if (!isRecord(entry)) {
				repaired = true;
				continue;
			}
			let id = typeof entry.id === "string" ? entry.id.trim() : "";
			if (id === "" || usedIds.has(id)) {
				// 缺 id / 重复 id：换新 id 保住这套配置（含它的 Key），不丢弃
				let n = 2;
				while (usedIds.has(`profile-${n}`)) n++;
				id = `profile-${n}`;
				repaired = true;
			}
			usedIds.add(id);
			const rawName = typeof entry.name === "string" ? entry.name.trim() : "";
			if (rawName === "") repaired = true;
			const fields = sanitizeProfileFields(entry, fallback);
			if (
				fields.baseUrl !== entry.baseUrl ||
				fields.apiKey !== entry.apiKey ||
				fields.model !== entry.model ||
				fields.systemPrompt !== entry.systemPrompt ||
				fields.temperature !== entry.temperature ||
				fields.secretId !== entry.secretId
			) {
				repaired = true;
			}
			profiles.push({
				id,
				name: rawName || t("profileUnnamed", undefined, locale),
				...fields,
			});
		}
		if (profiles.length > 0) {
			const activeId =
				typeof raw.activeProfileId === "string" &&
				profiles.some((p) => p.id === raw.activeProfileId)
					? raw.activeProfileId
					: profiles[0].id;
			if (activeId !== raw.activeProfileId) repaired = true;
			return {
				settings: {
					profiles,
					activeProfileId: activeId,
					favoriteModels: sanitizeFavoriteModels(raw.favoriteModels),
					language,
					templates,
					flashcardExportPath,
				},
				migrated:
					repaired || languageRepaired || templatesRepaired || flashcardPathRepaired,
				source: "profiles",
			};
		}
		// profiles 全坏/为空：有旧扁平字段就走下面恢复，没有才回退默认
		if (!hasFlat) {
			return {
				settings: {
					...defaultProfileSettings(
						fallback,
						guessProfileName(fallback.baseUrl, locale),
						locale
					),
					language,
					templates,
					flashcardExportPath,
				},
				migrated: true, // 空/坏 profiles 写回成一套默认配置，形状归一
				source: "default",
			};
		}
	}

	if (hasFlat) {
		const fields = sanitizeProfileFields(raw, fallback);
		return {
			settings: {
				profiles: [
					{
						id: "default",
						name: guessProfileName(fields.baseUrl, locale),
						...fields,
					},
				],
				activeProfileId: "default",
				favoriteModels: sanitizeFavoriteModels(raw.favoriteModels),
				language,
				templates,
				flashcardExportPath,
			},
			migrated: true,
			source: "flat",
		};
	}

	// 空对象等：视为全新安装，不主动写文件（language/templates 若已填仍保留；
	// templates 缺失时内存里先种子预设，首次保存落盘，不为种子单独写文件）
	return {
		settings: {
			...defaultProfileSettings(
				fallback,
				guessProfileName(fallback.baseUrl, locale),
				locale
			),
			language,
			templates,
			flashcardExportPath,
		},
		migrated:
			languageRepaired ||
			flashcardPathRepaired ||
			(!templatesAbsent && templatesRepaired),
		source: "default",
	};
}

/**
 * data.json 全量拆解：设置迁移 + 独立 session / panel 键原样校验保留。
 * session、panel 与设置互不覆盖（保存一边不丢另一边，见 mergePersistedData）。
 */
export function migratePersistedData(
	raw: unknown,
	fallback: ProfileFields,
	locale: Locale = "en"
): MigratedSettings & {
	session: PersistedSession | null;
	panel: FloatingPanelState | null;
} {
	const migrated = migrateProfileSettings(raw, fallback, locale);
	return {
		...migrated,
		session: isRecord(raw) ? sanitizePersistedSession(raw.session) : null,
		panel: isRecord(raw) ? sanitizeFloatingPanelState(raw.panel) : null,
	};
}
