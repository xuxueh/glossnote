// 设置：默认配置、设置页界面（多模型配置管理 + 当前配置的字段编辑）。
// 数据结构与迁移纯函数在 profiles.ts；这里只做 Obsidian 界面。
import {
	App,
	DropdownComponent,
	Notice,
	PluginSettingTab,
	Setting,
	TextComponent,
} from "obsidian";
import type GlossNotePlugin from "./main";
import { fetchModels, testConnection } from "./ai";
import { detectProvider, formatProviderCapability } from "./provider";
import { ConfirmModal } from "./view";
import {
	baseUrlHostChanged,
	buildDiagnostics,
	isInsecureRemoteBaseUrl,
	isLocalOrLanBaseUrl,
} from "./utils";
import {
	DEFAULT_SYSTEM_PROMPT_ZH,
	defaultSystemPrompt,
	isDefaultSystemPrompt,
	t,
	type Locale,
	type LocaleSetting,
} from "./i18n";
import {
	addTemplate,
	deleteTemplate,
	restorePresetTemplates,
	updateTemplate,
} from "./templates";
import {
	activeProfile,
	addProfile,
	applyPreset,
	defaultProfileSettings,
	deleteProfile,
	profileOptionLabel,
	rememberFavoriteModels,
	renameProfile,
	switchProfile,
	type GlossNoteSettings,
	type ProfileFields,
} from "./profiles";

export type { GlossNoteSettings, ModelProfile, QuestionTemplate } from "./profiles";

// 默认系统提示词（中英两版在 i18n.ts）：新配置/恢复默认跟随 UI 语言，
// 两版都要求用提问的语言回答；用户自定义提示词绝不覆盖。
export {
	DEFAULT_SYSTEM_PROMPT_EN,
	DEFAULT_SYSTEM_PROMPT_ZH,
} from "./i18n";
/** 旧名兼容：中文默认提示词 */
export const DEFAULT_SYSTEM_PROMPT = DEFAULT_SYSTEM_PROMPT_ZH;

/** 全新安装 / 迁移回退用的默认字段（DeepSeek，提示词跟随语言） */
export function makeDefaultProfileFields(locale: Locale = "en"): ProfileFields {
	return {
		baseUrl: "https://api.deepseek.com",
		apiKey: "",
		model: "deepseek-chat",
		systemPrompt: defaultSystemPrompt(locale),
		temperature: 0.7,
	};
}

export const DEFAULT_PROFILE_FIELDS: ProfileFields = makeDefaultProfileFields("en");

/** 全新默认设置（每次返回新对象，不共享可变状态） */
export function makeDefaultSettings(locale: Locale = "en"): GlossNoteSettings {
	return defaultProfileSettings(makeDefaultProfileFields(locale), "DeepSeek", locale);
}

export class GlossNoteSettingTab extends PluginSettingTab {
	plugin: GlossNotePlugin;

