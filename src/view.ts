// 提问面板（0.4.0 浮动小窗）：可拖动/缩放/最小化的小界面，点编辑器空白处、
// 切换笔记都不会消失，只有用户主动关闭（标题栏 × /「关闭」按钮）或划新选区
// 确认替换时才结束当前对话；Esc/最小化只收起成标题栏，对话保留。
// 本类只管对话逻辑与内容渲染，浮窗外壳（定位/拖动/缩放）由 main.ts 负责。
// 显示选区、输入问题（必须打字才能发）、多轮追问、流式回答、
// 「带整篇」开关、「钉到段落旁」按钮。
import { App, Component, MarkdownRenderer, Modal, Notice } from "obsidian";
import type GlossNotePlugin from "./main";
import { streamChatWithRetry, type ChatMessage } from "./ai";
import { activeProfile } from "./profiles";
import { effectiveSystemPrompt, t } from "./i18n";
import {
	applyTemplate,
	detectTemplateTrigger,
	filterTemplates,
	movePickerIndex,
	type QuestionTemplate,
	type TemplateTrigger,
} from "./templates";
import {
	addFragment,
	assessVisionCapability,
	baseUrlHost,
	formatImageSize,
	imageDataUrl,
	isSupportedImageDataUrl,
	sanitizeImageName,
	validateImageSelection,
	IMAGE_TOKEN_ESTIMATE,
	MAX_IMAGES_PER_TURN,
	assembleChatMessages,
	capPersistedSession,
	cloneFragment,
	fragmentFromContext,
	fragmentSourceLabel,
	MAX_CONTEXT_FRAGMENTS,
	MAX_FRAGMENT_TOTAL_CHARS,
	removeFragment,
	totalFragmentChars,
	ollamaContextWarning,
	pdfCitation,
	buildFirstUserMessage,
	estimateHistoryTokens,
	formatCount,
	FULL_NOTE_CAP,
	hasUnsavedTurns,
	HISTORY_TOKEN_THRESHOLD,
	isLocalOrLanBaseUrl,
	sameSelectionContext,
	trimMessagesForSend,
	truncate,
	type PersistedSession,
	type PinPosition,
	type ApplyMode,
	type ApplyPlan,
	type ContextFragment,
	type PinResult,
	type SelectionContext,
	type Turn,
} from "./utils";

export type { SelectionContext };

/** 面板内存里的附图（0.6.4）：只活在内存，绝不落盘/进会话/钉进笔记 */
interface AttachedImage {
	name: string;
	mime: string;
	size: number;
	dataUrl: string;
}

/** 旧版（≤0.3.3）侧边栏 view 类型：仅用于升级时清掉残留 leaf */
export const ASK_VIEW_TYPE = "glossnote-ask-view";

/** 浮窗外壳回调：面板内容请求关闭/最小化时通知 main.ts 操作外壳 */
export interface AskPanelHost {
	/** 确认丢弃后关闭浮窗（销毁面板实例） */
	onClose(): void;
}

export class AskPanel {
	private app: App;
	private plugin: GlossNotePlugin;
	private host: AskPanelHost;
	/** 浮窗内容容器（main.ts 创建并定位，本类往里渲染） */
	private contentEl!: HTMLElement;
	/** 当前对话绑定的选区上下文；null = 还没划词提问（空状态） */
	private ctx: SelectionContext | null = null;
	/** 补充上下文片段（0.6.3）：首轮发送前可增删，发送后锁定随历史不可变 */
	private fragments: ContextFragment[] = [];
	/** 本轮待发送的附图（0.6.4，内存 only）：发送成功后清空，失败保留 */
	private attachments: AttachedImage[] = [];
	private attachmentsEl!: HTMLElement;
	private attachBtn!: HTMLButtonElement;
	private fileInputEl!: HTMLInputElement;
	/** 未知视觉能力已确认的端点+模型（面板内存）：同配置不再重复弹确认 */
	private visionConfirmedKey: string | null = null;
	private turns: Turn[] = [];
	/** 已钉回笔记的轮次数：钉回后继续追问，再钉只写新增轮次，不重复写旧的 */
	private pinnedTurns = 0;
	/** 首轮实际发出的 user 消息原文缓存：后续轮次原样重发，历史不可变 */
	private firstUserContent: string | null = null;
	/** 本轮组装的首轮消息，发送成功后才提交为 firstUserContent */
	private pendingFirstContent: string | null = null;
	private capNoticeShown = false;
	private previewBodyEl!: HTMLElement;
	/** 「带整篇」紧凑勾选框（0.4.2 精简底部，只留必要控件） */
	private fullNoteToggle: HTMLInputElement | null = null;
	private fullNoteLabel: HTMLLabelElement | null = null;
	private pinSelect: HTMLSelectElement | null = null;
	/** 一行小字统计：历史/整篇 token 估算合并显示 */
	private statsEl!: HTMLElement;
	private abortController: AbortController | null = null;
	private sending = false;
	/** 面板已被关闭（标题栏 × / 插件卸载）：异步回调据此不再碰 DOM */
	private disposed = false;
	private includeFullNote = false;
	private pinPosition: PinPosition = "paragraph";
	/** 落点提示刷新序号：旧请求晚返回时不许覆盖新选择的提示 */
	private pinHintSeq = 0;
	/** 会话代次：清空/换选区/关闭时递增，在途 send/pin 的迟到回调据此失效，不污染新会话 */
	private sessionSeq = 0;
	/** pin 进行中（含确认弹窗）：与 confirmDiscard 互斥，不叠弹窗 */
	private pinning = false;
	// MarkdownRenderer 需要一个 Component 来管理渲染出的子元素生命周期
	private renderComponent = new Component();

	private previewEl!: HTMLElement;
	/** 上下文片段 chips 行（0.6.3，紧凑排列在选区预览下方） */
	private fragmentsEl!: HTMLElement;
	private emptyEl!: HTMLElement;
	/** 恢复/续问状态条：说明对话来源与如何丢弃 */
	private restoredEl!: HTMLElement;
	/** 草稿防抖保存 timer */
	private persistTimer: number | null = null;
	/** 已显式清空/关闭丢弃会话：destroy 不许再把内存状态写回（防复活） */
	private sessionDiscarded = false;
	/** 生成中的问题：崩溃/关面板恢复时放回草稿，不丢问题 */
	private inFlightQuestion: string | null = null;
	private persistErrorNotified = false;
	private setupEl!: HTMLElement;
	private historyEl!: HTMLElement;
	private trimNoticeEl!: HTMLElement;
	/** 当前笔记字符数（null = 未读到/文件不存在），整篇成本显示用 */
	private fullNoteChars: number | null = null;
	/** 整篇成本刷新序号：旧读取晚返回不覆盖新选区 */
	private fullNoteCostSeq = 0;
	private inputEl!: HTMLTextAreaElement;
	/** 提问模板选择器（0.5.1）：输入 / 主动唤出，面板无常驻模板按钮 */
	private pickerEl!: HTMLElement;
	private pickerItems: QuestionTemplate[] = [];
	private pickerIndex = 0;
	private pickerTrigger: TemplateTrigger | null = null;
	/** Esc 关掉的选择器触发位置：同一处 / 不再自动弹，删掉 / 重打才恢复 */
	private pickerDismissedStart: number | null = null;
	private sendBtn!: HTMLButtonElement;
	private pinBtn!: HTMLButtonElement;
	/** 撤销写入按钮（0.6.1）：有可撤销的答案写入才显示 */
	private undoBtn!: HTMLButtonElement;
	/** 答案写回进行中（含 diff 预览弹窗）：防叠弹窗/并发写 */
	private applying = false;
	/** 屏幕阅读器状态播报（aria-live）：生成开始/完成/停止/出错 */
	private statusEl!: HTMLElement;
	private focusTimer: number | null = null;

	constructor(app: App, plugin: GlossNotePlugin, host: AskPanelHost) {
		this.app = app;
		this.plugin = plugin;
		this.host = host;
	}

