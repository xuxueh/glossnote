// 提问模板（0.5.1）纯函数：清洗/预设种子/过滤/占位符展开/触发检测。
// 不依赖 Obsidian API，可直接用 Node 单测；预设文案在 i18n.ts，
// 种子时按当时 UI 语言落盘，之后是用户自己的数据（可改可删，不随语言变）。
//
// 占位符（模板 prompt 里写，插入输入框时展开）：
//   {{selection}} 当前选区文本（无选区时展开为空串）
//   {{paragraph}} 选区所在段落（无选区时为空串）
//   {{question}}  输入框里 /查询 之外已经打好的文字（去首尾空白）
// 展开只是把文字填进输入框，用户可再编辑、手动发送，绝不自动发送。
import { t, type Locale } from "./i18n";

/** 一条提问模板：设置页管理，面板里输入 / 主动调用（无常驻按钮） */
export interface QuestionTemplate {
	id: string;
	/** 显示名，/ 后面打字按它过滤 */
	name: string;
	/** 插入输入框的提示词，可含 {{selection}} 等占位符 */
	prompt: string;
}

/** 模板条数上限：防手改坏的 data.json 撑爆设置页/选择器 */
export const MAX_TEMPLATES = 50;
const MAX_NAME_CHARS = 80;
const MAX_PROMPT_CHARS = 8000;

/** 预设模板 id（固定，恢复预设靠它认领；用户改名/改词不影响认领） */
export const PRESET_TEMPLATE_IDS = [
	"preset-explain",
	"preset-example",
	"preset-counterexample",
	"preset-self-test",
	"preset-flashcard",
] as const;

/**
 * 5 条预设示例（解释/举例/反例/自测/复习卡），文案跟随种子时 UI 语言。
 * 只是示例：删掉就真删掉（迁移只在 templates 字段缺失时种子一次，
 * 字段存在哪怕是空数组也尊重），设置页可一键恢复。
 */