	constructor(app: App, plugin: GlossNotePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const locale = this.plugin.locale;
		// 本次渲染编辑的是当前配置；切换/新增/删除/预设后整页重渲染，
		// 闭包里的 profile 引用随之换新，不会写到旧配置上。
		// 重命名不重渲染（免得打字被打断），但 renameProfile 返回的是新对象，
		// 必须把闭包引用同步换新，否则后续字段编辑会写进已脱离 settings 的旧对象。
		let profile = activeProfile(this.plugin.settings);
		// 模型手动输入框与下拉的引用（display 内闭包共用，互相同步）
		let modelText: TextComponent | null = null;
		let modelDropdown: DropdownComponent | null = null;
		let modelFetchSetting: Setting | null = null;
		let apiKeyText: TextComponent | null = null;
		// 地址护栏以进入设置页时的地址为基准：打字过程不触发，失焦提交时才判定换主机
		let committedBaseUrl = profile.baseUrl;
		// 打字只记 pending、不写 profile 也不落盘，失焦提交才统一保存：
		// 新地址落盘时必然已按护栏处理过 Key，不存在「新地址 + 旧 Key」
		// 已持久化、清 Key 还没发生的窗口（崩溃/强退/确认弹窗未点时，
		// data.json 里仍是旧地址 + 旧 Key 的一致状态）。
		let pendingBaseUrl = profile.baseUrl;
		// 地址/Key 改了，旧接口拉来的模型列表作废，防止选错服务的模型
		// 端点能力摘要（0.5.2）：按当前配置地址/模型名确定性推导，
		// 地址/模型改动时就地刷新，不发探测请求
		let capabilitySetting: Setting | null = null;
		const refreshCapability = () => {
			capabilitySetting?.setDesc(
				formatProviderCapability(
					detectProvider(pendingBaseUrl, profile.model),
					locale
				)
			);
		};
		const invalidateModelList = () => {
			if (!modelDropdown) return;
			modelDropdown.selectEl.empty();
			modelDropdown.addOption("", t("modelListPlaceholderFetch"));
			modelDropdown.setValue("");
			modelFetchSetting?.setDesc(t("fetchModelsDescInvalidated"));
		};

		new Setting(containerEl).setName(t("settingsTitle")).setHeading();
		containerEl.createEl("p", {
			text: t("settingsIntro"),
			cls: "glossnote-settings-note",
		});

		// 界面语言：auto 跟随 Obsidian，en/zh 强制；切换后设置页立即重渲染
		new Setting(containerEl)
			.setName(t("languageName"))
			.setDesc(t("languageDesc"))
			.addDropdown((dropdown) => {
				dropdown
					.addOption("auto", t("languageAuto"))
					.addOption("en", t("languageEn"))
					.addOption("zh", t("languageZh"))
					.setValue(this.plugin.settings.language)
					.onChange(async (value) => {
						await this.plugin.setLanguage(value as LocaleSetting);
						this.display();
					});
			});

		// ---- 多模型配置管理：切换 / 重命名 / 新增（复制当前）/ 删除 ----
		new Setting(containerEl)
			.setName(t("profilesName"))
			.setDesc(
				t("profilesDesc", {
					count: this.plugin.settings.profiles.length,
					name: profile.name,
				})
			)
			.addDropdown((dropdown) => {
				for (const p of this.plugin.settings.profiles) {
					dropdown.addOption(p.id, profileOptionLabel(p, locale));
				}
				dropdown
					.setValue(this.plugin.settings.activeProfileId)
					.onChange(async (id) => {
						this.plugin.settings = switchProfile(this.plugin.settings, id);
						await this.plugin.saveSettings();
						this.display();
						const cur = activeProfile(this.plugin.settings);
						new Notice(t("noticeSwitchedProfile", { name: cur.name }));
					});
			})
			.addButton((btn) =>
				btn.setButtonText(t("addProfileBtn")).onClick(async () => {
					const { settings, profile: created } = addProfile(
						this.plugin.settings,
						{
							baseUrl: profile.baseUrl,
							apiKey: profile.apiKey,
							secretId: profile.secretId,
							model: profile.model,
							// 默认提示词跟随 UI 语言；自定义提示词原样复制
							systemPrompt: isDefaultSystemPrompt(profile.systemPrompt)
								? defaultSystemPrompt(locale)
								: profile.systemPrompt,
							temperature: profile.temperature,
						},
						t("profileCopyName", { name: profile.name }),
						locale
					);
					this.plugin.settings = settings;
					await this.plugin.saveSettings();
					this.display();
					new Notice(t("noticeProfileAdded", { name: created.name }));
				})
			)
			.addButton((btn) => {
				btn.setButtonText(t("deleteProfileBtn"));
				btn.setWarning(); // setDestructive 需 Obsidian 1.13+，minAppVersion 1.5.7 用旧 API
				btn.setDisabled(this.plugin.settings.profiles.length <= 1);
				btn.onClick(() => {
					new ConfirmModal(
						this.app,
						t("deleteProfileConfirm", { name: profile.name }),
						async () => {
							const { settings, deleted } = deleteProfile(
								this.plugin.settings,
								profile.id
							);
							if (!deleted) {
								new Notice(t("noticeKeepOneProfile"));
								return false;
							}
							this.plugin.settings = settings;
							this.plugin.clearProfileSecret(profile.secretId);
							await this.plugin.saveSettings();
							this.display();
							new Notice(
								t("noticeProfileDeleted", {
									name: profile.name,
									current: activeProfile(settings).name,
								})
							);
							return true;
						},
						{ confirmText: t("delete"), cancelText: t("cancel") }
					).open();
				});
			});

		new Setting(containerEl)
			.setName(t("profileNameLabel"))
			.setDesc(t("profileNameDesc"))
			.addText((text) =>
				text
					.setPlaceholder(t("profileNamePlaceholder"))
					.setValue(profile.name)
					.onChange(async (value) => {
						// renameProfile 拒绝空名：清空瞬间不丢旧名，打出新名才保存；
						// 不整页重渲染，免得打字打一半输入框被换掉。
						const next = renameProfile(
							this.plugin.settings,
							profile.id,
							value
						);
						if (next !== this.plugin.settings) {
							this.plugin.settings = next;
							profile = activeProfile(next);
							await this.plugin.saveSettings();
						}
					})
			);

		// 一键预设：DeepSeek / Ollama。已有同地址配置就切换过去（保留它自己的
		// 模型/Key），没有才新建一套——不再像旧版那样改当前配置/清空 Key。
		const presetButton = (
			setting: Setting,
			label: string,
			preset: { name: string; baseUrl: string; model: string },
			isOllama = false
		) =>
			setting.addButton((btn) =>
				btn.setButtonText(label).onClick(async () => {
					const result = applyPreset(this.plugin.settings, preset, locale);
					this.plugin.settings = result.settings;
					await this.plugin.saveSettings();
					this.display();
					if (result.action === "created") {
						new Notice(
							isOllama
								? t("noticePresetOllamaCreated")
								: t("noticePresetCreated", { name: result.profile.name })
						);
					} else {
						const warnLocalKey =
							result.profile.apiKey !== "" &&
							isLocalOrLanBaseUrl(result.profile.baseUrl)
								? t("presetLocalKeyWarn")
								: "";
						new Notice(
							t("noticePresetSwitched", {
								name: result.profile.name,
								model: result.profile.model || t("modelNotSet"),
								warn: warnLocalKey,
							})
						);
					}
				})
			);
		const presetSetting = new Setting(containerEl)
			.setName(t("presetName"))
			.setDesc(t("presetDesc"));
		presetButton(presetSetting, "DeepSeek", {
			name: "DeepSeek",
			baseUrl: "https://api.deepseek.com",
			model: "deepseek-chat",
		});
		presetButton(presetSetting, "OpenAI", {
			name: "OpenAI",
			baseUrl: "https://api.openai.com/v1",
			// 通用起点模型，用户可改（能力摘要/预设说明里都明示）
			model: "gpt-4o-mini",
		});
		presetButton(
			presetSetting,
			t("presetOllamaName"),
			{
				name: t("presetOllamaName"),
				baseUrl: "http://localhost:11434/v1",
				model: "qwen3:8b",
			},
			true
		);

		capabilitySetting = new Setting(containerEl)
			.setName(t("capabilityName"))
			.setDesc(
				formatProviderCapability(
					detectProvider(pendingBaseUrl, profile.model),
					locale
				)
			);

		new Setting(containerEl)
			.setName(t("baseUrlName"))
			.setDesc(t("baseUrlDesc"))
			.addText((text) => {
				text
					.setPlaceholder("https://api.deepseek.com")
					.setValue(profile.baseUrl)
					.onChange((value) => {
						// 只记 pending：不写 profile、不落盘，失焦才提交
						pendingBaseUrl = value.trim();
						invalidateModelList();
						refreshCapability();
					});
				// 护栏在失焦提交时判定（打字中途的主机名不完整，不误清 Key）
				text.inputEl.addEventListener("blur", () => {
					const next = pendingBaseUrl;
					if (next === committedBaseUrl) return;
					const commit = async (clearKey: boolean) => {
						profile.baseUrl = next;
						if (clearKey && profile.apiKey !== "") {
							profile.apiKey = "";
							apiKeyText?.setValue("");
							new Notice(t("noticeKeyClearedHostChange"));
						}
						committedBaseUrl = next;
						pendingBaseUrl = next;
						await this.plugin.saveSettings();
					};
					if (isInsecureRemoteBaseUrl(next)) {
						new ConfirmModal(
							this.app,
							t("insecureConfirm", { url: next }),
							async () => {
								await commit(baseUrlHostChanged(committedBaseUrl, next));
								return true;
							},
							{
								confirmText: t("insecureConfirmBtn"),
								cancelText: t("insecureCancelBtn"),
								onCancel: () => {
									// pending 从未写进 profile，取消只需回滚输入框
									pendingBaseUrl = committedBaseUrl;
									text.setValue(committedBaseUrl);
									refreshCapability();
								},
							}
						).open();
						return;
					}
					void commit(baseUrlHostChanged(committedBaseUrl, next));
				});
			});

		new Setting(containerEl)
			.setName(t("apiKeyName"))
			.setDesc(t("apiKeyDesc"))
			.addText((text) => {
				apiKeyText = text;
				text.inputEl.type = "password";
				text
					.setPlaceholder("sk-…")
					.setValue(profile.apiKey)
					.onChange(async (value) => {
						profile.apiKey = value.trim();
						invalidateModelList();
						await this.plugin.saveSettings();
					});
			});

		// 手动填写永远可用：接口不支持 /models 或拉取失败时靠它
		new Setting(containerEl)
			.setName(t("modelManualName"))
			.setDesc(t("modelManualDesc"))
			.addText((text) => {
				modelText = text;
				text
					.setPlaceholder("deepseek-chat")
					.setValue(profile.model)
					.onChange(async (value) => {
						profile.model = value.trim();
						refreshCapability();
						// 手填值恰好在已拉取列表里时，下拉同步选中
						if (
							modelDropdown &&
							Array.from(modelDropdown.selectEl.options).some(
								(o) => o.value === profile.model
							)
						) {
							modelDropdown.setValue(profile.model);
						}
						await this.plugin.saveSettings();
					});
			});

		modelFetchSetting = new Setting(containerEl)
			.setName(t("fetchModelsName"))
			.setDesc(t("fetchModelsDesc"))
			.addDropdown((dropdown) => {
				modelDropdown = dropdown;
				dropdown
					.addOption("", t("modelListPlaceholderFetch"))
					.setValue("")
					.onChange(async (value) => {
						if (value === "") return;
						profile.model = value;
						modelText?.setValue(value);
						refreshCapability();
						await this.plugin.saveSettings();
					});
			})
			.addButton((btn) =>
				btn.setButtonText(t("fetchModelsBtn")).onClick(async () => {
					btn.setDisabled(true);
					btn.setButtonText(t("fetchingBtn"));
					try {
						const ids = await fetchModels(profile, locale);
					// 拉到的模型收进常用收藏，在设置「常用模型」里选用
					const remembered = rememberFavoriteModels(this.plugin.settings, ids);
					if (remembered !== this.plugin.settings) {
						this.plugin.settings = remembered;
						profile = activeProfile(remembered);
						await this.plugin.saveSettings();
					}
						if (modelDropdown) {
							modelDropdown.selectEl.empty();
							const current = profile.model;
							// 还没选模型时保留占位，下拉显示与实际值一致，不假装已选第一个
							if (current === "") {
								modelDropdown.addOption("", t("selectModelPlaceholder"));
							}
							// 当前手填模型不在列表里也保留为选项，不静默改掉用户的选择
							if (current !== "" && !ids.includes(current)) {
								modelDropdown.addOption(
									current,
									t("currentModelNotInList", { model: current })
								);
							}
							for (const id of ids) modelDropdown.addOption(id, id);
							modelDropdown.setValue(current);
						}
						modelFetchSetting?.setDesc(
							t("fetchedModelsDesc", { count: ids.length })
						);
						new Notice(t("noticeFetchedModels", { count: ids.length }));
					} catch (e) {
						const msg = e instanceof Error ? e.message : String(e);
						modelFetchSetting?.setDesc(t("fetchFailedDesc", { msg }));
						new Notice(t("noticeFetchFailed", { msg }));
					} finally {
						btn.setDisabled(false);
						btn.setButtonText(t("fetchModelsBtn"));
					}
				})
			);

		// 常用模型收藏：获取模型列表时自动收录，只在设置里选用/清空，浮窗不出现
		new Setting(containerEl)
			.setName(t("favoritesName"))
			.setDesc(
				this.plugin.settings.favoriteModels.length > 0
					? t("favoritesDesc", {
							count: this.plugin.settings.favoriteModels.length,
						})
					: t("favoritesDescEmpty")
			)
			.addDropdown((dropdown) => {
				dropdown.addOption("", t("selectFavoritePlaceholder"));
				for (const m of this.plugin.settings.favoriteModels) {
					dropdown.addOption(m, m);
				}
				dropdown.setValue("").onChange(async (value) => {
					if (value === "") return;
					profile.model = value;
					modelText?.setValue(value);
					refreshCapability();
					await this.plugin.saveSettings();
					new Notice(t("noticeModelSet", { model: value }));
				});
			})
			.addButton((btn) =>
				btn
					.setButtonText(t("clearFavoritesBtn"))
					.setDisabled(this.plugin.settings.favoriteModels.length === 0)
					.onClick(async () => {
						this.plugin.settings = {
							...this.plugin.settings,
							favoriteModels: [],
						};
						profile = activeProfile(this.plugin.settings);
						await this.plugin.saveSettings();
						this.display();
						new Notice(t("noticeFavoritesCleared"));
					})
			);

		new Setting(containerEl)
			.setName(t("temperatureName"))
			.setDesc(t("temperatureDesc"))
			.addSlider((slider) =>
				slider
					.setLimits(0, 2, 0.1)
					.setValue(profile.temperature)
					.onChange(async (value) => {
						profile.temperature = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName(t("systemPromptName"))
			.setDesc(t("systemPromptDesc"))
			.addTextArea((text) => {
				text.inputEl.rows = 10;
				text.inputEl.addClass("glossnote-prompt-input");
				text
					.setValue(profile.systemPrompt)
					.onChange(async (value) => {
						profile.systemPrompt = value;
						await this.plugin.saveSettings();
					});
			})
			.addButton((btn) =>
				btn.setButtonText(t("restoreDefaultBtn")).onClick(async () => {
					profile.systemPrompt = defaultSystemPrompt(locale);
					await this.plugin.saveSettings();
					this.display();
				})
			);

		// 提问模板（0.5.1）：只在设置里管理；面板打 / 主动调用，无常驻按钮。
		// 编辑直接改 settings.templates 并保存（profiles 数组引用不变，
		// 上面闭包里的 profile 不受影响）；增/删/恢复后整页重渲染。
		new Setting(containerEl)
			.setName(t("templatesName"))
			.setDesc(t("templatesDesc"))
			.addButton((btn) =>
				btn.setButtonText(t("addTemplateBtn")).onClick(async () => {
					const { templates, template } = addTemplate(
						this.plugin.settings.templates,
						locale
					);
					this.plugin.settings = { ...this.plugin.settings, templates };
					await this.plugin.saveSettings();
					this.display();
					// 焦点落到新模板的名字框并全选，改名打字一步到位
					const nameInputs = containerEl.querySelectorAll<HTMLInputElement>(
						".glossnote-template-name"
					);
					const last = nameInputs[nameInputs.length - 1];
					last?.focus();
					last?.select();
					new Notice(t("noticeTemplateAdded", { name: template.name }));
				})
			)
			.addButton((btn) =>
				btn.setButtonText(t("restoreTemplatesBtn")).onClick(() => {
					new ConfirmModal(
						this.app,
						t("restoreTemplatesConfirm"),
						async () => {
							this.plugin.settings = {
								...this.plugin.settings,
								templates: restorePresetTemplates(
									this.plugin.settings.templates,
									locale
								),
							};
							await this.plugin.saveSettings();
							this.display();
							new Notice(t("noticeTemplatesRestored"));
							return true;
						},
						{ confirmText: t("restoreTemplatesBtn"), cancelText: t("cancel") }
					).open();
				})
			);
		if (this.plugin.settings.templates.length === 0) {
			containerEl.createEl("p", {
				text: t("templatesEmpty"),
				cls: "glossnote-settings-note",
			});
		}
		for (const template of this.plugin.settings.templates) {
			const itemEl = containerEl.createDiv({ cls: "glossnote-template-item" });
			const headEl = itemEl.createDiv({ cls: "glossnote-template-head" });
			const nameInput = headEl.createEl("input", {
				cls: "glossnote-template-name",
				attr: {
					type: "text",
					placeholder: t("templateNamePlaceholder"),
					"aria-label": t("templateNameAria"),
				},
			});
			nameInput.value = template.name;
			nameInput.addEventListener("input", () => {
				this.plugin.settings = {
					...this.plugin.settings,
					templates: updateTemplate(this.plugin.settings.templates, template.id, {
						name: nameInput.value,
					}),
				};
				void this.plugin.saveSettings();
			});
			const deleteBtn = headEl.createEl("button", {
				cls: "glossnote-template-delete",
				text: t("delete"),
				attr: {
					type: "button",
					"aria-label": t("deleteTemplateAria", {
						name: template.name || t("templateUnnamed"),
					}),
				},
			});
			deleteBtn.addEventListener("click", () => {
				const removedName =
					this.plugin.settings.templates.find((x) => x.id === template.id)
						?.name || t("templateUnnamed");
				new ConfirmModal(
					this.app,
					t("deleteTemplateConfirm", { name: removedName }),
					async () => {
						this.plugin.settings = {
							...this.plugin.settings,
							templates: deleteTemplate(
								this.plugin.settings.templates,
								template.id
							),
						};
						await this.plugin.saveSettings();
						this.display();
						new Notice(t("noticeTemplateDeleted", { name: removedName }));
						return true;
					},
					{ confirmText: t("delete"), cancelText: t("cancel") }
				).open();
			});
			const promptInput = itemEl.createEl("textarea", {
				cls: "glossnote-template-prompt",
				attr: {
					rows: "3",
					placeholder: t("templatePromptPlaceholder"),
					"aria-label": t("templatePromptAria"),
				},
			});
			promptInput.value = template.prompt;
			promptInput.addEventListener("input", () => {
				this.plugin.settings = {
					...this.plugin.settings,
					templates: updateTemplate(this.plugin.settings.templates, template.id, {
						prompt: promptInput.value,
					}),
				};
				void this.plugin.saveSettings();
			});
		}

		// Anki 闪卡导出（0.6.0）：路径可配，两个按钮与命令面板同一条导出路径
		new Setting(containerEl)
			.setName(t("flashcardsName"))
			.setDesc(t("flashcardsDesc"))
			.addButton((btn) =>
				btn.setButtonText(t("flashcardExportVaultBtn")).onClick(async () => {
					btn.setDisabled(true);
					btn.setButtonText(t("flashcardExportingBtn"));
					try {
						await this.plugin.exportFlashcards("vault");
					} finally {
						btn.setDisabled(false);
						btn.setButtonText(t("flashcardExportVaultBtn"));
					}
				})
			)
			.addButton((btn) =>
				btn.setButtonText(t("flashcardExportCurrentBtn")).onClick(async () => {
					btn.setDisabled(true);
					btn.setButtonText(t("flashcardExportingBtn"));
					try {
						await this.plugin.exportFlashcards("current");
					} finally {
						btn.setDisabled(false);
						btn.setButtonText(t("flashcardExportCurrentBtn"));
					}
				})
			);
		new Setting(containerEl)
			.setName(t("flashcardPathName"))
			.setDesc(t("flashcardPathDesc"))
			.addText((text) =>
				text
					.setPlaceholder("glossnote-flashcards.csv")
					.setValue(this.plugin.settings.flashcardExportPath)
					.onChange(async (value) => {
						// 原样保存，导出时统一清洗校验（空=默认、补 .csv、拒非法路径）
						this.plugin.settings = {
							...this.plugin.settings,
							flashcardExportPath: value,
						};
						profile = activeProfile(this.plugin.settings);
						await this.plugin.saveSettings();
					})
			);

		// 隐私清除：会话与 Key 分开清，互不牵连
		new Setting(containerEl)
			.setName(t("clearSessionName"))
			.setDesc(t("clearSessionDesc"))
			.addButton((btn) =>
				btn.setButtonText(t("clearSessionBtn")).onClick(() => {
					new ConfirmModal(
						this.app,
						t("clearSessionConfirm"),
						async () => {
							await this.plugin.saveSession(null);
							new Notice(t("noticeSessionCleared"));
							return true;
						},
						{ confirmText: t("clearSessionConfirmBtn"), cancelText: t("cancel") }
					).open();
				})
			);
		new Setting(containerEl)
			.setName(t("clearKeyName"))
			.setDesc(t("clearKeyDesc"))
			.addButton((btn) =>
				btn.setButtonText(t("clearCurrentKeyBtn")).onClick(() => {
					new ConfirmModal(
						this.app,
						t("clearCurrentKeyConfirm", { name: profile.name }),
						async () => {
							profile.apiKey = "";
							apiKeyText?.setValue("");
							await this.plugin.saveSettings();
							new Notice(t("noticeCurrentKeyCleared"));
							return true;
						},
						{ confirmText: t("clearKeyConfirmBtn"), cancelText: t("cancel") }
					).open();
				})
			)
			.addButton((btn) => {
				btn.setButtonText(t("clearAllKeysBtn"));
				btn.setWarning();
				btn.onClick(() => {
					new ConfirmModal(
						this.app,
						t("clearAllKeysConfirm"),
						async () => {
							for (const p of this.plugin.settings.profiles) p.apiKey = "";
							apiKeyText?.setValue("");
							await this.plugin.saveSettings();
							new Notice(t("noticeAllKeysCleared"));
							return true;
						},
						{ confirmText: t("clearAllKeysConfirmBtn"), cancelText: t("cancel") }
					).open();
				});
			});

		new Setting(containerEl)
			.setName(t("diagnosticsName"))
			.setDesc(t("diagnosticsDesc"))
			.addButton((btn) =>
				btn.setButtonText(t("copy")).onClick(async () => {
					const cur = activeProfile(this.plugin.settings);
					const text = buildDiagnostics({
						version: this.plugin.manifest.version,
						baseUrl: cur.baseUrl,
						model: cur.model,
						profileName: cur.name,
						turns: this.plugin.persistedSession?.turns.length ?? 0,
						includeFullNote:
							this.plugin.persistedSession?.includeFullNote ?? false,
						lastError: this.plugin.lastError,
						locale,
					});
					try {
						await navigator.clipboard.writeText(text);
						new Notice(t("noticeDiagnosticsCopied"));
					} catch {
						new Notice(t("noticeDiagnosticsCopyFailed", { text }));
					}
				})
			);

		new Setting(containerEl)
			.setName(t("testConnectionName"))
			.setDesc(t("testConnectionDesc"))
			.addButton((btn) =>
				btn.setButtonText(t("testBtn")).onClick(async () => {
					btn.setDisabled(true);
					btn.setButtonText(t("testingBtn"));
					try {
						const msg = await testConnection(profile, locale);
						new Notice(msg);
					} catch (e) {
						new Notice(
							t("noticeConnectionFailed", {
								msg: e instanceof Error ? e.message : String(e),
							})
						);
					} finally {
						btn.setDisabled(false);
						btn.setButtonText(t("testBtn"));
					}
				})
			);
	}
}