	/** 挂进浮窗容器并渲染（恢复持久化会话）；同一实例只挂一次 */
	mount(contentEl: HTMLElement): void {
		this.contentEl = contentEl;
		this.disposed = false;
		this.sessionSeq++;
		this.sending = false;
		this.abortController = null;
		this.pinning = false;
		this.applying = false;
		this.confirmOpen = false;
		// 恢复持久化会话（重启/重开面板）：只在空面板时载入，
		// leaf 实例复用且内存里已有对话时以内存为准，不覆盖。
		let restored: PersistedSession | null = null;
		if (!this.ctx && !this.sessionDiscarded && this.plugin.persistedSession) {
			restored = this.plugin.persistedSession;
			this.ctx = restored.ctx;
			this.fragments = (restored.fragments ?? []).map(cloneFragment);
			this.turns = restored.turns.map((t) => ({ ...t }));
			this.pinnedTurns = restored.pinnedTurns;
			this.includeFullNote = restored.includeFullNote;
			this.firstUserContent = restored.firstUserContent;
		}
		this.renderComponent.load();
		contentEl.empty();
		contentEl.addClass("glossnote-view");

		// 选区预览 + 章节路径（无选区时隐藏，显示空状态说明）
		this.previewEl = contentEl.createDiv({ cls: "glossnote-selection" });
		this.fragmentsEl = contentEl.createDiv({
			cls: "glossnote-fragments glossnote-hidden",
		});

		this.emptyEl = contentEl.createDiv({
			cls: "glossnote-empty",
			text: t("emptyHint"),
		});
		this.restoredEl = contentEl.createDiv({
			cls: "glossnote-restored glossnote-hidden",
		});

		// 首用引导：没填 Key（且不是本地地址）时显示，带「去设置」按钮
		this.setupEl = contentEl.createDiv({ cls: "glossnote-empty glossnote-setup" });
		this.setupEl.createDiv({
			text: t("setupHint"),
		});
		const setupBtn = this.setupEl.createEl("button", {
			cls: "mod-cta",
			text: t("goSettings"),
			attr: { type: "button" },
		});
		setupBtn.addEventListener("click", () => {
			const setting = (this.app as unknown as {
				setting?: { open(): void; openTabById(id: string): void };
			}).setting;
			setting?.open();
			setting?.openTabById("glossnote");
		});

		// 对话记录区：占满剩余高度，内部滚动，输入区固定在底部
		this.historyEl = contentEl.createDiv({ cls: "glossnote-history" });

		this.statusEl = contentEl.createDiv({
			cls: "glossnote-visually-hidden",
			attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" },
		});
		const controlsEl = contentEl.createDiv({ cls: "glossnote-controls" });

		// 附图行（0.6.4）：缩略图 + 隐私提示 + 能力提示，无图时隐藏
		this.attachmentsEl = controlsEl.createDiv({
			cls: "glossnote-attachments glossnote-hidden",
		});
		// 隐藏文件选择器（附图按钮触发）；粘贴/拖放走同一 attachFiles
		const fileInput = controlsEl.createEl("input", {
			cls: "glossnote-hidden",
			attr: {
				type: "file",
				accept: "image/png,image/jpeg,image/webp,image/gif",
				multiple: "multiple",
				"aria-hidden": "true",
				tabindex: "-1",
			},
		});
		fileInput.addEventListener("change", () => {
			const files = fileInput.files ? Array.from(fileInput.files) : [];
			fileInput.value = "";
			void this.attachFiles(files);
		});
		this.fileInputEl = fileInput;

		// 输入框：必须打字才能发送（空输入不发）。打 / 唤出提问模板选择器
		// （主动调用，面板不放模板按钮）；选中只填进输入框，手动发送。
		const inputWrap = controlsEl.createDiv({ cls: "glossnote-input-wrap" });
		this.inputEl = inputWrap.createEl("textarea", {
			cls: "glossnote-input",
			attr: {
				placeholder: t("inputPlaceholder"),
				rows: "2",
				"aria-label": t("inputAria"),
				"aria-autocomplete": "list",
				"aria-expanded": "false",
				"aria-controls": "glossnote-template-picker",
			},
		});
		this.pickerEl = inputWrap.createDiv({
			cls: "glossnote-template-picker glossnote-hidden",
			attr: {
				id: "glossnote-template-picker",
				role: "listbox",
				"aria-label": t("pickerAria"),
			},
		});
		if (restored) this.inputEl.value = restored.draft;
		this.inputEl.addEventListener("input", () => {
			this.schedulePersist();
			this.refreshSendPreview();
			this.updateTemplatePicker();
		});
		this.inputEl.addEventListener("keydown", (e) => {
			// 选择器打开时键盘先归它：上下选、Enter 插入（不发送）、
			// Esc 只关选择器（stopPropagation，不触发浮窗最小化）。
			// 输入法组字中不拦截，Enter 先确认组字。
			if (this.pickerTrigger && !e.isComposing) {
				if (e.key === "ArrowDown" || e.key === "ArrowUp") {
					e.preventDefault();
					this.pickerIndex = movePickerIndex(
						this.pickerIndex,
						e.key === "ArrowDown" ? 1 : -1,
						this.pickerItems.length
					);
					this.renderTemplatePicker();
					return;
				}
				if (e.key === "Enter" && !e.shiftKey) {
					e.preventDefault();
					const chosen = this.pickerItems[this.pickerIndex];
					if (chosen) this.selectTemplate(chosen);
					return;
				}
				if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					this.closeTemplatePicker(true);
					return;
				}
			}
			if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				void this.send();
			}
		});
		// 光标挪动（左右/Home/End/点击）后按新位置重判 / 触发
		this.inputEl.addEventListener("keyup", (e) => {
			if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
				this.updateTemplatePicker();
			}
		});
		this.inputEl.addEventListener("click", () => this.updateTemplatePicker());
		this.inputEl.addEventListener("blur", () => this.closeTemplatePicker());
		// 粘贴图片（0.6.4）：剪贴板里有图片文件就附上，不把图片当文本粘
		this.inputEl.addEventListener("paste", (e) => {
			const dt = e.clipboardData;
			if (!dt) return;
			let files = Array.from(dt.files).filter(
				(f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(f.name)
			);
			if (files.length === 0) {
				files = Array.from(dt.items)
					.filter((i) => i.kind === "file" && i.type.startsWith("image/"))
					.map((i) => i.getAsFile())
					.filter((f): f is File => f !== null);
			}
			if (files.length === 0) return; // 纯文本粘贴照常
			e.preventDefault();
			void this.attachFiles(files, true);
		});
		// 拖放图片到小窗（0.6.4）：只接文件拖放，笔记/文本拖放不拦截
		contentEl.addEventListener("dragover", (e) => {
			if (!e.dataTransfer?.types.includes("Files")) return;
			e.preventDefault();
			contentEl.addClass("glossnote-drop-active");
		});
		contentEl.addEventListener("dragleave", () => {
			contentEl.removeClass("glossnote-drop-active");
		});
		contentEl.addEventListener("drop", (e) => {
			contentEl.removeClass("glossnote-drop-active");
			if (!e.dataTransfer?.types.includes("Files")) return;
			e.preventDefault();
			void this.attachFiles(Array.from(e.dataTransfer.files));
		});

		// 一行小工具（0.4.2）：带整篇勾选 + 钉回位置 + 发送预览 + token 小字。
		// 模型/诊断/成本长文已撤出浮窗（模型与诊断在设置里），问答区为主。
		const metaRow = controlsEl.createDiv({ cls: "glossnote-meta-row" });
		const fullLabel = metaRow.createEl("label", { cls: "glossnote-meta-check" });
		this.fullNoteLabel = fullLabel;
		fullLabel.title = t("fullNoteTitle");
		this.fullNoteToggle = fullLabel.createEl("input", {
			attr: { type: "checkbox", "aria-label": t("fullNoteAria") },
		});
		this.fullNoteToggle.checked = this.includeFullNote;
		this.fullNoteToggle.disabled = this.turns.length > 0;
		fullLabel.createSpan({ text: t("fullNoteLabel") });
		this.fullNoteToggle.addEventListener("change", () => {
			this.includeFullNote = this.fullNoteToggle?.checked ?? false;
			this.refreshCostIndicators();
			void this.refreshFullNoteCost();
			this.schedulePersist();
		});
		const pinSelect = metaRow.createEl("select", {
			cls: "glossnote-meta-select",
			attr: { "aria-label": t("pinPositionAria") },
		});
		pinSelect.title = t("pinPositionTitle");
		for (const [value, label] of [
			["paragraph", t("pinPosParagraph")],
			["line", t("pinPosLine")],
			["section", t("pinPosSection")],
			["end", t("pinPosEnd")],
		] as const) {
			pinSelect.createEl("option", { text: label, attr: { value } });
		}
		this.pinSelect = pinSelect;
		pinSelect.value = this.pinPosition;
		pinSelect.addEventListener("change", () => {
			this.pinPosition = pinSelect.value as PinPosition;
			void this.refreshPinHint();
		});
		const previewDetails = metaRow.createEl("details", {
			cls: "glossnote-send-preview",
		});
		previewDetails.createEl("summary", { text: t("previewLabel") });
		this.statsEl = metaRow.createSpan({ cls: "glossnote-meta-stats" });
		this.previewBodyEl = controlsEl.createDiv({
			cls: "glossnote-send-preview-body glossnote-hidden",
		});
		previewDetails.addEventListener("toggle", () => {
			this.previewBodyEl.toggleClass("glossnote-hidden", !previewDetails.open);
		});
		this.trimNoticeEl = controlsEl.createDiv({
			cls: "glossnote-cost glossnote-cost-warn glossnote-hidden",
		});

		// 按钮行：清空（左，小） / 钉到笔记 / 发送（生成中变停止）。关闭走标题栏 ×。
		const btnRow = controlsEl.createDiv({ cls: "glossnote-btn-row" });
		const clearBtn = btnRow.createEl("button", {
			cls: "glossnote-btn-quiet",
			text: t("clearBtn"),
			attr: { type: "button", "aria-label": t("clearAria") },
		});
		clearBtn.title = t("clearTitle");
		clearBtn.addEventListener("click", () => void this.clearSession());
		this.undoBtn = btnRow.createEl("button", {
			cls: "glossnote-btn-quiet glossnote-hidden",
			text: t("undoApplyBtn"),
			attr: { type: "button", "aria-label": t("undoApplyBtn") },
		});
		this.undoBtn.addEventListener("click", () => {
			void this.plugin.undoLastApply().then(() => this.refreshUndoButton());
		});
		this.attachBtn = btnRow.createEl("button", {
			cls: "glossnote-btn-quiet",
			text: t("attachImageBtn"),
			attr: { type: "button", "aria-label": t("attachImageBtn") },
		});
		this.attachBtn.title = t("attachImageTitle");
		this.attachBtn.addEventListener("click", () => {
			if (!this.ctx) {
				new Notice(t("noticeSelectFirstAsk"));
				return;
			}
			this.fileInputEl.click();
		});
		btnRow.createDiv({ cls: "glossnote-btn-spacer" });
		this.pinBtn = btnRow.createEl("button", { text: t("pinBtn"), attr: { type: "button" } });
		this.pinBtn.disabled = true;
		this.pinBtn.addEventListener("click", () => void this.pin());
		this.sendBtn = btnRow.createEl("button", {
			cls: "mod-cta",
			text: t("sendBtn"),
			attr: { type: "button", "aria-label": t("sendAria") },
		});
		this.sendBtn.addEventListener("click", () => {
			if (this.sending) this.abortController?.abort();
			else void this.send();
		});

		this.renderContext();
		// leaf 实例复用重开 / 恢复会话：把已有对话重新渲染出来，界面与内存状态一致
		this.renderHistory();
		if (restored) {
			const when =
				restored.savedAt > 0
					? t("restoredSavedAt", {
							when: new Date(restored.savedAt).toLocaleString(),
						})
					: "";
			const fileMissing = this.ctx
				? !this.app.vault.getFileByPath(this.ctx.filePath)
				: false;
			this.showRestoredBanner(
				t("restoredBanner", { count: this.turns.length, when }) +
					(fileMissing
						? this.ctx?.pdfSource
							? t("restoredPdfCompanionMissing")
							: t("restoredFileMissing")
						: "")
			);
			new Notice(t("noticeRestored", { count: this.turns.length }));
		}
		this.refreshButtons();
		this.refreshUndoButton();
		void this.refreshPinHint();
	}

	/** 撤销按钮显隐：插件撤销栈非空才显示，tooltip 带目标笔记 */
	refreshUndoButton(): void {
		if (!this.undoBtn) return;
		const file = this.plugin.undoApplyFilePath();
		this.undoBtn.toggleClass("glossnote-hidden", file === null);
		if (file !== null) this.undoBtn.title = t("undoApplyTitle", { file });
	}

	/** 撤销成功后把写入前的锚点还给面板（聊的还是同一笔记时） */
	restoreCtxAfterUndo(ctx: SelectionContext, ctxAfter: SelectionContext): void {
		// 只在面板锚点仍是写入后那处时才还回去；已换新选区就不覆盖新锚点
		if (
			!this.ctx ||
			this.disposed ||
			this.ctx.filePath !== ctxAfter.filePath ||
			this.ctx.selectedText !== ctxAfter.selectedText ||
			this.ctx.paragraph !== ctxAfter.paragraph
		)
			return;
		this.ctx = { ...ctx, headingPath: [...ctx.headingPath] };
		this.renderContext();
		this.persistNow();
		void this.refreshPinHint();
	}

	/** 把 turns 全量渲染进记录区（恢复/续问/重开共用） */
	private renderHistory(): void {
		this.historyEl.empty();
		for (const turn of this.turns) {
			const turnEl = this.historyEl.createDiv({ cls: "glossnote-turn" });
			turnEl.createDiv({
				cls: "glossnote-question",
				text: `${t("questionPrefix")}${turn.question}`,
			});
			if (turn.imageNames && turn.imageNames.length > 0) {
				turnEl.createDiv({
					cls: "glossnote-question-image",
					text: t("imageAttachedNote", {
						names: turn.imageNames.join(t("listJoiner")),
					}),
				});
			}
			const ansEl = turnEl.createDiv({ cls: "glossnote-answer" });
			if (this.ctx) {
				void MarkdownRenderer.render(this.app, turn.answer, ansEl, this.ctx.filePath, this.renderComponent);
			} else ansEl.setText(turn.answer);
			// 每轮回答各自可写回正文（多轮时选任意一轮，最新轮就是最后一组按钮）
			this.renderAnswerActions(turnEl, turn.answer);
		}
		this.refreshCostIndicators();
	}

	private showRestoredBanner(text: string): void {
		if (!this.restoredEl) return;
		this.restoredEl.setText(text);
		this.restoredEl.removeClass("glossnote-hidden");
	}

	private hideRestoredBanner(): void {
		if (!this.restoredEl) return;
		this.restoredEl.setText("");
		this.restoredEl.addClass("glossnote-hidden");
	}

	/** 销毁面板（关闭浮窗/插件卸载）：落盘、断流、清 DOM，之后实例不再复用 */
	destroy(): void {
		// 关闭/卸载：先把最新状态落盘（显式清空/关闭已丢弃的不写回，防复活）
		this.cancelScheduledPersist();
		if (!this.sessionDiscarded && this.ctx) this.persistNow();
		this.disposed = true;
		this.sessionSeq++;
		this.pinHintSeq++;
		this.sending = false;
		this.pinning = false;
		this.applying = false;
		this.confirmOpen = false;
		// 面板被主动关闭（标题栏 × / 关闭按钮 / 插件卸载）时中断流式请求，不后台计费
		this.abortController?.abort();
		this.abortController = null;
		this.pendingFirstContent = null;
		this.attachments = []; // 图片只存内存，关面板即弃
		this.closeTemplatePicker();
		if (this.focusTimer !== null) {
			this.contentEl.win.clearTimeout(this.focusTimer);
			this.focusTimer = null;
		}
		// 关面板不留残留确认弹窗（写入中的 busy 弹窗除外，写完自关）
		ConfirmModal.closeResidual();
		DiffPreviewModal.closeResidual();
		this.renderComponent.unload();
		this.contentEl.empty();
	}

	/**
	 * 划了新选区提问：把新上下文载入面板，开始新对话。
	 * 同一处选区重复触发只聚焦输入框，不清对话；
	 * 有未钉回问答（或正在生成、输入框有草稿）先确认，取消则保留原对话。
	 * 返回是否已载入。
	 */
	async setContext(ctx: SelectionContext): Promise<boolean> {
		if (this.pinning) {
			new Notice(t("noticePinningWaitSelection"));
			return false;
		}
		if (sameSelectionContext(this.ctx, ctx)) {
			// 同一选区（含只打了草稿未发送）：更新行号/落点提示，对话草稿原样保留
			this.ctx = ctx;
			this.sessionDiscarded = false;
			this.persistNow();
			void this.refreshPinHint();
			void this.refreshFullNoteCost();
			this.focusInput();
			return true;
		}
		if (!(await this.confirmDiscard(t("actionSwitchSelection")))) return false;
		this.resetSession();
		this.sessionDiscarded = false;
		this.ctx = ctx;
		this.renderContext();
		this.persistNow();
		void this.refreshPinHint();
		this.focusInput();
		return true;
	}

	/** 还能不能加片段（浮动「+上下文」按钮显隐用）：有主选区且首轮未发送 */
	canAddFragments(): boolean {
		return (
			!this.disposed && !!this.ctx && this.turns.length === 0 && !this.sending
		);
	}

	/**
	 * 把一处新选区加入上下文片段列表（0.6.3，命令/浮动按钮共用）：
	 * 面板还没有主选区时这处选区直接成为主选区；首轮已发送则拒绝
	 * （历史不可变，绝不静默加了却不发送）；重复/超上限明示原因。
	 */
	async addFragmentSelection(ctx: SelectionContext): Promise<void> {
		if (this.disposed) return;
		if (this.pinning) {
			new Notice(t("noticePinningWaitSelection"));
			return;
		}
		if (!this.ctx) {
			if (await this.setContext(ctx)) new Notice(t("noticeFragmentAsMain"));
			return;
		}
		if (this.turns.length > 0 || this.sending) {
			new Notice(t("noticeFragmentLocked"));
			return;
		}
		const result = addFragment(
			this.fragments,
			fragmentFromContext(ctx),
			fragmentFromContext(this.ctx)
		);
		if (result.status !== "added") {
			new Notice(
				result.status === "duplicate"
					? t("noticeFragmentDuplicate")
					: result.status === "full-count"
						? t("noticeFragmentFullCount", { max: MAX_CONTEXT_FRAGMENTS })
						: result.status === "full-chars"
							? t("noticeFragmentFullChars", {
									cap: formatCount(MAX_FRAGMENT_TOTAL_CHARS),
								})
							: t("noticeFragmentEmpty")
			);
			return;
		}
		this.fragments = result.list;
		this.renderFragments();
		this.refreshCostIndicators();
		this.persistNow();
		new Notice(
			t("noticeFragmentAdded", {
				count: this.fragments.length,
				max: MAX_CONTEXT_FRAGMENTS,
			})
		);
		this.focusInput();
	}

	/** 移除一个片段（首轮发送后锁定，按钮禁用，这里再守一道） */
	private removeFragmentAt(index: number): void {
		if (this.turns.length > 0 || this.sending) {
			new Notice(t("noticeFragmentLocked"));
			return;
		}
		this.fragments = removeFragment(this.fragments, index);
		this.renderFragments();
		this.refreshCostIndicators();
		this.persistNow();
	}

	/** 清空全部片段 */
	private clearFragments(): void {
		if (this.turns.length > 0 || this.sending) {
			new Notice(t("noticeFragmentLocked"));
			return;
		}
		this.fragments = [];
		this.renderFragments();
		this.refreshCostIndicators();
		this.persistNow();
	}

	/**
	 * 渲染片段 chips：紧凑一行（可换行），每条「序号. 来源标签 ×」，
	 * 悬停看全文；空列表时显示一句加入方法提示（首轮发送后不再提示）。
	 * 首轮发送后 chips 保留展示（发过什么一目了然），移除/清空禁用。
	 */
	private renderFragments(): void {
		if (!this.fragmentsEl) return;
		this.fragmentsEl.empty();
		if (!this.ctx) {
			this.fragmentsEl.addClass("glossnote-hidden");
			return;
		}
		this.fragmentsEl.removeClass("glossnote-hidden");
		const locked = this.turns.length > 0 || this.sending;
		if (this.fragments.length === 0) {
			if (locked) {
				this.fragmentsEl.addClass("glossnote-hidden");
				return;
			}
			this.fragmentsEl.createSpan({
				cls: "glossnote-fragments-hint",
				text: t("fragmentsEmptyHint"),
			});
			return;
		}
		this.fragmentsEl.createSpan({
			cls: "glossnote-fragments-label",
			text: t("fragmentsLabel", {
				count: this.fragments.length,
				max: MAX_CONTEXT_FRAGMENTS,
			}),
		});
		this.fragments.forEach((frag, i) => {
			const source = fragmentSourceLabel(frag);
			const chip = this.fragmentsEl.createSpan({ cls: "glossnote-fragment-chip" });
			chip.title = `${source}\n${truncate(frag.text, 300)}`;
			chip.createSpan({
				cls: "glossnote-fragment-chip-text",
				text: `${i + 1}. ${source}`,
			});
			const removeBtn = chip.createEl("button", {
				cls: "glossnote-fragment-remove",
				text: "×",
				attr: {
					type: "button",
					"aria-label": t("fragmentRemoveAria", { n: i + 1, source }),
				},
			});
			removeBtn.disabled = locked;
			removeBtn.addEventListener("click", () => this.removeFragmentAt(i));
		});
		const clearBtn = this.fragmentsEl.createEl("button", {
			cls: "glossnote-fragments-clear",
			text: t("fragmentsClear"),
			attr: { type: "button" },
		});
		clearBtn.disabled = locked;
		clearBtn.addEventListener("click", () => this.clearFragments());
	}

	/**
	 * 继续追问已钉回的批注：载入解析出的问答，pinnedTurns = 已钉回轮数，
	 * 再钉只写新增轮次。首轮上下文按选区/段落/标题重建（原首轮消息未存进批注）。
	 */
	async loadContinuedSession(ctx: SelectionContext, turns: Turn[]): Promise<boolean> {
		if (this.pinning) {
			new Notice(t("noticePinningWaitContinue"));
			return false;
		}
		// 已经在聊这段批注（且历史对得上）：只聚焦，不清掉后续追问
		if (
			sameSelectionContext(this.ctx, ctx) &&
			this.turns.length >= turns.length &&
			turns.every((t, i) => this.turns[i]?.question === t.question)
		) {
			this.focusInput();
			return true;
		}
		if (!(await this.confirmDiscard(t("actionContinue")))) return false;
		this.resetSession();
		this.sessionDiscarded = false;
		this.ctx = ctx;
		this.turns = turns.map((t) => ({ ...t }));
		this.pinnedTurns = turns.length;
		this.includeFullNote = false;
		if (this.fullNoteToggle) this.fullNoteToggle.checked = false;
		this.firstUserContent =
			turns.length > 0
				? buildFirstUserMessage({
						selectedText: ctx.selectedText,
						paragraph: ctx.paragraph,
						headingPath: ctx.headingPath,
						question: turns[0].question,
						pdfSource: ctx.pdfSource,
						locale: this.plugin.locale,
					})
				: null;
		this.renderContext();
		this.renderHistory();
		this.showRestoredBanner(t("continuedBanner", { count: turns.length }));
		this.refreshButtons();
		this.persistNow();
		void this.refreshPinHint();
		this.focusInput();
		new Notice(t("noticeContinued", { count: turns.length }));
		return true;
	}

	/** 笔记重命名同步：ctx 与片段来源路径跟随新路径，钉回/提示/标签不失效 */
	onFileRenamed(oldPath: string, newPath: string): void {
		if (!this.ctx) return;
		const companionRenamed = this.ctx.filePath === oldPath;
		const pdfRenamed = this.ctx.pdfSource?.pdfPath === oldPath;
		const fragmentsRenamed = this.fragments.some(
			(f) => f.filePath === oldPath || f.pdfSource?.pdfPath === oldPath
		);
		if (!companionRenamed && !pdfRenamed && !fragmentsRenamed) return;
		this.ctx = {
			...this.ctx,
			// PDF 改名只跟随来源；伴随笔记没改名就仍钉原伴随笔记
			filePath: companionRenamed ? newPath : this.ctx.filePath,
			...(pdfRenamed && this.ctx.pdfSource
				? { pdfSource: { ...this.ctx.pdfSource, pdfPath: newPath } }
				: {}),
		};
		if (fragmentsRenamed) {
			this.fragments = this.fragments.map((f) => ({
				...f,
				filePath: f.filePath === oldPath ? newPath : f.filePath,
				...(f.pdfSource?.pdfPath === oldPath
					? { pdfSource: { ...f.pdfSource, pdfPath: newPath } }
					: {}),
			}));
		}
		this.renderContext();
		this.persistNow();
		void this.refreshPinHint();
		void this.refreshFullNoteCost();
	}

	/** 无选区打开面板时聚焦输入框（已有对话则可直接追问） */
	focusInput(): void {
		this.refreshSetupNotice();
		this.updateVisionHint();
		this.refreshSendPreview();
		if (this.focusTimer !== null) this.contentEl.win.clearTimeout(this.focusTimer);
		this.focusTimer = this.contentEl.win.setTimeout(() => {
			this.focusTimer = null;
			if (!this.disposed) this.inputEl?.focus();
		}, 50);
	}

	private announce(text: string): void {
		if (this.statusEl) this.statusEl.setText(text);
	}

	/** 渲染选区预览 / 空状态，并按当前状态刷新按钮可用性 */
	private renderContext(): void {
		this.previewEl.empty();
		if (this.ctx) {
			// PDF 选区没有整篇可带：强制关掉（含恢复的旧会话开关）
			if (this.ctx.pdfSource && this.includeFullNote) {
				this.includeFullNote = false;
				if (this.fullNoteToggle) this.fullNoteToggle.checked = false;
			}
			const head = this.ctx.headingPath.join(" > ");
			this.previewEl.setText(
				(head ? `${head} · ` : "") + truncate(this.ctx.selectedText, 120)
			);
			this.previewEl.title = this.ctx.pdfSource
				? `${pdfCitation(this.ctx.pdfSource.pdfPath, this.ctx.pdfSource.page)}\n${this.ctx.selectedText}`
				: this.ctx.selectedText;
			this.previewEl.removeClass("glossnote-hidden");
			this.emptyEl.addClass("glossnote-hidden");
		} else {
			this.previewEl.addClass("glossnote-hidden");
			this.emptyEl.removeClass("glossnote-hidden");
		}
		this.renderFragments();
		this.refreshSetupNotice();
		this.refreshButtons();
		this.refreshCostIndicators();
		void this.refreshFullNoteCost();
	}

	/** 发送前预览刷新：各部分字符/token 估算与总预算，Ollama 超限一并警告 */
	private refreshSendPreview(): void {
		if (!this.previewBodyEl) return;
		if (!this.ctx) {
			this.previewBodyEl.setText(t("previewEmpty"));
			return;
		}
		const cur = activeProfile(this.plugin.settings);
		const question = this.inputEl?.value.trim() ?? "";
		const fullChars =
			this.includeFullNote && this.fullNoteChars !== null
				? Math.min(this.fullNoteChars, FULL_NOTE_CAP)
				: 0;
		const histTokens = estimateHistoryTokens(this.turns, this.firstUserContent);
		const fragChars = totalFragmentChars(this.fragments);
		const firstTokens =
			this.turns.length === 0
				? Math.ceil(
						(this.ctx.selectedText.length +
							this.ctx.paragraph.length +
							fragChars +
							fullChars +
							question.length) /
							2
					)
				: Math.ceil(question.length / 2);
		const imageTokens = this.attachments.length * IMAGE_TOKEN_ESTIMATE;
		const totalTokens = histTokens + firstTokens + imageTokens;
		const lines = [
			t("previewSendTo", {
				name: cur.name,
				model: cur.model || t("modelNotSetParen"),
			}),
			t("previewContext", {
				sel: formatCount(this.ctx.selectedText.length),
				para: formatCount(this.ctx.paragraph.length),
				head: this.ctx.headingPath.join(" > ") || t("headingNone"),
			}),
			...(this.ctx.pdfSource
				? [
						t("previewPdf", {
							citation: pdfCitation(
								this.ctx.pdfSource.pdfPath,
								this.ctx.pdfSource.page
							),
							note: this.ctx.filePath,
						}),
					]
				: []),
			this.fragments.length > 0
				? t("previewFragments", {
						count: this.fragments.length,
						chars: formatCount(fragChars),
						labels: this.fragments
							.map(fragmentSourceLabel)
							.join(t("listJoiner")),
					})
				: t("previewFragmentsNone"),
			this.includeFullNote
				? t("previewFullOn", { chars: formatCount(fullChars) })
				: t("previewFullOff"),
			t("previewHistory", {
				count: this.turns.length,
				tokens: formatCount(histTokens),
			}),
			this.attachments.length > 0
				? t("previewImages", {
						count: this.attachments.length,
						size: formatImageSize(
							this.attachments.reduce((a, i) => a + i.size, 0)
						),
						names: this.attachments.map((i) => i.name).join(t("listJoiner")),
						host: baseUrlHost(cur.baseUrl) || cur.baseUrl,
					})
				: t("previewImagesNone"),
			t("previewQuestion", { chars: formatCount(question.length) }),
			t("previewTotal", { tokens: formatCount(totalTokens) }),
		];
		const warn = ollamaContextWarning(cur.baseUrl, totalTokens, this.plugin.locale);
		if (warn) lines.push(warn);
		this.previewBodyEl.setText(lines.join("\n"));
	}

	/** 首用引导显隐：云端地址没填 Key 才显示；设置改完回面板即刷新 */
	private refreshSetupNotice(): void {
		if (!this.setupEl) return;
		const cur = activeProfile(this.plugin.settings);
		const needsKey = !cur.apiKey && !isLocalOrLanBaseUrl(cur.baseUrl);
		this.setupEl.toggleClass("glossnote-hidden", !needsKey);
	}

	private refreshButtons(): void {
		this.renderFragments(); // 发送/停止后片段锁定状态同步
		if (this.attachBtn) this.attachBtn.disabled = this.sending || !this.ctx;
		if (this.attachmentsEl) {
			this.attachmentsEl
				.querySelectorAll<HTMLButtonElement>(".glossnote-thumb-remove")
				.forEach((b) => {
					b.disabled = this.sending;
				});
		}
		this.sendBtn.disabled = false;
		this.sendBtn.setText(this.sending ? t("stopBtn") : t("sendBtn"));
		// 有未钉回的已完成轮次才可钉；生成中不可钉（见 pin() 守卫）
		this.pinBtn.disabled =
			this.sending ||
			this.applying ||
			!hasUnsavedTurns(this.turns.length, this.pinnedTurns);
		// 每轮回答的写回按钮：生成/钉回/写回进行中禁用，防并发改同一笔记
		if (this.historyEl) {
			this.historyEl
				.querySelectorAll<HTMLButtonElement>(".glossnote-answer-action")
				.forEach((b) => {
					b.disabled = this.sending || this.pinning || this.applying;
				});
		}
		// 「带整篇」首轮发送后锁定；复用重开/刷新时状态一致
		const isPdf = !!this.ctx?.pdfSource;
		if (this.fullNoteToggle)
			this.fullNoteToggle.disabled =
				this.sending || this.turns.length > 0 || isPdf;
		if (this.fullNoteLabel)
			this.fullNoteLabel.title = isPdf
				? t("fullNotePdfTitle")
				: t("fullNoteTitle");
		if (this.pinSelect) {
			this.pinSelect.disabled = isPdf;
			this.pinSelect.title = isPdf
				? t("pinPositionPdfTitle")
				: t("pinPositionTitle");
		}
	}

	/**
	 * 刷新成本指示（历史大小 + 整篇估算）。token 一律标注估算
	 * （约 2 字符 ≈ 1 token），不冒充真实计费。
	 */
	private refreshCostIndicators(): void {
		if (!this.statsEl) return;
		if (!this.ctx) {
			this.statsEl.setText("");
		} else {
			const histTokens = estimateHistoryTokens(this.turns, this.firstUserContent);
			const fullTokens =
				this.includeFullNote && this.fullNoteChars !== null
					? Math.ceil(Math.min(this.fullNoteChars, FULL_NOTE_CAP) / 2)
					: 0;
			// 片段只在首轮发送前单独计；发送后已含在首轮历史估算里，不双计
			const fragTokens =
				this.turns.length === 0
					? Math.ceil(totalFragmentChars(this.fragments) / 2)
					: 0;
			const imageTokens = this.attachments.length * IMAGE_TOKEN_ESTIMATE;
			const total = histTokens + fullTokens + fragTokens + imageTokens;
			this.statsEl.setText(
				total > 0 ? t("statsApprox", { tokens: formatCount(total) }) : ""
			);
			this.statsEl.title =
				t("statsTitle", {
					count: this.turns.length,
					hist: formatCount(histTokens),
				}) +
				(this.includeFullNote
					? t("statsTitleFull", { full: formatCount(fullTokens) })
					: "") +
				(fragTokens > 0
					? t("statsTitleFragments", { frag: formatCount(fragTokens) })
					: "") +
				(imageTokens > 0
					? t("statsTitleImages", { img: formatCount(imageTokens) })
					: "") +
				t("statsTitleSuffix");
			this.statsEl.toggleClass(
				"glossnote-meta-warn",
				histTokens > HISTORY_TOKEN_THRESHOLD
			);
		}
		this.refreshPreviewAfterCost();
	}

	/** 成本指示刷新后同步发送预览（含 Ollama 超限警告） */
	private refreshPreviewAfterCost(): void {
		this.refreshSendPreview();
	}

	/** 读取当前笔记长度刷新整篇成本（cachedRead，序号防旧结果覆盖新选区） */
	private async refreshFullNoteCost(): Promise<void> {
		const seq = ++this.fullNoteCostSeq;
		if (!this.ctx) {
			this.fullNoteChars = null;
			this.refreshCostIndicators();
			return;
		}
		if (this.ctx.pdfSource) {
			// PDF 无整篇成本；伴随笔记不存在也正常（钉回时新建）
			this.fullNoteChars = null;
			this.refreshCostIndicators();
			return;
		}
		const file = this.app.vault.getFileByPath(this.ctx.filePath);
		if (!file) {
			if (seq === this.fullNoteCostSeq) {
				this.fullNoteChars = null;
				this.refreshCostIndicators();
			}
			return;
		}
		try {
			const content = await this.app.vault.cachedRead(file);
			if (seq !== this.fullNoteCostSeq || this.disposed) return;
			this.fullNoteChars = content.length;
		} catch {
			if (seq !== this.fullNoteCostSeq || this.disposed) return;
			this.fullNoteChars = null;
		}
		this.refreshCostIndicators();
	}

	/** 有没有丢了可惜的东西：未钉回问答 / 正在生成 / 未发送片段 / 草稿 */
	private hasUnsavedWork(): boolean {
		return (
			this.sending ||
			hasUnsavedTurns(this.turns.length, this.pinnedTurns) ||
			(this.turns.length === 0 && this.fragments.length > 0) ||
			this.attachments.length > 0 ||
			this.inputEl.value.trim() !== ""
		);
	}

	/** 确认弹窗打开中：防重入，第二个丢弃动作直接拒绝，不叠弹窗不穿透 */
	private confirmOpen = false;

	/**
	 * 丢弃当前对话前的确认（换选区 / 清空 / 关闭共用）：
	 * 没东西可丢直接放行；有未钉回问答先弹窗确认，取消保留原样。
	 */
	private confirmDiscard(action: string): Promise<boolean> {
		if (this.confirmOpen || this.pinning) return Promise.resolve(false); // 已有确认框，不重入
		if (!this.hasUnsavedWork()) return Promise.resolve(true);
		this.confirmOpen = true;
		const unsaved = this.turns.length - this.pinnedTurns;
		const message = this.sending
			? t("confirmGenerating", { action })
			: unsaved > 0
				? t("confirmUnsaved", { count: unsaved, action })
				: this.turns.length === 0 && this.fragments.length > 0
					? t("confirmFragments", { count: this.fragments.length, action })
					: this.attachments.length > 0
						? t("confirmImages", { count: this.attachments.length, action })
						: t("confirmDraft", { action });
		return new Promise<boolean>((resolve) => {
			const done = (v: boolean) => {
				this.confirmOpen = false;
				resolve(v);
			};
			new ConfirmModal(
				this.app,
				message,
				() => {
					done(true);
					return true;
				},
				{
					confirmText: t("confirmDiscardBtn", { action }),
					cancelText: t("keepConversation"),
					onCancel: () => done(false),
				}
			).open();
		});
	}

	/** 清空按钮：结束当前对话回到空状态，面板保持打开，持久化会话一并丢弃 */
	private async clearSession(): Promise<void> {
		if (!(await this.confirmDiscard(t("actionClear")))) return;
		this.resetSession();
		this.ctx = null;
		this.renderContext();
		await this.discardPersisted();
	}

	/**
	 * 关闭按钮/标题栏 ×：确认后丢弃持久化会话并关掉浮窗。
	 * 最小化/Esc 不走这里——那种关法保留会话，点标题栏恢复。
	 */
	async closePanel(): Promise<void> {
		if (!(await this.confirmDiscard(t("actionClosePanel")))) return;
		await this.discardPersisted();
		this.host.onClose();
	}

	// ---------- 会话持久化 ----------

	/** 当前会话快照；无选区上下文时无可保存（返回 null） */
	private snapshotSession(): PersistedSession | null {
		if (!this.ctx) return null;
		const draft =
			this.inputEl && this.inputEl.value !== ""
				? this.inputEl.value
				: (this.inFlightQuestion ?? this.inputEl?.value ?? "");
		const capped = capPersistedSession({
			version: 1,
			ctx: { ...this.ctx, headingPath: [...this.ctx.headingPath] },
			turns: this.turns.map((t) => ({ ...t })),
			pinnedTurns: this.pinnedTurns,
			includeFullNote: this.includeFullNote,
			draft,
			firstUserContent: this.firstUserContent,
			fragments: this.fragments.map(cloneFragment),
			savedAt: Date.now(),
		});
		if (
			(capped.droppedTurns > 0 || capped.droppedFragments > 0) &&
			!this.capNoticeShown
		) {
			this.capNoticeShown = true;
			if (capped.droppedTurns > 0) {
				new Notice(
					t("noticeSessionCapDropped", { count: capped.droppedTurns })
				);
			}
			if (capped.droppedFragments > 0) {
				new Notice(
					t("noticeSessionCapFragmentsDropped", {
						count: capped.droppedFragments,
					})
				);
			}
		}
		return capped.session;
	}

	/** 立即保存会话（插件串行写队列保证与设置保存互不覆盖） */
	private persistNow(): void {
		if (this.sessionDiscarded) return;
		const snap = this.snapshotSession();
		if (!snap) return;
		void this.plugin
			.saveSession(snap)
			.then(() => {
				this.persistErrorNotified = false;
			})
			.catch((e: unknown) => {
				if (!this.persistErrorNotified) {
					this.persistErrorNotified = true;
					new Notice(
						t("noticeSessionSaveFailed", {
							msg: e instanceof Error ? e.message : String(e),
						})
					);
				}
			});
	}

	/** 防抖保存（草稿输入/开关切换）：代次变了（清空/换选区/关闭）旧 timer 作废，不复活旧会话 */
	private schedulePersist(): void {
		if (this.sessionDiscarded || !this.ctx) return;
		this.cancelScheduledPersist();
		const seq = this.sessionSeq;
		this.persistTimer = this.contentEl.win.setTimeout(() => {
			this.persistTimer = null;
			if (seq !== this.sessionSeq || this.disposed) return;
			this.persistNow();
		}, 600);
	}

	private cancelScheduledPersist(): void {
		if (this.persistTimer !== null) {
			this.contentEl.win.clearTimeout(this.persistTimer);
			this.persistTimer = null;
		}
	}

	/** 显式丢弃持久化会话（清空/关闭按钮）：取消防抖并写 null，destroy 不再写回 */
	private async discardPersisted(): Promise<void> {
		this.cancelScheduledPersist();
		this.sessionDiscarded = true;
		try {
			await this.plugin.saveSession(null);
		} catch (e) {
			new Notice(
				t("noticeSessionDiscardFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
		}
	}

	/** 重置对话状态（不含 ctx，由调用方决定载入新选区还是回空状态） */
	private resetSession(): void {
		this.sessionSeq++;
		this.pinHintSeq++;
		this.fullNoteCostSeq++;
		this.fullNoteChars = null;
		if (this.trimNoticeEl) {
			this.trimNoticeEl.setText("");
			this.trimNoticeEl.addClass("glossnote-hidden");
		}
		this.cancelScheduledPersist();
		this.hideRestoredBanner();
		this.inFlightQuestion = null;
		this.abortController?.abort();
		this.sending = false;
		this.abortController = null;
		this.turns = [];
		this.fragments = [];
		this.attachments = [];
		this.visionConfirmedKey = null;
		this.renderAttachments();
		this.pinnedTurns = 0;
		this.firstUserContent = null;
		this.pendingFirstContent = null;
		this.includeFullNote = false;
		if (this.fullNoteToggle) this.fullNoteToggle.checked = false;
		if (this.fullNoteToggle) this.fullNoteToggle.disabled = false;
		this.inputEl.value = "";
		this.closeTemplatePicker();
		this.pickerDismissedStart = null;
		this.historyEl.empty();
		// 渲染出的 Markdown 子组件随对话一起释放，避免常驻面板越用越重
		this.renderComponent.unload();
		this.renderComponent = new Component();
		this.renderComponent.load();
	}

	// ---------- 提问模板选择器（0.5.1） ----------

	/** 按输入框内容与光标位置刷新选择器：/ 在开头或空白后才触发 */
	private updateTemplatePicker(): void {
		if (this.disposed || !this.pickerEl) return;
		const caret = this.inputEl.selectionStart ?? this.inputEl.value.length;
		const trigger = detectTemplateTrigger(this.inputEl.value, caret);
		if (!trigger) {
			this.pickerDismissedStart = null;
			this.closeTemplatePicker();
			return;
		}
		if (
			this.plugin.settings.templates.length === 0 ||
			this.pickerDismissedStart === trigger.start
		) {
			this.closeTemplatePicker();
			return;
		}
		const queryChanged =
			!this.pickerTrigger ||
			this.pickerTrigger.start !== trigger.start ||
			this.pickerTrigger.query !== trigger.query;
		this.pickerTrigger = trigger;
		this.pickerItems = filterTemplates(
			this.plugin.settings.templates,
			trigger.query
		);
		if (queryChanged) this.pickerIndex = 0;
		this.pickerIndex =
			this.pickerItems.length === 0
				? 0
				: Math.min(this.pickerIndex, this.pickerItems.length - 1);
		this.renderTemplatePicker();
	}

	private renderTemplatePicker(): void {
		this.pickerEl.empty();
		this.pickerEl.removeClass("glossnote-hidden");
		this.inputEl.setAttribute("aria-expanded", "true");
		if (this.pickerItems.length === 0) {
			this.pickerEl.createDiv({
				cls: "glossnote-template-empty",
				text: t("pickerEmpty"),
			});
			this.inputEl.removeAttribute("aria-activedescendant");
		} else {
			this.pickerItems.forEach((template, i) => {
				const active = i === this.pickerIndex;
				const opt = this.pickerEl.createDiv({
					cls:
						"glossnote-template-option" +
						(active ? " glossnote-template-option-active" : ""),
					attr: {
						id: `glossnote-template-option-${i}`,
						role: "option",
						"aria-selected": active ? "true" : "false",
					},
				});
				opt.createSpan({
					cls: "glossnote-template-option-name",
					text: template.name || t("templateUnnamed"),
				});
				opt.createSpan({
					cls: "glossnote-template-option-prompt",
					text: template.prompt.replace(/\s+/g, " ").trim(),
				});
				// mousedown 先于 blur：阻止默认保住焦点与光标，直接选中
				opt.addEventListener("mousedown", (e) => {
					e.preventDefault();
					this.selectTemplate(template);
				});
				opt.addEventListener("mouseenter", () => {
					if (this.pickerIndex !== i) {
						this.pickerIndex = i;
						this.renderTemplatePicker();
					}
				});
				if (active) opt.scrollIntoView({ block: "nearest" });
			});
			this.inputEl.setAttribute(
				"aria-activedescendant",
				`glossnote-template-option-${this.pickerIndex}`
			);
		}
		this.pickerEl.createDiv({
			cls: "glossnote-template-hint",
			text: t("pickerHint"),
		});
	}

	private closeTemplatePicker(dismiss = false): void {
		if (dismiss && this.pickerTrigger) {
			this.pickerDismissedStart = this.pickerTrigger.start;
		}
		this.pickerTrigger = null;
		this.pickerItems = [];
		this.pickerIndex = 0;
		if (this.pickerEl) {
			this.pickerEl.empty();
			this.pickerEl.addClass("glossnote-hidden");
		}
		if (this.inputEl) {
			this.inputEl.setAttribute("aria-expanded", "false");
			this.inputEl.removeAttribute("aria-activedescendant");
		}
	}

	/** 选中模板：展开占位符填进输入框（替换 /查询），不自动发送 */
	private selectTemplate(template: QuestionTemplate): void {
		if (!this.pickerTrigger) return;
		const result = applyTemplate(this.inputEl.value, this.pickerTrigger, template, {
			selection: this.ctx?.selectedText ?? "",
			paragraph: this.ctx?.paragraph ?? "",
		});
		this.inputEl.value = result.value;
		this.closeTemplatePicker();
		this.pickerDismissedStart = null;
		this.inputEl.focus();
		this.inputEl.setSelectionRange(result.caret, result.caret);
		this.schedulePersist();
		this.refreshSendPreview();
	}

	// ---------- 图片提问（0.6.4） ----------

	/**
	 * 附上图片（文件选择/粘贴/拖放共用）：逐张校验类型/大小/张数/总量，
	 * 读成 data URL 只存面板内存。拒绝逐张明示原因，不静默吞。
	 */
	private async attachFiles(files: File[], _pasted = false): Promise<void> {
		if (this.disposed || files.length === 0) return;
		if (!this.ctx) {
			new Notice(t("noticeSelectFirstAsk"));
			return;
		}
		if (this.sending) {
			new Notice(t("noticeImageWhileGenerating"));
			return;
		}
		// 读取是异步的：期间清空/换选区（sessionSeq 递增）后迟到的
		// 结果不许挂到新会话上发出去
		const sid = this.sessionSeq;
		for (const file of files) {
			const rawName = file.name?.trim() ? file.name : t("pastedImageName");
			const name = sanitizeImageName(rawName);
			const check = validateImageSelection(
				this.attachments.map((a) => a.size),
				{ name: rawName, type: file.type, size: file.size }
			);
			if (!check.ok) {
				new Notice(
					check.reason === "type"
						? t("noticeImageRejectedType", { name })
						: check.reason === "size"
							? t("noticeImageRejectedSize", { name })
							: check.reason === "empty"
								? t("noticeImageRejectedEmpty", { name })
								: check.reason === "count"
									? t("noticeImageRejectedCount", {
											max: MAX_IMAGES_PER_TURN,
										})
									: t("noticeImageRejectedTotal")
				);
				continue;
			}
			try {
				const dataUrl = await this.readImageDataUrl(file, check.mime);
				if (this.disposed || sid !== this.sessionSeq || this.sending) return;
				this.attachments.push({
					name,
					mime: check.mime,
					size: file.size,
					dataUrl,
				});
			} catch {
				new Notice(t("noticeImageReadFailed", { name }));
			}
		}
		this.renderAttachments();
		this.refreshCostIndicators();
		this.focusInput();
	}

	/** File → data URL：base64 部分自拼 MIME（拖放来源 type 可能为空） */
	private readImageDataUrl(file: File, mime: string): Promise<string> {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onerror = () => reject(new Error("read failed"));
			reader.onload = () => {
				const raw = typeof reader.result === "string" ? reader.result : "";
				const comma = raw.indexOf(",");
				if (comma === -1) {
					reject(new Error("read failed"));
					return;
				}
				const url = imageDataUrl(
					mime as Parameters<typeof imageDataUrl>[0],
					raw.slice(comma + 1)
				);
				if (isSupportedImageDataUrl(url)) resolve(url);
				else reject(new Error("read failed"));
			};
			reader.readAsDataURL(file);
		});
	}

	private removeAttachment(index: number): void {
		if (this.sending) return;
		this.attachments.splice(index, 1);
		this.renderAttachments();
		this.refreshCostIndicators();
	}

	/**
	 * 渲染附图行：缩略图（可移除）+ 隐私提示（发到哪个主机、只存内存、
	 * 不落盘、追问不重发）+ 当前模型视觉能力提示。
	 */
	private renderAttachments(): void {
		if (!this.attachmentsEl) return;
		this.attachmentsEl.empty();
		if (this.attachments.length === 0) {
			this.attachmentsEl.addClass("glossnote-hidden");
			return;
		}
		this.attachmentsEl.removeClass("glossnote-hidden");
		const thumbs = this.attachmentsEl.createDiv({ cls: "glossnote-thumbs" });
		this.attachments.forEach((img, i) => {
			const thumb = thumbs.createDiv({ cls: "glossnote-thumb" });
			const el = thumb.createEl("img", {
				cls: "glossnote-thumb-img",
				attr: { src: img.dataUrl, alt: img.name },
			});
			el.title = `${img.name} · ${formatImageSize(img.size)}`;
			thumb.createSpan({
				cls: "glossnote-thumb-name",
				text: `${img.name} · ${formatImageSize(img.size)}`,
			});
			const removeBtn = thumb.createEl("button", {
				cls: "glossnote-thumb-remove",
				text: "×",
				attr: {
					type: "button",
					"aria-label": t("imageRemoveAria", { name: img.name }),
				},
			});
			removeBtn.disabled = this.sending;
			removeBtn.addEventListener("click", () => this.removeAttachment(i));
		});
		const cur = activeProfile(this.plugin.settings);
		this.attachmentsEl.createDiv({
			cls: "glossnote-image-privacy",
			text: t("imagePrivacy", {
				host: baseUrlHost(cur.baseUrl) || cur.baseUrl,
			}),
		});
		this.attachmentsEl.createDiv({ cls: "glossnote-image-vision" });
		this.updateVisionHint();
	}

	/** 能力提示行刷新（设置里换了配置回面板时也要跟上） */
	private updateVisionHint(): void {
		if (!this.attachmentsEl || this.attachments.length === 0) return;
		const hintEl = this.attachmentsEl.querySelector(".glossnote-image-vision");
		if (!hintEl) return;
		const cur = activeProfile(this.plugin.settings);
		const privacyEl = this.attachmentsEl.querySelector(
			".glossnote-image-privacy"
		);
		privacyEl?.setText(
			t("imagePrivacy", { host: baseUrlHost(cur.baseUrl) || cur.baseUrl })
		);
		const cap = assessVisionCapability(cur.baseUrl, cur.model);
		hintEl.setText(t(cap.messageKey, { model: cur.model }));
		hintEl.toggleClass("glossnote-image-vision-blocked", cap.status === "blocked");
		hintEl.toggleClass("glossnote-image-vision-unknown", cap.status === "unknown");
	}

	/**
	 * 发送前视觉能力门：已知视觉模型放行；已知纯文本拦截并说明
	 * （草稿与图片原样保留）；未知弹确认，确认只记面板内存
	 * （同端点+模型不再重复问，换配置重新问）。
	 */
	private visionGate(profile: { baseUrl: string; model: string }): Promise<boolean> {
		if (this.attachments.length === 0) return Promise.resolve(true);
		const cap = assessVisionCapability(profile.baseUrl, profile.model);
		if (cap.status === "supported") return Promise.resolve(true);
		if (cap.status === "blocked") {
			new Notice(t(cap.messageKey, { model: profile.model }));
			return Promise.resolve(false);
		}
		const key = `${profile.baseUrl}|${profile.model}`;
		if (this.visionConfirmedKey === key) return Promise.resolve(true);
		if (this.confirmOpen || this.pinning) return Promise.resolve(false);
		this.confirmOpen = true;
		return new Promise<boolean>((resolve) => {
			const done = (v: boolean) => {
				this.confirmOpen = false;
				resolve(v);
			};
			new ConfirmModal(
				this.app,
				t(cap.messageKey, { model: profile.model }),
				() => {
					this.visionConfirmedKey = key;
					done(true);
					return true;
				},
				{
					confirmText: t("visionConfirmBtn"),
					cancelText: t("visionConfirmCancelBtn"),
					onCancel: () => done(false),
				}
			).open();
		});
	}

	/** 发送一轮问题 */
	private async send(): Promise<void> {
		if (this.sending || this.disposed) return;
		if (!this.ctx) {
			new Notice(t("noticeSelectFirstAsk"));
			return;
		}
		let question = this.inputEl.value.trim();
		if (question === "") {
			new Notice(t("noticeTypeQuestion"));
			this.inputEl.focus();
			return;
		}
		// 本轮配置与附图发送时锁定；视觉能力门在清输入框/渲染之前过，
		// 拦截或取消时草稿与图片原样保留，不白丢。
		const profileAtSend = { ...activeProfile(this.plugin.settings) };
		if (!(await this.visionGate(profileAtSend))) {
			this.focusInput();
			return;
		}
		if (this.sending || this.disposed) return;
		// 确认弹窗期间用户可能改了问题/增删图片：以确认后的现状为准，
		// 不发送旧快照、不清掉没发出去的图。
		question = this.inputEl.value.trim();
		if (question === "") {
			new Notice(t("noticeTypeQuestion"));
			this.inputEl.focus();
			return;
		}
		const imagesAtSend = [...this.attachments];
		const sid = this.sessionSeq;
		const ctxAtStart = this.ctx;
		this.sending = true;
		// 生成期间不许钉回：否则只存已完成轮次、当前轮被中断丢弃还报成功
		this.pinBtn.disabled = true;
		if (this.fullNoteToggle) this.fullNoteToggle.disabled = true;
		// 先建取消控制器再做任何 await：组装消息期间关面板也能真正中断，
		// 不会出现关掉后请求还在跑、还在计费的竞态。
		this.abortController = new AbortController();
		const signal = this.abortController.signal;
		this.sendBtn.disabled = false;
		this.sendBtn.setText(t("stopBtn"));
		this.inputEl.value = "";
		this.closeTemplatePicker();
		this.pickerDismissedStart = null;
		// 生成中崩溃/关面板：问题以草稿形式落盘，恢复后可直接重发
		this.inFlightQuestion = question;
		this.persistNow();

		// 在记录区渲染这一轮：问题 + 思考折叠区（默认收起）+ 回答占位。
		// 思考过程只在面板里看，不进 turns、不持久化、不钉回笔记。
		const turnEl = this.historyEl.createDiv({ cls: "glossnote-turn" });
		turnEl.createDiv({
			cls: "glossnote-question",
			text: `${t("questionPrefix")}${question}`,
		});
		if (imagesAtSend.length > 0) {
			turnEl.createDiv({
				cls: "glossnote-question-image",
				text: t("imageAttachedNote", {
					names: imagesAtSend.map((i) => i.name).join(t("listJoiner")),
				}),
			});
		}
		const reasoningEl = turnEl.createEl("details", {
			cls: "glossnote-reasoning glossnote-hidden",
		});
		reasoningEl.createEl("summary", {
			text: t("reasoningSummary"),
		});
		const reasoningBodyEl = reasoningEl.createDiv({
			cls: "glossnote-reasoning-body",
		});
		const answerEl = turnEl.createDiv({ cls: "glossnote-answer" });
		answerEl.setText(t("thinking"));
		answerEl.setAttribute("aria-busy", "true");
		this.announce(t("announceGenerating"));
		this.scrollHistoryToBottom();

		let streamed = "";
		let reasoningStreamed = "";
		try {
			const built = await this.buildMessages(
				ctxAtStart,
				question,
				this.includeFullNote,
				effectiveSystemPrompt(profileAtSend.systemPrompt),
				imagesAtSend
			);
			if (sid !== this.sessionSeq) return;
			// 代次校验通过后才写首轮缓存，旧会话迟到不覆盖新会话（第七轮串文）
			if (built.firstQuestionContent !== undefined) {
				this.pendingFirstContent = built.firstQuestionContent;
			}
			// 历史超阈值：只裁发出去的消息（首轮+最近轮次），面板记录完整保留；
			// 裁了多少必须明示，超阈值但无可裁也要明示，绝不静默。
			const trim = trimMessagesForSend(built.messages);
			const messages = trim.messages;
			if (trim.trimmedTurns > 0) {
				const note = t("trimNote", {
					trimmed: trim.trimmedTurns,
					total: formatCount(trim.estimatedTokens),
					sent: formatCount(trim.sentTokens),
				});
				this.trimNoticeEl.setText(note);
				this.trimNoticeEl.removeClass("glossnote-hidden");
				new Notice(t("noticePrefix", { msg: note }));
			} else if (trim.overThreshold) {
				const note = t("overThresholdNote", {
					total: formatCount(trim.estimatedTokens),
					threshold: formatCount(HISTORY_TOKEN_THRESHOLD),
				});
				this.trimNoticeEl.setText(note);
				this.trimNoticeEl.removeClass("glossnote-hidden");
				new Notice(t("noticePrefix", { msg: note }));
			} else {
				this.trimNoticeEl.setText("");
				this.trimNoticeEl.addClass("glossnote-hidden");
			}
			if (signal.aborted || this.disposed) {
				// 组装消息期间被停止：恢复问题、占位改「已停止」，不留「思考中…」
				if (!this.disposed) {
					answerEl.setText(t("stoppedMark"));
					this.restoreQuestion(question);
				}
				return;
			}
			// 流式刷新节流：每个增量都全量 setText 是 O(n²)，长回答会卡死界面。
			// 增量先攒着，每 50ms 批量刷一次（纯文本，避免半截 Markdown 抖动）。
			let flushTimer: number | null = null;
			const scheduleFlush = () => {
				if (flushTimer !== null || this.disposed) return;
				flushTimer = this.contentEl.win.setTimeout(() => {
					flushTimer = null;
					if (!this.disposed) {
						if (reasoningStreamed !== "") {
							reasoningEl.removeClass("glossnote-hidden");
							reasoningBodyEl.setText(reasoningStreamed);
						}
						// 正文还没来时保留「思考中…」，别被空串刷掉
						if (streamed !== "") answerEl.setText(streamed);
						this.scrollHistoryToBottom();
					}
				}, 50);
			};
			let full: string;
			try {
				// 安全自动重试一次（0.5.2）：可重试错误且未收到任何增量时
				// 同 profile/同 messages 重发；已流出部分/用户停止绝不重试。
				// 草稿（inFlightQuestion）与会话 turns 全程不动，失败仍走下面恢复。
				full = await streamChatWithRetry(
					profileAtSend,
					messages,
					(_delta, fullSoFar) => {
						streamed = fullSoFar;
						scheduleFlush();
					},
					signal,
					(_delta, fullSoFar) => {
						reasoningStreamed = fullSoFar;
						scheduleFlush();
					},
					{
						locale: this.plugin.locale,
						onRetry: ({ error }) => {
							if (sid !== this.sessionSeq || this.disposed) return;
							const note = t("retryingNotice", { msg: error.message });
							answerEl.setText(note);
							this.announce(note);
							new Notice(t("noticePrefix", { msg: note }));
						},
					}
				);
			} finally {
				if (flushTimer !== null) this.contentEl.win.clearTimeout(flushTimer);
			}
			if (sid !== this.sessionSeq) return;
			const answer = full || streamed;
			if (answer.trim() === "") {
				throw new Error(t("errorEmptyAnswer"));
			}
			if (this.disposed || sid !== this.sessionSeq) return;
			// 节流刷可能还没跑就结束了：思考全文在此落定（仍默认折叠）
			if (reasoningStreamed !== "") {
				reasoningEl.removeClass("glossnote-hidden");
				reasoningBodyEl.setText(reasoningStreamed);
			}
			answerEl.empty();
			await MarkdownRenderer.render(
				this.app,
				answer,
				answerEl,
				ctxAtStart.filePath,
				this.renderComponent
			);
			if (sid !== this.sessionSeq || this.disposed) return;
			// 只有非空的完整回答才进 turns、才允许钉回；
			// turns 只留图片文件名标注，本体随本轮发完即弃（内存 only）
			this.turns.push({
				question,
				answer,
				...(imagesAtSend.length > 0
					? { imageNames: imagesAtSend.map((i) => i.name) }
					: {}),
			});
			this.attachments = [];
			this.renderAttachments();
			this.renderAnswerActions(turnEl, answer);
			// 首轮成功：提交首轮消息缓存，之后原样重发；「带整篇」保持锁定
			if (this.firstUserContent === null && this.pendingFirstContent !== null) {
				this.firstUserContent = this.pendingFirstContent;
			}
			this.pendingFirstContent = null;
			this.announce(t("announceDone"));
		} catch (e) {
			if (sid !== this.sessionSeq) return;
			this.pendingFirstContent = null; // 首轮失败不提交缓存，重发可改问题/开关
			if (this.disposed) return;
			if (reasoningStreamed !== "") {
				reasoningEl.removeClass("glossnote-hidden");
				reasoningBodyEl.setText(reasoningStreamed);
			}
			if (e instanceof DOMException && e.name === "AbortError") {
				// 用户点「停止」：保留已收到的文本并标记，不进 turns、不可钉
				answerEl.setText(
					streamed ? `${streamed}\n\n${t("stoppedMark")}` : t("stoppedMark")
				);
				this.announce(t("announceStopped"));
				this.restoreQuestion(question);
			} else {
				const msg = e instanceof Error ? e.message : String(e);
				this.plugin.lastError = msg;
				answerEl.setText(t("errorPrefix", { msg }));
				this.announce(t("errorPrefix", { msg }));
				new Notice(t("noticePrefix", { msg }));
				// 发送失败把问题放回输入框，方便改完重发
				this.restoreQuestion(question);
			}
		} finally {
			if (sid === this.sessionSeq) {
				this.sending = false;
				this.abortController = null;
				this.inFlightQuestion = null;
				// 成功：新轮次落盘；停止/出错：restoreQuestion 已把问题放回草稿，一并落盘。
				// 面板已关（disposed）时 destroy 已用 inFlight 草稿落盘，这里不覆盖。
				if (!this.disposed) this.persistNow();
			}
			answerEl.removeAttribute("aria-busy");
			if (!this.disposed && sid === this.sessionSeq) {
				this.refreshButtons();
				this.refreshCostIndicators();
				// 只在焦点仍在面板内（输入框/停止按钮/无焦点）时拉回输入框，
				// 用户生成期间已切到编辑器打字就不抢焦点（第七轮）
				const doc = this.inputEl.ownerDocument;
				const active = doc.activeElement;
				if (active === this.sendBtn || active === this.inputEl || active === doc.body) {
					this.inputEl.focus();
				}
			}
		}
	}

	/** 停止/出错后把问题放回输入框方便重发；但用户生成中已打了新草稿就不覆盖 */
	private restoreQuestion(question: string): void {
		if (this.inputEl.value.trim() === "") this.inputEl.value = question;
	}

	/** 组装发给模型的消息：系统提示词 + 历史轮次 + 本轮问题 */
	private async buildMessages(
		ctx: SelectionContext,
		question: string,
		includeFullNote: boolean,
		systemPrompt: string,
		images: AttachedImage[] = []
	): Promise<{ messages: ChatMessage[]; firstQuestionContent?: string }> {
		// 第一轮才现组装带上下文的消息；后续轮次用首轮实际发出的缓存，
		// 切换开关/编辑笔记都不会改写历史。本函数不写实例字段（纯返回值），
		// 由 send() 代次校验后提交，旧会话迟到不串文。
		let firstQuestionContent: string | undefined;
		if (this.turns.length === 0) {
			firstQuestionContent = await this.firstMessage(ctx, question, includeFullNote);
		}
		return {
			messages: assembleChatMessages({
				systemPrompt,
				turns: this.turns,
				firstUserContent: this.firstUserContent,
				question,
				firstQuestionContent,
				// 图片只挂本轮消息；firstUserContent 缓存仍是纯文本
				currentImages: images.map((i) => ({ dataUrl: i.dataUrl })),
			}),
			firstQuestionContent,
		};
	}

	/** 第一轮消息：选区 + 段落 + 标题路径，（可选）整篇 */
	private async firstMessage(
		ctx: SelectionContext,
		question: string,
		includeFullNote: boolean
	): Promise<string> {
		let fullNote: string | undefined;
		if (includeFullNote && !ctx.pdfSource) {
			const file = this.app.vault.getFileByPath(ctx.filePath);
			if (file) {
				fullNote = await this.app.vault.cachedRead(file);
			} else {
				new Notice(t("noticeFullNoteMissing"));
			}
		}
		return buildFirstUserMessage({
			selectedText: ctx.selectedText,
			paragraph: ctx.paragraph,
			headingPath: ctx.headingPath,
			question,
			fullNote,
			pdfSource: ctx.pdfSource,
			fragments: this.fragments.map(cloneFragment),
			locale: this.plugin.locale,
		});
	}

	/**
	 * 把未钉回的问答钉回原文段落旁（显式点击才写，不自动写）。
	 * 钉完面板不关闭、对话保留，可继续追问；再钉只写新增轮次。
	 */
	private async pin(): Promise<void> {
		if (!this.ctx || this.applying) return;
		if (this.sending) {
			new Notice(t("noticePinWhileGenerating"));
			return;
		}
		const toPin = this.turns.slice(this.pinnedTurns);
		if (toPin.length === 0) {
			new Notice(t("noticeNothingToPin"));
			return;
		}
		if (this.pinning) return;
		this.pinning = true;
		const sid = this.sessionSeq;
		const pinnedCount = toPin.length;
		this.pinBtn.disabled = true;
		try {
			const result: PinResult = await this.plugin.pinToNote(
				this.ctx,
				toPin,
				this.pinPosition
			);
			if (sid !== this.sessionSeq) return; // 会话已切换，旧结果不改新会话计数
			if (result === "pinned" || result === "pinned-end") {
				this.pinnedTurns = Math.min(this.turns.length, this.pinnedTurns + pinnedCount);
				// 刷新锚点（line 钉回劈段后旧段落原文失效）与落点提示，续钉可用
				const refreshed = await this.plugin.refreshAnchor(this.ctx);
				if (sid === this.sessionSeq && refreshed) this.ctx = refreshed;
				if (sid === this.sessionSeq) {
					this.persistNow(); // pinnedTurns/锚点落盘，恢复后不重复钉
					void this.refreshPinHint();
				}
				new Notice(
					this.ctx?.pdfSource
						? t("noticePinnedPdf", {
								note: this.ctx.filePath,
								citation: pdfCitation(
									this.ctx.pdfSource.pdfPath,
									this.ctx.pdfSource.page
								),
							})
						: result === "pinned-end"
							? t("noticePinnedEnd")
							: t("noticePinned")
				);
			} else if (result === "cancelled") {
				// 用户在确认弹窗点了取消：什么都没写，对话保留，
				// 可以改钉回位置（比如「笔记末尾」）重试
				new Notice(t("noticePinCancelled"));
			}
			// failed：具体失败原因已由 pinToNote 提示，这里只保留对话
		} finally {
			// 代次守卫：旧 pin 迟到结算不许清掉新会话的 pinning 锁
			if (sid === this.sessionSeq) this.pinning = false;
			if (!this.disposed && sid === this.sessionSeq) this.refreshButtons();
		}
	}

	/** 每轮回答下的写回动作行：替换选区 / 插入段落后 / 插入选区后（0.6.1） */
	private renderAnswerActions(turnEl: HTMLElement, answer: string): void {
		// PDF 问答不写回正文（伴随笔记里没有选区段落可替换/插入）
		if (this.ctx?.pdfSource) return;
		const row = turnEl.createDiv({
			cls: "glossnote-answer-actions",
			attr: { role: "group", "aria-label": t("applyActionsAria") },
		});
		for (const [mode, label] of [
			["replace", t("applyReplaceBtn")],
			["insert-paragraph", t("applyInsertParagraphBtn")],
			["insert-selection", t("applyInsertSelectionBtn")],
		] as const) {
			const btn = row.createEl("button", {
				cls: "glossnote-answer-action",
				text: label,
				attr: { type: "button" },
			});
			btn.addEventListener("click", () => void this.applyAnswer(answer, mode));
		}
	}

	/**
	 * 把某一轮回答写回正文：先算计划（定位/漂移守卫在纯函数里），
	 * 再弹 diff 预览，确认才写；预览期间文件被改则不写并提示重预览。
	 * 阅读模式靠段落+选区唯一匹配，定位不唯一拒绝并说明，不猜位置。
	 */
	private async applyAnswer(answer: string, mode: ApplyMode): Promise<void> {
		if (!this.ctx || this.sending || this.pinning || this.applying) return;
		if (this.confirmOpen) return;
		const ctx = this.ctx;
		const sid = this.sessionSeq;
		this.applying = true;
		this.refreshButtons();
		try {
			const planned = await this.plugin.planAnswerApply(ctx, answer, mode);
			if (this.disposed || sid !== this.sessionSeq) return;
			if (!planned.ok) {
				new Notice(
					planned.reason === "no-file"
						? t("noticeApplyNoFile")
						: planned.reason === "empty-answer"
							? t("noticeApplyRefusedEmpty")
							: planned.reason === "selection-not-found"
								? t("noticeApplyRefusedSelectionNotFound")
								: planned.reason === "selection-ambiguous"
									? t("noticeApplyRefusedSelectionAmbiguous")
									: planned.reason === "paragraph-not-found"
										? t("noticeApplyRefusedParagraphNotFound")
										: planned.reason === "paragraph-ambiguous"
											? t("noticeApplyRefusedParagraphAmbiguous")
											: planned.reason === "unsafe-location"
												? t("noticeApplyRefusedUnsafe")
												: t("noticeApplyRefusedDrift")
				);
				return;
			}
			const modeLabel =
				mode === "replace"
					? t("applyModeReplace")
					: mode === "insert-paragraph"
						? t("applyModeInsertParagraph")
						: t("applyModeInsertSelection");
			await new Promise<void>((resolve) => {
				new DiffPreviewModal(
					this.app,
					planned.plan,
					t("diffTitle", { mode: modeLabel, file: ctx.filePath }),
					async () => {
						const result = await this.plugin.applyAnswerPlan(
							ctx,
							answer,
							planned.plan
						);
						if (result.status === "applied") {
							new Notice(t("noticeApplyDone"));
							if (sid === this.sessionSeq && !this.disposed) {
								this.ctx = result.ctx;
								this.renderContext();
								this.persistNow();
								void this.refreshPinHint();
							}
						} else if (result.status === "changed") {
							new Notice(t("noticeApplyChanged"));
						} else if (result.status === "no-file") {
							new Notice(t("noticeApplyNoFile"));
						} else {
							new Notice(
								t("noticeApplyFailed", { msg: ctx.filePath })
							);
						}
						this.refreshUndoButton();
						return true; // 无论成败都关预览：失败时 diff 已过期，重点按钮重预览
					},
					{
						onCancel: () => new Notice(t("noticeApplyCancelled")),
						onClose: resolve,
					}
				).open();
			});
		} catch (e) {
			// 纯函数/读文件异常不许静默：明示失败、未写入
			if (!this.disposed && sid === this.sessionSeq) {
				new Notice(
					t("noticeApplyFailed", {
						msg: e instanceof Error ? e.message : String(e),
					})
				);
			}
		} finally {
			this.applying = false;
			if (!this.disposed) this.refreshButtons();
		}
	}

	/** 落点提示只挂钉回按钮 tooltip，不占版面（0.4.2） */
	private async refreshPinHint(): Promise<void> {
		if (!this.ctx) return;
		const seq = ++this.pinHintSeq;
		const hint = await this.plugin.describePinPosition(this.ctx, this.pinPosition);
		if (seq !== this.pinHintSeq || this.disposed || !this.ctx) return;
		if (this.pinBtn) this.pinBtn.title = hint;
	}

	private scrollHistoryToBottom(): void {
		this.historyEl.scrollTop = this.historyEl.scrollHeight;
	}
}