export function seedPresetTemplates(locale: Locale = "en"): QuestionTemplate[] {
	return [
		{
			id: "preset-explain",
			name: t("tplExplainName", undefined, locale),
			prompt: t("tplExplainPrompt", undefined, locale),
		},
		{
			id: "preset-example",
			name: t("tplExampleName", undefined, locale),
			prompt: t("tplExamplePrompt", undefined, locale),
		},
		{
			id: "preset-counterexample",
			name: t("tplCounterexampleName", undefined, locale),
			prompt: t("tplCounterexamplePrompt", undefined, locale),
		},
		{
			id: "preset-self-test",
			name: t("tplSelfTestName", undefined, locale),
			prompt: t("tplSelfTestPrompt", undefined, locale),
		},
		{
			id: "preset-flashcard",
			name: t("tplFlashcardName", undefined, locale),
			prompt: t("tplFlashcardPrompt", undefined, locale),
		},
	];
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 生成不与现有模板冲突的 id（template-2、template-3…，确定性方便测试） */
export function nextTemplateId(templates: QuestionTemplate[]): string {
	const used = new Set(templates.map((x) => x.id));
	let n = 2;
	while (used.has(`template-${n}`)) n++;
	return `template-${n}`;
}

/**
 * 清洗 data.json 里的 templates：非数组回退空表（字段存在但损坏也尊重
 * 「不要预设」，不复活已删示例）；坏条目丢弃；缺 id/重复 id 换新 id 保住
 * 内容；名字去首尾空白并截断，prompt 原样保留（只截超长）。
 * 名字与 prompt 都空的条目没有调用价值，丢弃。
 */
export function sanitizeTemplates(raw: unknown): QuestionTemplate[] {
	if (!Array.isArray(raw)) return [];
	const out: QuestionTemplate[] = [];
	const usedIds = new Set<string>();
	for (const entry of raw) {
		if (out.length >= MAX_TEMPLATES) break;
		if (!isRecord(entry)) continue;
		const name =
			typeof entry.name === "string"
				? entry.name.trim().slice(0, MAX_NAME_CHARS)
				: "";
		const prompt =
			typeof entry.prompt === "string"
				? entry.prompt.slice(0, MAX_PROMPT_CHARS)
				: "";
		if (name === "" && prompt.trim() === "") continue;
		let id = typeof entry.id === "string" ? entry.id.trim() : "";
		if (id === "" || usedIds.has(id)) {
			id = nextTemplateId(out);
		}
		usedIds.add(id);
		out.push({ id, name, prompt });
	}
	return out;
}

/** 新增一条空模板（名字按语言给默认名并去重，prompt 留空等用户填） */
export function addTemplate(
	templates: QuestionTemplate[],
	locale: Locale = "en"
): { templates: QuestionTemplate[]; template: QuestionTemplate } {
	const base = t("templateNewName", undefined, locale);
	const used = new Set(templates.map((x) => x.name));
	let name = base;
	let n = 2;
	while (used.has(name)) {
		name = `${base} ${n}`;
		n++;
	}
	const template: QuestionTemplate = {
		id: nextTemplateId(templates),
		name,
		prompt: "",
	};
	return { templates: [...templates, template], template };
}

/** 改一条模板的名字/prompt；未知 id 原样返回。名字存去空白版，与清洗一致 */
export function updateTemplate(
	templates: QuestionTemplate[],
	id: string,
	patch: Partial<Pick<QuestionTemplate, "name" | "prompt">>
): QuestionTemplate[] {
	if (!templates.some((x) => x.id === id)) return templates;
	return templates.map((x) =>
		x.id === id
			? {
					...x,
					...(patch.name !== undefined
						? { name: patch.name.trim().slice(0, MAX_NAME_CHARS) }
						: {}),
					...(patch.prompt !== undefined
						? { prompt: patch.prompt.slice(0, MAX_PROMPT_CHARS) }
						: {}),
				}
			: x
	);
}

/** 删除一条模板；未知 id 原样返回。删预设也走这里，删了不会自己回来 */
export function deleteTemplate(
	templates: QuestionTemplate[],
	id: string
): QuestionTemplate[] {
	if (!templates.some((x) => x.id === id)) return templates;
	return templates.filter((x) => x.id !== id);
}

/**
 * 恢复预设（设置页按钮，调用前先确认）：预设 id 的条目重置为当前语言的
 * 预设文案（位置不变），缺失的预设补到末尾，用户自建模板原样保留。
 */
export function restorePresetTemplates(
	templates: QuestionTemplate[],
	locale: Locale = "en"
): QuestionTemplate[] {
	const presets = seedPresetTemplates(locale);
	const byId = new Map(presets.map((p) => [p.id, p]));
	const restored = templates.map((x) => byId.get(x.id) ?? x);
	const present = new Set(restored.map((x) => x.id));
	for (const p of presets) {
		if (!present.has(p.id)) restored.push(p);
	}
	return restored;
}

/**
 * 按 / 后面的文字过滤：大小写不敏感子串匹配，名字命中排在 prompt 命中前，
 * 名字前缀命中最前；同级保持原顺序。空查询返回全部（原顺序）。
 */
export function filterTemplates(
	templates: QuestionTemplate[],
	query: string
): QuestionTemplate[] {
	const q = query.trim().toLowerCase();
	if (q === "") return [...templates];
	const rank = (x: QuestionTemplate): number => {
		const name = x.name.toLowerCase();
		if (name.startsWith(q)) return 0;
		if (name.includes(q)) return 1;
		if (x.prompt.toLowerCase().includes(q)) return 2;
		return -1;
	};
	return templates
		.map((x, i) => ({ x, i, r: rank(x) }))
		.filter((e) => e.r >= 0)
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map((e) => e.x);
}

/** / 触发位置：start 是 / 的下标，query 是 / 与光标之间的文字 */
export interface TemplateTrigger {
	start: number;
	query: string;
}

/**
 * 检测光标处是否在打 /查询：/ 必须在输入开头或空白之后（a/b、https://
 * 里的斜杠不触发），/ 与光标之间不能有空白或另一个 /（打空格即关闭）。
 */
export function detectTemplateTrigger(
	value: string,
	caret: number = value.length
): TemplateTrigger | null {
	const end = Math.max(0, Math.min(caret, value.length));
	for (let i = end - 1; i >= 0; i--) {
		const c = value[i];
		if (c === "/") {
			if (i === 0 || /\s/.test(value[i - 1])) {
				return { start: i, query: value.slice(i + 1, end) };
			}
			return null;
		}
		if (/\s/.test(c)) return null;
	}
	return null;
}

export interface TemplateVars {
	selection?: string;
	paragraph?: string;
	question?: string;
}

/**
 * 展开占位符 {{selection}} / {{paragraph}} / {{question}}
 * （花括号内可有空格）；没给的变量展开为空串，未知占位符原样保留。
 */
export function expandTemplate(prompt: string, vars: TemplateVars): string {
	return prompt.replace(
		/\{\{\s*(selection|paragraph|question)\s*\}\}/g,
		(_m, key: string) => vars[key as keyof TemplateVars] ?? ""
	);
}

/**
 * 把模板插入输入框：用展开后的 prompt 替换 /查询 那一段，
 * 其余文字原样保留；返回新值与插入后光标位置（落在插入文本末尾）。
 * {{question}} 取 /查询 之外已打好的文字。
 */
export function applyTemplate(
	value: string,
	trigger: TemplateTrigger,
	template: QuestionTemplate,
	vars: Omit<TemplateVars, "question"> = {}
): { value: string; caret: number } {
	const before = value.slice(0, trigger.start);
	const after = value.slice(trigger.start + 1 + trigger.query.length);
	const question = `${before} ${after}`.trim();
	const inserted = expandTemplate(template.prompt, { ...vars, question });
	return {
		value: before + inserted + after,
		caret: before.length + inserted.length,
	};
}

/** 选择器上下移动：首尾循环；count 为 0 时返回 -1（无选中） */
export function movePickerIndex(
	current: number,
	delta: number,
	count: number
): number {
	if (count <= 0) return -1;
	return (((current + delta) % count) + count) % count;
}