/** 通用确认弹窗：定位不到段落时问用户是否追加到文末，也用于丢弃对话确认 */
export class ConfirmModal extends Modal {
	/** 当前打开的确认弹窗集合：面板关闭时清理残留（busy 写入中除外） */
	private static openModals = new Set<ConfirmModal>();

	static closeResidual(): void {
		for (const m of [...ConfirmModal.openModals]) {
			if (!m.busy) m.close();
		}
	}
	private message: string;
	/** 确认回调：返回 true 才关闭本弹窗；返回 false 保留弹窗可重试 */
	private onConfirm: () => boolean | Promise<boolean>;
	private confirmText: string;
	private cancelText: string;
	private onCancel?: () => void;
	private settled = false;
	/** 异步确认写入中：Esc/遮罩不许关闭，避免误报未写入导致重复追加 */
	private busy = false;

	constructor(
		app: App,
		message: string,
		onConfirm: () => boolean | Promise<boolean>,
		opts?: { confirmText?: string; cancelText?: string; onCancel?: () => void }
	) {
		super(app);
		this.message = message;
		this.onConfirm = onConfirm;
		this.confirmText = opts?.confirmText ?? t("confirmAppendBtn");
		this.cancelText = opts?.cancelText ?? t("confirmCancelNoWrite");
		this.onCancel = opts?.onCancel;
	}

	onOpen(): void {
		ConfirmModal.openModals.add(this);
		this.titleEl.setText("GlossNote");
		this.contentEl.createEl("p", { text: this.message });
		const row = this.contentEl.createDiv({ cls: "glossnote-btn-row" });
		const yes = row.createEl("button", { cls: "mod-cta", text: this.confirmText, attr: { type: "button" } });
		const no = row.createEl("button", { text: this.cancelText, attr: { type: "button" } });
		yes.addEventListener("click", () => {
			if (this.busy) return;
			this.busy = true;
			yes.disabled = true;
			no.disabled = true;
			void (async () => {
				let ok = false;
				try {
					ok = await this.onConfirm();
				} catch {
					ok = false;
				}
				this.busy = false;
				if (ok) {
					this.settled = true;
					this.close();
				} else {
					yes.disabled = false;
					no.disabled = false;
				}
			})();
		});
		no.addEventListener("click", () => this.close());
		// 默认聚焦安全按钮：误按 Enter/Space 不丢弃问答/不追加
		no.focus();
	}

	close(): void {
		if (this.busy) return; // 写入中不响应 Esc/遮罩/取消
		super.close();
	}

	onClose(): void {
		ConfirmModal.openModals.delete(this);
		this.contentEl.empty();
		// 点取消 / Esc / 点遮罩都算取消，通知调用方（问答保留在面板里）
		if (!this.settled) this.onCancel?.();
	}
}

/**
 * diff 预览弹窗（0.6.1）：改动区 ±2 行上下文，- 删除 / + 加入 / 空格上下文，
 * 确认才写、取消不写。默认聚焦取消按钮，误按 Enter 不落笔；
 * 写入中 Esc/遮罩不关，避免误报未写入。
 */
export class DiffPreviewModal extends Modal {
	private static openModals = new Set<DiffPreviewModal>();

	static closeResidual(): void {
		for (const m of [...DiffPreviewModal.openModals]) {
			if (!m.busy) m.close();
		}
	}
	private plan: ApplyPlan;
	private heading: string;
	private onConfirm: () => Promise<boolean>;
	private onCancel?: () => void;
	private onCloseCb?: () => void;
	private settled = false;
	private busy = false;

	constructor(
		app: App,
		plan: ApplyPlan,
		heading: string,
		onConfirm: () => Promise<boolean>,
		opts?: { onCancel?: () => void; onClose?: () => void }
	) {
		super(app);
		this.plan = plan;
		this.heading = heading;
		this.onConfirm = onConfirm;
		this.onCancel = opts?.onCancel;
		this.onCloseCb = opts?.onClose;
	}

	onOpen(): void {
		DiffPreviewModal.openModals.add(this);
		this.titleEl.setText(this.heading);
		this.contentEl.createEl("p", {
			cls: "glossnote-diff-hint",
			text: t("diffHint"),
		});
		const diffEl = this.contentEl.createDiv({ cls: "glossnote-diff" });
		for (const line of this.plan.diff) {
			const prefix =
				line.type === "remove" ? "- " : line.type === "add" ? "+ " : "  ";
			diffEl.createDiv({
				cls: `glossnote-diff-line glossnote-diff-${line.type}`,
				text: prefix + line.text,
			});
		}
		const row = this.contentEl.createDiv({ cls: "glossnote-btn-row" });
		const yes = row.createEl("button", {
			cls: "mod-cta",
			text: t("diffConfirmBtn"),
			attr: { type: "button" },
		});
		const no = row.createEl("button", {
			text: t("diffCancelBtn"),
			attr: { type: "button" },
		});
		yes.addEventListener("click", () => {
			if (this.busy) return;
			this.busy = true;
			yes.disabled = true;
			no.disabled = true;
			void (async () => {
				let ok = false;
				try {
					ok = await this.onConfirm();
				} catch {
					ok = false;
				}
				this.busy = false;
				if (ok) {
					this.settled = true;
					this.close();
				} else {
					yes.disabled = false;
					no.disabled = false;
				}
			})();
		});
		no.addEventListener("click", () => this.close());
		no.focus(); // 默认聚焦安全按钮
	}

	close(): void {
		if (this.busy) return;
		super.close();
	}

	onClose(): void {
		DiffPreviewModal.openModals.delete(this);
		this.contentEl.empty();
		if (!this.settled) this.onCancel?.();
		this.onCloseCb?.();
	}
}
