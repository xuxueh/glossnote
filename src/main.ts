// GlossNote 主入口：划词浮动按钮、快捷键命令、上下文捕获、可拖动浮动小窗提问面板、把问答钉回原文。
import {
	MarkdownView,
	Modal,
	moment,
	Notice,
	Plugin,
	Setting,
	TFile,
	TFolder,
	type FileView,
} from "obsidian";
import {
	GlossNoteSettingTab,
	makeDefaultProfileFields,
	makeDefaultSettings,
} from "./settings";
import {
	resolveLocale,
	sanitizeLocaleSetting,
	setLocale,
	t,
	type Locale,
	type LocaleSetting,
} from "./i18n";
import {
	migratePersistedData,
	type GlossNoteSettings,
} from "./profiles";
import {
	prepareProfilesForPersist,
	resolveProfileSecrets,
	type SecretStore,
} from "./secrets";
import { ASK_VIEW_TYPE, AskPanel, ConfirmModal } from "./view";
import {
	clampFloatingRect,
	FLOAT_DEFAULT_HEIGHT,
	FLOAT_DEFAULT_WIDTH,
	defaultFloatingRect,
	dragFloatingRect,
	placeNearSelection,
	RESIZE_DIRECTIONS,
	resizeFloatingRectDir,
	type ResizeDirection,
	type FloatingPanelState,
	type FloatingRect,
} from "./float";
import {
	makeUndoSnapshot,
	planApply,
	planUndo,
	type ApplyMode,
	type ApplyPlan,
	type PlanResult,
	type UndoSnapshot,
} from "./apply";
import {
	buildAnkiCsv,
	collectFlashcards,
	sanitizeFlashcardExportPath,
} from "./flashcards";
import {
	calloutBlockAt,
	describePinPosition,
	formatCallout,
	headingPath,
	insertAtPosition,
	isLegacyAiCalloutTitleText,
	locateSelectionLine,
	mergePersistedData,
	normalizeEol,
	isPdfPath,
	makePdfContext,
	moveCalloutBlock,
	paragraphAt,
	parsePageNumber,
	parsePdfCitation,
	pdfCitation,
	parseCallout,
	type PersistedSession,
	type PinAnchor,
	type PinPosition,
	type PinResult,
	type SelectionContext,
	type Turn,
} from "./utils";

export default class GlossNotePlugin extends Plugin {
	settings: GlossNoteSettings = makeDefaultSettings();
	/** 当前界面语言（settings.language 解析后；auto 跟随 Obsidian） */
	locale: Locale = "en";
	/** 持久化的提问会话（data.json 独立 session 键）；null = 无可恢复对话 */
	persistedSession: PersistedSession | null = null;
	/** 持久化的浮窗位置/大小/最小化（data.json 独立 panel 键） */
	panelState: FloatingPanelState | null = null;
	/** 最近一次提问错误（设置页复制诊断信息用，不落盘） */
	lastError: string | null = null;
	/**
	 * data.json 串行写队列：设置保存与会话保存都走这里，
	 * 快照在真正执行写入时才从内存最新状态组装——
	 * 两边并发保存也不会互相覆盖（API Key / 会话都不丢）。
	 */
	private writeQueue: Promise<void> = Promise.resolve();
	private floatBtn: HTMLButtonElement | null = null;
	/** 浮动「+上下文」按钮（0.6.3）：面板打开且首轮未发送时与「问 AI」并排 */
	private floatAddBtn: HTMLButtonElement | null = null;
	/**
	 * 浮动按钮当前绑定的选区来源（点击时用它，不猜 active view）：
	 * Markdown 视图，或 PDF 视图里捕获的选区（文件+页码+文本，0.6.2）。
	 */
	private floatTarget:
		| { kind: "markdown"; view: MarkdownView }
		| { kind: "pdf"; file: TFile; page: number | null; text: string; doc: Document }
		| null = null;
	/** 每窗口选区监听：AbortController 注销 + 各自的防抖 timer，关窗即清理不泄漏 */
	private docListeners = new Map<
		Document,
		{ controller: AbortController; timer: number | null }
	>();
	/** 浮动小窗外壳与内容面板（单例，点空白不消失，主动关闭才销毁） */
	private floatPanelEl: HTMLElement | null = null;
	private askPanel: AskPanel | null = null;
	private panelRect: FloatingRect | null = null;
	private panelMinimized = false;
	/** 载入进行中时排队的最新请求（单槽，只保留最新）：新选区或续问已钉回批注 */
	private pendingCtx:
		| { view: AskPanel; kind: "selection"; ctx: SelectionContext }
		| { view: AskPanel; kind: "continued"; ctx: SelectionContext; turns: Turn[] }
		| null = null;
	private applyingCtx = false;
	/** 闪卡导出进行中（防命令/设置按钮连点并发写同一 CSV） */
	private exportingFlashcards = false;
	/**
	 * 答案写回正文的撤销栈（0.6.1，仅内存、不落盘）：每次成功写入压一条
	 * 快照（写入前全文+区间+写入后全文），撤销时全文比对、改过就警告不恢复。
	 * ctxBefore 是写入前的选区上下文，撤销成功后还给面板，锚点不失效。
	 */
	private undoStack: {
		snapshot: UndoSnapshot;
		ctxBefore: SelectionContext;
		ctxAfter: SelectionContext;
	}[] =
		[];
	/** 答案写回/撤销进行中（防连点并发写同一笔记） */
	private applyingAnswer = false;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new GlossNoteSettingTab(this.app, this));

		// 提问面板：可拖动浮动小窗（0.4.0，替代右侧边栏），点空白处/切换笔记
		// 不会消失，Esc/最小化只收起，主动关闭或划新选区确认替换才结束对话。
		// 升级残留的旧侧边栏 leaf 清掉（会话在 data.json，浮窗打开即恢复）。
		this.app.workspace.onLayoutReady(() => {
			for (const leaf of this.app.workspace.getLeavesOfType(ASK_VIEW_TYPE)) {
				leaf.detach();
			}
		});
		this.addRibbonIcon("sparkles", t("ribbonTooltip"), () => {
			void this.activateAskPanel();
		});
		this.addCommand({
			id: "open-ask-panel",
			name: t("cmdOpenPanel"),
			callback: () => {
				void this.activateAskPanel();
			},
		});

		// 命令：编辑/阅读模式与 PDF 视图都能用（checkCallback 判断当前是否有选区）
		this.addCommand({
			id: "ask-selection",
			name: t("cmdAskSelection"),
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (view?.file && this.currentSelectionText(view)) {
					if (!checking) void this.openAsk(view);
					return true;
				}
				// PDF 视图：无公开选区 API，DOM 选区落在 PDF 页容器里才算
				const pdf = this.currentPdfSelection();
				if (!pdf) return false;
				if (!checking) {
					void this.openAskPdf(pdf.file, pdf.page, pdf.text, pdf.doc);
				}
				return true;
			},
		});

		// 命令：把选中文本加入上下文（0.6.3）——面板打开时多片段拼上下文，
		// Markdown/PDF 选区都行；面板没开时不出现（先划词问 AI 开面板）。
		this.addCommand({
			id: "add-selection-to-context",
			name: t("cmdAddFragment"),
			checkCallback: (checking) => {
				if (!this.askPanel) return false;
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (view?.file && this.currentSelectionText(view)) {
					if (!checking) void this.addSelectionToContext(view);
					return true;
				}
				const pdf = this.currentPdfSelection();
				if (!pdf) return false;
				if (!checking) void this.addPdfToContext(pdf.file, pdf.page, pdf.text);
				return true;
			},
		});

		// 命令：PDF 兜底（0.6.2）——划词不可用时粘贴文本 + 手填页码提问；
		// 当前在 PDF 视图且有选区时预填选区/页码，可改。
		this.addCommand({
			id: "ask-pdf-text",
			name: t("cmdAskPdf"),
			callback: () => {
				const pdf = this.currentPdfSelection();
				const active = this.app.workspace.getActiveFile();
				new PdfAskModal(
					this.app,
					{
						pdfPath:
							pdf?.file.path ??
							(active && isPdfPath(active.path) ? active.path : ""),
						page: pdf?.page ?? null,
						text: pdf?.text ?? "",
					},
					(pdfPath, page, text) => {
						const file = this.app.vault.getFileByPath(pdfPath);
						if (!file || !isPdfPath(file.path)) {
							new Notice(t("noticePdfNotFound", { path: pdfPath }));
							return false;
						}
						void this.openAskPdf(file, page, text, activeDocument);
						return true;
					},
					// 面板打开时弹窗多一个「加入上下文」（0.6.3，扫描件粘贴片段）
					this.askPanel
						? (pdfPath, page, text) => {
								const file = this.app.vault.getFileByPath(pdfPath);
								if (!file || !isPdfPath(file.path)) {
									new Notice(t("noticePdfNotFound", { path: pdfPath }));
									return false;
								}
								void this.addPdfToContext(file, page, text);
								return true;
							}
						: undefined
				).open();
			},
		});

		// 命令：把光标所在的批注块上移/下移一段（编辑模式）
		this.addCommand({
			id: "move-annotation-up",
			name: t("cmdMoveUp"),
			editorCallback: (editor) => this.moveAnnotation(editor, -1),
		});
		this.addCommand({
			id: "move-annotation-down",
			name: t("cmdMoveDown"),
			editorCallback: (editor) => this.moveAnnotation(editor, 1),
		});

		// 命令：继续追问光标所在的已钉回批注（编辑模式；阅读模式用批注标题上的「续问」按钮）
		this.addCommand({
			id: "continue-annotation",
			name: t("cmdContinue"),
			editorCallback: (editor, ctx) => {
				const filePath = ctx.file?.path;
				if (!filePath) {
					new Notice(t("noticeNoNoteFile"));
					return;
				}
				void this.continueFromCallout(filePath, editor.getCursor().line);
			},
		});

		// 命令：撤销上一次答案写入正文（0.6.1；面板里也有「撤销写入」按钮）
		this.addCommand({
			id: "undo-answer-apply",
			name: t("cmdUndoApply"),
			callback: () => {
				void this.undoLastApply();
			},
		});

		// 命令：批注导出 Anki 闪卡 CSV（整个仓库 / 当前笔记，0.6.0）
		this.addCommand({
			id: "export-flashcards-vault",
			name: t("cmdExportFlashcardsVault"),
			callback: () => {
				void this.exportFlashcards("vault");
			},
		});
		this.addCommand({
			id: "export-flashcards-current",
			name: t("cmdExportFlashcardsCurrent"),
			callback: () => {
				void this.exportFlashcards("current");
			},
		});

		// 阅读模式：给 AI 批注标题加小小的 ↑ ↓ 按钮，点一下挪一段
		this.registerMarkdownPostProcessor((el, ctx) => {
			el.querySelectorAll<HTMLElement>('.callout[data-callout="glossnote"], .callout[data-callout="ai"]').forEach(
				(calloutEl) => {
					// 旧版 [!ai] 只认带本插件标题格式的，通用 [!ai] 不碰
					if (
						calloutEl.dataset.callout === "ai" &&
						!isLegacyAiCalloutTitleText(
							calloutEl.querySelector(":scope > .callout-title")?.textContent ?? ""
						)
					)
						return;
					// 只给顶层批注挂按钮：嵌套在引用/列表/外层 Callout 里的批注
					// 拿到的 section 行号是外层块的，点了会误动外层或误报边界
					if (calloutEl.parentElement?.closest(".callout, blockquote, li")) return;
					const titleEl =
						calloutEl.querySelector(":scope > .callout-title") ??
						calloutEl.querySelector(".callout-title");
					if (!titleEl || titleEl.querySelector(".glossnote-move-btn")) return;
					const info = ctx.getSectionInfo(el);
					if (!info) return;
					for (const [label, dir] of [["↑", -1], ["↓", 1]] as const) {
						const btn = el.ownerDocument.createElement("button");
						btn.className = "glossnote-move-btn";
						btn.type = "button";
						btn.textContent = label;
						btn.title = dir === -1 ? t("cmdMoveUp") : t("cmdMoveDown");
						btn.setAttribute("aria-label", btn.title);
						btn.addEventListener("click", (e) => {
							e.preventDefault();
							e.stopPropagation(); // 别触发 Callout 折叠
							void this.moveAnnotationInFile(ctx.sourcePath, info.lineStart, dir);
						});
						titleEl.appendChild(btn);
					}
					// 继续追问：解析这段批注的问答，载入面板接着聊
					const contBtn = el.ownerDocument.createElement("button");
					contBtn.className = "glossnote-move-btn glossnote-continue-btn";
					contBtn.type = "button";
					contBtn.textContent = t("continueBtn");
					contBtn.title = t("continueTitle");
					contBtn.setAttribute("aria-label", contBtn.title);
					contBtn.addEventListener("click", (e) => {
						e.preventDefault();
						e.stopPropagation();
						void this.continueFromCallout(ctx.sourcePath, info.lineStart);
					});
					titleEl.appendChild(contBtn);
				}
			);
		});

		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				// 面板没开时持久化会话的路径也要跟随，重启恢复后钉回不失效
				const psCtx = this.persistedSession?.ctx;
				const psFragments = this.persistedSession?.fragments;
				const fragmentsRenamed = psFragments?.some(
					(f) => f.filePath === oldPath || f.pdfSource?.pdfPath === oldPath
				);
				if (
					psCtx &&
					(psCtx.filePath === oldPath ||
						psCtx.pdfSource?.pdfPath === oldPath ||
						fragmentsRenamed)
				) {
					this.persistedSession = {
						...this.persistedSession!,
						...(fragmentsRenamed && psFragments
							? {
									fragments: psFragments.map((f) => ({
										...f,
										filePath: f.filePath === oldPath ? file.path : f.filePath,
										...(f.pdfSource?.pdfPath === oldPath
											? { pdfSource: { ...f.pdfSource, pdfPath: file.path } }
											: {}),
									})),
								}
							: {}),
						ctx: {
							...psCtx,
							// PDF 改名只跟随来源路径；伴随笔记没跟着改名，
							// filePath 保持原伴随笔记，不另建新笔记
							filePath: psCtx.filePath === oldPath ? file.path : psCtx.filePath,
							...(psCtx.pdfSource?.pdfPath === oldPath
								? { pdfSource: { ...psCtx.pdfSource, pdfPath: file.path } }
								: {}),
						},
					};
					void this.saveSession(this.persistedSession);
				}
				// 撤销快照的路径跟随重命名，改名后仍能撤销那次写入
				for (const entry of this.undoStack) {
					if (entry.snapshot.filePath === oldPath) {
						entry.snapshot = { ...entry.snapshot, filePath: file.path };
						entry.ctxBefore = { ...entry.ctxBefore, filePath: file.path };
						entry.ctxAfter = { ...entry.ctxAfter, filePath: file.path };
					}
				}
				this.askPanel?.onFileRenamed(oldPath, file.path);
			})
		);
		this.createFloatButton();
		this.registerSelectionListeners();
	}

	onunload(): void {
		// 销毁浮窗（落盘会话+位置、断流、清 DOM），不留残留元素/监听
		this.destroyFloatPanel();
		this.floatBtn?.remove();
		this.floatBtn = null;
		this.floatAddBtn?.remove();
		this.floatAddBtn = null;
		this.floatTarget = null;
		for (const doc of [...this.docListeners.keys()]) this.unregisterDocListeners(doc);
	}

	/** Obsidian 当前语言（moment.locale()）；取不到返回 null，resolveLocale 回退英文 */
	private obsidianLocale(): string | null {
		try {
			return typeof moment?.locale === "function" ? moment.locale() : null;
		} catch {
			return null;
		}
	}

	/** 按 settings.language 刷新当前语言并同步 i18n 全局（UI 字符串即时生效） */
	private refreshLocale(): void {
		this.locale = resolveLocale(this.settings.language, this.obsidianLocale());
		setLocale(this.locale);
		if (this.floatBtn) this.floatBtn.textContent = t("askAi");
		if (this.floatAddBtn) {
			this.floatAddBtn.textContent = t("addFragmentBtn");
			this.floatAddBtn.title = t("addFragmentTitle");
		}
	}

	/** 设置页切换语言：落盘 + 立即刷新（命令名/已打开小窗重开/重载后生效） */
	async setLanguage(language: LocaleSetting): Promise<void> {
		this.settings = { ...this.settings, language };
		this.refreshLocale();
		await this.saveSettings();
	}

	async loadSettings(): Promise<void> {
		// data.json = 多模型配置（profiles + activeProfileId + language）+ 独立 session/panel 键；
		// 旧版（≤0.3.1）扁平字段自动迁移成一套配置，API Key 与 session 原样保留。
		const raw: unknown = await this.loadData();
		// 先窥 language 定语言，迁移回退的默认名/默认提示词才跟随该语言
		const language =
			raw !== null && typeof raw === "object" && !Array.isArray(raw)
				? sanitizeLocaleSetting((raw as Record<string, unknown>).language)
				: "auto";
		const locale = resolveLocale(language, this.obsidianLocale());
		const { settings, session, panel, migrated } = migratePersistedData(
			raw,
			makeDefaultProfileFields(locale),
			locale
		);
		this.settings = settings;
		// API Key → SecretStorage（0.6.6）：明文迁入本机加密存储并在
		// 落盘时清掉 data.json 明文；旧版 Obsidian 无此 API 则明文回退。
		const resolved = resolveProfileSecrets(
			this.settings.profiles,
			this.secretStore()
		);
		this.settings = { ...this.settings, profiles: resolved.profiles };
		if (resolved.failed > 0) {
			new Notice(t("noticeSecretMigrationFailed"));
		}
		this.refreshLocale();
		this.persistedSession = session;
		this.panelState = panel;
		if (migrated || resolved.needsPersist) {
			// 迁移/修复结果立刻落盘（设置+会话合并写，互不覆盖）：
			// 旧扁平字段（含残留 Key）从文件里清掉，之后只认新形状。
			// 写失败不阻塞启用，内存里已是迁移后状态，下次保存会再写。
			try {
				await this.enqueuePersist();
			} catch {
				new Notice(t("noticeMigrationWriteFailed"));
			}
		}
	}

	async saveSettings(): Promise<void> {
		await this.enqueuePersist();
	}

	/** 保存/丢弃持久化会话（null = 丢弃）；与设置保存共用串行队列，互不覆盖 */
	async saveSession(session: PersistedSession | null): Promise<void> {
		this.persistedSession = session;
		await this.enqueuePersist();
	}

	/** 保存浮窗位置/大小/最小化；与设置/会话共用串行队列，互不覆盖 */
	async savePanelState(state: FloatingPanelState | null): Promise<void> {
		this.panelState = state;
		await this.enqueuePersist();
	}

	/** Obsidian 1.11.4+ 的 SecretStorage；旧版没有则 null（明文回退） */
	private secretStore(): SecretStore | null {
		const store = (this.app as { secretStorage?: SecretStore }).secretStorage;
		return store &&
			typeof store.getSecret === "function" &&
			typeof store.setSecret === "function"
			? store
			: null;
	}

	/** 删除配置时清掉它在 SecretStorage 里的 Key，不留孤儿 secret */
	clearProfileSecret(secretId: string | undefined): void {
		const store = this.secretStore();
		if (!store || !secretId) return;
		try {
			if (store.getSecret(secretId)) store.setSecret(secretId, "");
		} catch {
			// 清理失败不阻塞删除；孤儿 secret 不会被任何配置引用
		}
	}

	private enqueuePersist(): Promise<void> {
		const task = this.writeQueue.then(async () => {
			// 执行时才组装快照：排队期间设置/会话再变，写的也是最新合并结果，
			// 旧快照永远不会盖掉新状态（代次安全）。
			// Key 先同步进 SecretStorage（写+读回核对），落盘版只留
			// secretId；同步失败的 Key 明文落盘，绝不丢。
			const prepared = prepareProfilesForPersist(
				this.settings.profiles,
				this.secretStore()
			);
			this.settings = { ...this.settings, profiles: prepared.profiles };
			await this.saveData(
				mergePersistedData(
					{ ...this.settings, profiles: prepared.forDisk },
					this.persistedSession,
					this.panelState
				)
			);
		});
		// 单次写失败不堵死队列；失败仍向本次调用方抛出
		this.writeQueue = task.catch(() => undefined);
		return task;
	}

	// ---------- 浮动按钮 ----------

	private createFloatButton(): void {
		const btn = activeDocument.createElement("button");
		btn.className = "glossnote-float-btn";
		btn.textContent = t("askAi");
		btn.addClass("glossnote-hidden");
		// mousedown 时阻止默认行为，保住选区不被点击清掉
		btn.addEventListener("mousedown", (e) => e.preventDefault());
		btn.addEventListener("click", () => {
			const target = this.floatTarget;
			this.hideFloatButton();
			if (!target) return;
			if (target.kind === "markdown") void this.openAsk(target.view);
			else void this.openAskPdf(target.file, target.page, target.text, target.doc);
		});
		activeDocument.body.appendChild(btn);
		this.floatBtn = btn;
		// 「+上下文」：面板打开且首轮未发送时与「问 AI」并排出现（0.6.3），
		// 点它把这处选区加入片段列表，不换对话。
		const addBtn = activeDocument.createElement("button");
		addBtn.className = "glossnote-float-btn glossnote-float-add-btn";
		addBtn.textContent = t("addFragmentBtn");
		addBtn.title = t("addFragmentTitle");
		addBtn.addClass("glossnote-hidden");
		addBtn.addEventListener("mousedown", (e) => e.preventDefault());
		addBtn.addEventListener("click", () => {
			const target = this.floatTarget;
			this.hideFloatButton();
			if (!target) return;
			if (target.kind === "markdown") void this.addSelectionToContext(target.view);
			else void this.addPdfToContext(target.file, target.page, target.text);
		});
		activeDocument.body.appendChild(addBtn);
		this.floatAddBtn = addBtn;
	}

	private registerSelectionListeners(): void {
		// 已存在的窗口（含插件启用前打开的弹出窗口）也要注册，不只等 window-open
		const docs = new Set<Document>([activeDocument]);
		this.app.workspace.iterateAllLeaves((leaf) => {
			docs.add(leaf.view.containerEl.ownerDocument);
		});
		for (const doc of docs) this.registerDocListeners(doc);
		this.registerEvent(
			this.app.workspace.on("window-open", (win) => {
				this.registerDocListeners(win.doc);
			})
		);
		this.registerEvent(
			this.app.workspace.on("window-close", (win) => {
				// 浮窗在被关的弹出窗口里：迁回主窗口，别随窗口一起消失
				if (this.floatPanelEl?.ownerDocument === win.doc) {
					document.body.appendChild(this.floatPanelEl);
					if (this.panelRect) {
						this.panelRect = clampFloatingRect(this.panelRect, {
							width: window.innerWidth,
							height: window.innerHeight,
						});
						this.applyPanelRect();
					}
				}
				this.unregisterDocListeners(win.doc);
			})
		);
	}

	private registerDocListeners(doc: Document): void {
		if (this.docListeners.has(doc)) return;
		const controller = new AbortController();
		const entry: { controller: AbortController; timer: number | null } = {
			controller,
			timer: null,
		};
		this.docListeners.set(doc, entry);
		const win = doc.defaultView ?? window;
		const opts = { signal: controller.signal };
		doc.addEventListener(
			"selectionchange",
			() => {
				// timer 在产生事件的窗口创建/清理，不跨窗口清错表
				if (entry.timer !== null) win.clearTimeout(entry.timer);
				entry.timer = win.setTimeout(() => {
					entry.timer = null;
					this.updateFloatButton(doc);
				}, 150);
			},
			opts
		);
		win.addEventListener(
			"resize",
			() => {
				// 窗口变小后浮窗夹回视口，标题栏始终可达
				if (this.floatPanelEl?.ownerDocument === doc && this.panelRect) {
					this.panelRect = clampFloatingRect(this.panelRect, {
						width: win.innerWidth,
						height: win.innerHeight,
					});
					this.applyPanelRect();
				}
			},
			opts
		);
		doc.addEventListener("scroll", () => this.hideFloatButton(), {
			...opts,
			capture: true,
		});
		doc.addEventListener(
			"mousedown",
			(e) => {
				if (
					this.floatBtn &&
					e.target !== this.floatBtn &&
					e.target !== this.floatAddBtn
				)
					this.hideFloatButton();
			},
			opts
		);
	}

	private unregisterDocListeners(doc: Document): void {
		const entry = this.docListeners.get(doc);
		if (!entry) return;
		if (entry.timer !== null) (doc.defaultView ?? window).clearTimeout(entry.timer);
		entry.controller.abort(); // 注销该窗口全部监听，Document 可被 GC
		this.docListeners.delete(doc);
		if (this.floatBtn?.ownerDocument === doc) this.hideFloatButton();
	}

	private updateFloatButton(doc: Document): void {
		const sel = doc.defaultView?.getSelection();
		if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
			this.hideFloatButton();
			return;
		}
		const text = sel.toString().trim();
		const anchor = sel.anchorNode;
		if (text === "" || !anchor) {
			this.hideFloatButton();
			return;
		}
		const rect = sel.getRangeAt(0).getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) {
			this.hideFloatButton();
			return;
		}
		// PDF 优先于 Markdown：笔记里嵌入的 PDF 选区锚点也在 Markdown
		// 视图里，但嵌入 PDF 的文件路径从 DOM 拿不到（见 currentPdfSelection
		// 只认 PDF 文件视图），嵌入场景会自然落到 Markdown 分支。
		const pdf = this.pdfSelectionIn(doc, anchor, text);
		if (pdf) {
			this.floatTarget = { kind: "pdf", ...pdf, doc };
			this.showFloatButton(doc, rect);
			return;
		}
		// 只认产生选区事件的窗口里的 Markdown 视图，不读全局 active view；
		// 双分屏看选区锚点落在谁里面，不能取最后一个视图。
		const found: MarkdownView[] = [];
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (
				leaf.view instanceof MarkdownView &&
				leaf.view.containerEl.ownerDocument === doc
			) {
				found.push(leaf.view);
			}
		});
		const view = found.find((v) => v.containerEl.contains(anchor)) ?? null;
		if (!view || !view.file) {
			this.hideFloatButton();
			return;
		}
		this.floatTarget = { kind: "markdown", view };
		this.showFloatButton(doc, rect);
	}

	/** 把浮动按钮贴到选区右上方显示（Markdown/PDF 共用） */
	private showFloatButton(doc: Document, rect: DOMRect): void {
		if (!this.floatBtn) return;
		if (this.floatBtn.ownerDocument !== doc) doc.body.appendChild(this.floatBtn);
		this.floatBtn.removeClass("glossnote-hidden");
		const showAdd = !!this.floatAddBtn && !!this.askPanel?.canAddFragments();
		const x = Math.min(
			rect.right + 6,
			doc.defaultView!.innerWidth - (showAdd ? 190 : 90)
		);
		const y = Math.max(rect.top - 34, 6);
		this.floatBtn.style.left = `${x}px`;
		this.floatBtn.style.top = `${y}px`;
		if (this.floatAddBtn) {
			if (showAdd) {
				if (this.floatAddBtn.ownerDocument !== doc)
					doc.body.appendChild(this.floatAddBtn);
				this.floatAddBtn.removeClass("glossnote-hidden");
				this.floatAddBtn.style.left = `${x + this.floatBtn.offsetWidth + 6}px`;
				this.floatAddBtn.style.top = `${y}px`;
			} else {
				this.floatAddBtn.addClass("glossnote-hidden");
			}
		}
	}

	/**
	 * DOM 选区是不是落在某个 PDF 文件视图里（0.6.2）。
	 * 官方 API 没有 PDF view 类/选区/页码接口（obsidian.d.ts 只有
	 * loadPdfJs），只能靠内置 PDF.js viewer 的 DOM：选区锚点祖先
	 * `.page[data-page-number]` 给页码，leaf 的 file 给 PDF 路径。
	 * 这是非公开 DOM 结构，未来 Obsidian 改版可能失效——失效时这里
	 * 返回 null，浮动按钮不出现，用户走命令面板的粘贴兜底，
	 * 不会误报页码。跨页选区取锚点（起始）页。
	 */
	private pdfSelectionIn(
		doc: Document,
		anchor: Node,
		text: string
	): { file: TFile; page: number | null; text: string } | null {
		const anchorEl =
			anchor.nodeType === Node.ELEMENT_NODE
				? (anchor as Element)
				: anchor.parentElement;
		const pageEl = anchorEl?.closest(".page[data-page-number]");
		if (!pageEl) return null;
		let file: TFile | null = null;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (file) return;
			const view = leaf.view as FileView;
			if (
				view.containerEl.ownerDocument === doc &&
				view.containerEl.contains(anchor) &&
				view.file &&
				isPdfPath(view.file.path)
			) {
				file = view.file;
			}
		});
		if (!file) return null;
		return {
			file,
			page: parsePageNumber(pageEl.getAttribute("data-page-number")),
			text,
		};
	}

	/** 当前窗口（activeDocument）的 PDF 选区，命令 checkCallback/兜底预填用 */
	private currentPdfSelection(): {
		file: TFile;
		page: number | null;
		text: string;
		doc: Document;
	} | null {
		// 选区可能在弹出窗口：逐窗口查各自的 selection，锚点定文件
		const docs = new Set<Document>([activeDocument]);
		this.app.workspace.iterateAllLeaves((leaf) => {
			docs.add(leaf.view.containerEl.ownerDocument);
		});
		for (const doc of docs) {
			const sel = doc.defaultView?.getSelection();
			if (!sel || sel.isCollapsed || !sel.anchorNode) continue;
			const text = sel.toString().trim();
			if (text === "") continue;
			const pdf = this.pdfSelectionIn(doc, sel.anchorNode, text);
			if (pdf) return { ...pdf, doc };
		}
		return null;
	}

	/** PDF 划词提问：组装带文件+页码来源的上下文打开面板 */
	private async openAskPdf(
		file: TFile,
		page: number | null,
		text: string,
		doc: Document
	): Promise<void> {
		const trimmed = text.trim();
		if (!trimmed) {
			new Notice(t("noticeSelectFirst"));
			return;
		}
		const sel = doc.defaultView?.getSelection();
		let anchor: { left: number; top: number; bottom: number } | undefined;
		if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
			const rect = sel.getRangeAt(0).getBoundingClientRect();
			if (rect.width !== 0 || rect.height !== 0) {
				anchor = { left: rect.left, top: rect.top, bottom: rect.bottom };
			}
		}
		await this.activateAskPanel(
			makePdfContext(trimmed, file.path, page),
			doc,
			undefined,
			anchor
		);
	}

	private hideFloatButton(): void {
		this.floatBtn?.addClass("glossnote-hidden");
		this.floatAddBtn?.addClass("glossnote-hidden");
		this.floatTarget = null;
	}

	/**
	 * 把 Markdown 选区加入面板上下文片段（0.6.3）：捕获与划词提问同一套
	 * （段落+标题路径），面板最小化时先展开，用户要看见 chip 落进去。
	 */
	private async addSelectionToContext(view: MarkdownView): Promise<void> {
		if (!this.askPanel) return;
		let ctx: SelectionContext | null;
		try {
			ctx = await this.captureContext(view);
		} catch (e) {
			new Notice(
				t("noticeReadNoteFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
			return;
		}
		if (!ctx) {
			new Notice(t("noticeSelectFirst"));
			return;
		}
		if (this.panelMinimized) this.toggleMinimized(false);
		await this.askPanel.addFragmentSelection(ctx);
	}

	/** 把 PDF 选区加入面板上下文片段（带文件+页码来源） */
	private async addPdfToContext(
		file: TFile,
		page: number | null,
		text: string
	): Promise<void> {
		if (!this.askPanel) return;
		const trimmed = text.trim();
		if (!trimmed) {
			new Notice(t("noticeSelectFirst"));
			return;
		}
		if (this.panelMinimized) this.toggleMinimized(false);
		await this.askPanel.addFragmentSelection(
			makePdfContext(trimmed, file.path, page)
		);
	}

	// ---------- 上下文捕获 ----------

	/** 当前选区文本：编辑模式从 Editor 读，阅读模式从 DOM 选区读 */
	private currentSelectionText(view: MarkdownView): string {
		if (view.getMode() === "source") {
			return view.editor.getSelection().trim();
		}
		return view.containerEl.win.getSelection()?.toString().trim() ?? "";
	}

	private async openAsk(view: MarkdownView): Promise<void> {
		// 先抓选区矩形（浮窗首次打开贴选区放），捕获上下文后选区可能已变
		const anchor = this.selectionAnchor(view);
		let ctx: SelectionContext | null;
		try {
			ctx = await this.captureContext(view);
		} catch (e) {
			new Notice(
				t("noticeReadNoteFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
			return;
		}
		if (!ctx) {
			new Notice(t("noticeSelectFirst"));
			return;
		}
		await this.activateAskPanel(ctx, view.containerEl.ownerDocument, undefined, anchor);
	}

	/** 当前 DOM 选区矩形（编辑/阅读模式都有）；无选区返回 undefined */
	private selectionAnchor(
		view: MarkdownView
	): { left: number; top: number; bottom: number } | undefined {
		const sel = view.containerEl.win.getSelection();
		if (!sel || sel.isCollapsed || sel.rangeCount === 0) return undefined;
		const rect = sel.getRangeAt(0).getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) return undefined;
		return { left: rect.left, top: rect.top, bottom: rect.bottom };
	}

	/**
	 * 打开/激活浮动小窗（常驻，点空白处不消失）。
	 * 带选区：载入新上下文开始新对话（有未钉回问答时面板内先确认）；
	 * 不带选区：只把已有小窗亮出来（最小化则展开），对话原样保留。
	 */
	private async activateAskPanel(
		ctx?: SelectionContext,
		sourceDoc: Document = activeDocument,
		continuedTurns?: Turn[],
		anchor?: { left: number; top: number; bottom: number }
	): Promise<void> {
		try {
			const panel = this.ensureFloatPanel(sourceDoc, anchor, ctx !== undefined);
			if (ctx && continuedTurns) {
				this.queueContext({ view: panel, kind: "continued", ctx, turns: continuedTurns });
			} else if (ctx) {
				this.queueContext({ view: panel, kind: "selection", ctx });
			} else panel.focusInput(); // 无选区请求不排队丢弃，立刻亮面板聚焦
		} catch (e) {
			new Notice(
				t("noticeOpenPanelFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
		}
	}

	/**
	 * 确保浮窗存在并位于来源窗口（弹出窗口划词，浮窗跟到那个窗口）：
	 * 已有则迁移/展开/夹回视口；没有则按上次位置（无则贴选区/默认落点）创建。
	 * 带新选区打开时强制展开（最小化状态不挡新问题）。
	 */
	private ensureFloatPanel(
		sourceDoc: Document,
		anchor: { left: number; top: number; bottom: number } | undefined,
		expand: boolean
	): AskPanel {
		const win = sourceDoc.defaultView ?? window;
		const viewport = { width: win.innerWidth, height: win.innerHeight };
		if (this.floatPanelEl && this.askPanel && this.panelRect) {
			if (this.floatPanelEl.ownerDocument !== sourceDoc) {
				sourceDoc.body.appendChild(this.floatPanelEl); // 跨窗口迁移（节点被新文档收养）
			}
			this.panelRect = clampFloatingRect(this.panelRect, viewport);
			if (expand) this.panelMinimized = false;
			this.applyPanelRect();
			return this.askPanel;
		}

		const saved = this.panelState;
		this.panelRect = saved
			? clampFloatingRect(saved, viewport)
			: anchor
				? placeNearSelection(
						anchor,
						{ width: FLOAT_DEFAULT_WIDTH, height: FLOAT_DEFAULT_HEIGHT },
						viewport
					)
				: defaultFloatingRect(viewport);
		this.panelMinimized = expand ? false : (saved?.minimized ?? false);

		const el = sourceDoc.createElement("div");
		el.className = "glossnote-float-panel";
		el.setAttribute("role", "dialog");
		el.setAttribute("aria-label", t("floatPanelAria"));

		const header = el.createDiv({ cls: "glossnote-float-header" });
		header.title = t("floatHeaderTitle");
		header.createSpan({ cls: "glossnote-float-title", text: "✨ GlossNote" });
		const minBtn = header.createEl("button", {
			cls: "glossnote-float-winbtn",
			text: "—",
			attr: { type: "button", "aria-label": t("minimizeAria") },
		});
		minBtn.title = t("minimizeTitle");
		const closeBtn = header.createEl("button", {
			cls: "glossnote-float-winbtn",
			text: "×",
			attr: { type: "button", "aria-label": t("closeWindowAria") },
		});
		closeBtn.title = t("closeWindowTitle");
		const body = el.createDiv({ cls: "glossnote-float-body" });
		// 八向缩放手柄：四边 + 四角任意拖（0.4.2）
		const resizeHandles = RESIZE_DIRECTIONS.map((dir) => {
			const h = el.createDiv({
				cls: `glossnote-float-resize glossnote-float-resize-${dir}`,
			});
			h.setAttribute("aria-hidden", "true");
			return { dir, el: h };
		});

		minBtn.addEventListener("click", () => this.toggleMinimized());
		closeBtn.addEventListener("click", () => void this.askPanel?.closePanel());
		header.addEventListener("dblclick", (e) => {
			if (e.target === minBtn || e.target === closeBtn) return;
			this.toggleMinimized();
		});
		// Esc 只最小化不关闭不丢对话；焦点在小窗内才响应，不抢编辑器的 Esc
		el.addEventListener("keydown", (e) => {
			if (e.key === "Escape" && !this.panelMinimized) {
				e.preventDefault();
				e.stopPropagation();
				this.toggleMinimized(true);
			}
		});
		this.attachDrag(header, minBtn, closeBtn);
		for (const h of resizeHandles) this.attachResize(h.el, h.dir);

		sourceDoc.body.appendChild(el);
		this.floatPanelEl = el;
		this.askPanel = new AskPanel(this.app, this, {
			onClose: () => this.destroyFloatPanel(),
		});
		this.askPanel.mount(body);
		this.applyPanelRect();
		return this.askPanel;
	}

	/** 标题栏拖动：pointer capture 跟手，松手落盘位置；按钮上按下不拖 */
	private attachDrag(
		header: HTMLElement,
		...exclude: HTMLElement[]
	): void {
		header.addEventListener("pointerdown", (e) => {
			if (e.button !== 0 || exclude.includes(e.target as HTMLElement)) return;
			if (!this.panelRect) return;
			e.preventDefault();
			const startRect = { ...this.panelRect };
			const startX = e.clientX;
			const startY = e.clientY;
			const win = header.ownerDocument.defaultView ?? window;
			header.setPointerCapture(e.pointerId);
			const onMove = (ev: PointerEvent) => {
				this.panelRect = dragFloatingRect(startRect, ev.clientX - startX, ev.clientY - startY, {
					width: win.innerWidth,
					height: win.innerHeight,
				});
				this.applyPanelRect();
			};
			const onUp = () => {
				header.removeEventListener("pointermove", onMove);
				header.removeEventListener("pointerup", onUp);
				header.removeEventListener("pointercancel", onUp);
				this.persistPanelState();
			};
			header.addEventListener("pointermove", onMove);
			header.addEventListener("pointerup", onUp);
			header.addEventListener("pointercancel", onUp);
		});
	}

	/** 八向拖边/拖角缩放：最小尺寸/视口上限由纯函数夹取，松手落盘 */
	private attachResize(handle: HTMLElement, dir: ResizeDirection): void {
		handle.addEventListener("pointerdown", (e) => {
			if (e.button !== 0 || !this.panelRect || this.panelMinimized) return;
			e.preventDefault();
			const startRect = { ...this.panelRect };
			const startX = e.clientX;
			const startY = e.clientY;
			const win = handle.ownerDocument.defaultView ?? window;
			handle.setPointerCapture(e.pointerId);
			const onMove = (ev: PointerEvent) => {
				this.panelRect = resizeFloatingRectDir(startRect, dir, ev.clientX - startX, ev.clientY - startY, {
					width: win.innerWidth,
					height: win.innerHeight,
				});
				this.applyPanelRect();
			};
			const onUp = () => {
				handle.removeEventListener("pointermove", onMove);
				handle.removeEventListener("pointerup", onUp);
				handle.removeEventListener("pointercancel", onUp);
				this.persistPanelState();
			};
			handle.addEventListener("pointermove", onMove);
			handle.addEventListener("pointerup", onUp);
			handle.addEventListener("pointercancel", onUp);
		});
	}

	private toggleMinimized(force?: boolean): void {
		this.panelMinimized = force ?? !this.panelMinimized;
		this.applyPanelRect();
		this.persistPanelState();
		if (!this.panelMinimized) this.askPanel?.focusInput();
	}

	/** 把当前矩形/最小化状态写到 DOM（最小化只剩标题栏，高度自适应） */
	private applyPanelRect(): void {
		if (!this.floatPanelEl || !this.panelRect) return;
		const { x, y, width, height } = this.panelRect;
		this.floatPanelEl.style.left = `${x}px`;
		this.floatPanelEl.style.top = `${y}px`;
		this.floatPanelEl.style.width = `${width}px`;
		this.floatPanelEl.style.height = this.panelMinimized ? "auto" : `${height}px`;
		this.floatPanelEl.toggleClass("glossnote-float-minimized", this.panelMinimized);
	}

	private persistPanelState(): void {
		if (!this.panelRect) return;
		void this.savePanelState({ ...this.panelRect, minimized: this.panelMinimized }).catch(
			() => undefined // 位置保存失败不打扰，下次拖动再写
		);
	}

	/** 销毁浮窗：落盘位置、面板落盘会话并断流、移除 DOM（关闭按钮/插件卸载） */
	private destroyFloatPanel(): void {
		this.persistPanelState();
		this.askPanel?.destroy();
		this.askPanel = null;
		this.floatPanelEl?.remove();
		this.floatPanelEl = null;
		this.panelRect = null;
		this.panelMinimized = false;
		this.pendingCtx = null;
		this.applyingCtx = false;
	}

	/** 载入新选区/续问：确认弹窗期间的新请求单槽排队（只留最新） */
	private queueContext(req: NonNullable<typeof this.pendingCtx>): void {
		if (this.applyingCtx) {
			this.pendingCtx = req;
			return;
		}
		this.applyingCtx = true;
		void (async () => {
			try {
				let cur: typeof this.pendingCtx = req;
				while (cur) {
					if (cur.kind === "continued") {
						await cur.view.loadContinuedSession(cur.ctx, cur.turns);
					} else {
						await cur.view.setContext(cur.ctx);
					}
					cur = this.pendingCtx;
					this.pendingCtx = null;
				}
			} catch (e) {
				new Notice(
					t("noticeLoadSelectionFailed", {
						msg: e instanceof Error ? e.message : String(e),
					})
				);
			} finally {
				this.applyingCtx = false;
			}
		})();
	}

	/** 钉回后刷新锚点：按选区在当前文件重新定位段落（line 钉回劈段后旧段落失效） */
	async refreshAnchor(ctx: SelectionContext): Promise<SelectionContext | null> {
		// PDF 上下文锚点是文件+页码，钉回不改变它；别去伴随笔记里反查段落
		if (ctx.pdfSource) return ctx;
		const file = this.app.vault.getFileByPath(ctx.filePath);
		if (!file) return null;
		try {
			const content = await this.app.vault.cachedRead(file);
			const lines = normalizeEol(content).split("\n");
			const located = locateSelectionLine(lines, ctx.selectedText);
			if (located === null) return null;
			const para = paragraphAt(lines, located);
			return {
				...ctx,
				paragraph: para.text,
				headingPath: headingPath(lines, para.start),
				paragraphEndLine: para.end,
				selectionLine: located,
				// 精确列位置已不可信（钉回改过行），清掉走唯一匹配定位
				selectionFrom: undefined,
				selectionTo: undefined,
			};
		} catch {
			return null;
		}
	}

	private async captureContext(
		view: MarkdownView
	): Promise<SelectionContext | null> {
		if (!view.file) return null;
		const filePath = view.file.path;

		if (view.getMode() === "source") {
			// 编辑模式（实时预览/源码）：行号精确，段落和标题路径直接算
			const editor = view.editor;
			const selectedText = editor.getSelection().trim();
			if (!selectedText) return null;
			const from = editor.getCursor("from");
			const lines: string[] = [];
			for (let i = 0; i < editor.lineCount(); i++) {
				lines.push(editor.getLine(i));
			}
			const para = paragraphAt(lines, from.line);
			const to = editor.getCursor("to");
			return {
				selectedText,
				paragraph: para.text,
				headingPath: headingPath(lines, para.start),
				filePath,
				paragraphEndLine: para.end,
				selectionLine: from.line,
				// 精确选区起止（0.6.1 答案替换/插入用；写入前会验漂移）
				selectionFrom: { line: from.line, ch: from.ch },
				selectionTo: { line: to.line, ch: to.ch },
			};
		}

		// 阅读模式：只有渲染后的文本，拿选区去源码里反查段落
		const selectedText = view.containerEl.win.getSelection()?.toString().trim() ?? "";
		if (!selectedText) return null;
		const content = await this.app.vault.cachedRead(view.file);
		const lines = normalizeEol(content).split("\n"); // CRLF 笔记行尾带 \r 会污染段落原文
		const located = this.locateInSource(lines, selectedText);
		if (located !== null) { // 第 0 行是合法命中，不能用真值判断
			const para = paragraphAt(lines, located);
			return {
				selectedText,
				paragraph: para.text,
				headingPath: headingPath(lines, para.start),
				filePath,
				// 阅读模式不给行号提示，钉回时靠段落原文唯一匹配
			};
		}
		// 反查不到（比如选区跨了渲染标记）：仍可提问，段落退化为选区本身，
		// 钉回时定位失败会走「追加到文末」确认，绝不乱写。
		return {
			selectedText,
			paragraph: selectedText,
			headingPath: [],
			filePath,
		};
	}

	/**
	 * 在源码行里找选区所在行：候选必须唯一（同段多处算唯一），
	 * 多段落都命中返回 null 走安全路径，绝不取第一处静默钉错段落。
	 */
	private locateInSource(lines: string[], selectedText: string): number | null {
		return locateSelectionLine(lines, selectedText);
	}

	// ---------- 把问答钉回原文 ----------

	/** 锚点：段落原文 + 行号提示 */
	private anchorOf(ctx: SelectionContext): PinAnchor {
		return {
			paragraphText: ctx.paragraph,
			paragraphEndLine: ctx.paragraphEndLine,
			selectionLine: ctx.selectionLine,
		};
	}

	/** 面板里的落点提示 */
	async describePinPosition(
		ctx: SelectionContext,
		position: PinPosition
	): Promise<string> {
		if (ctx.pdfSource) {
			return t("pinHintPdf", {
				note: ctx.filePath,
				citation: pdfCitation(ctx.pdfSource.pdfPath, ctx.pdfSource.page),
			});
		}
		const file = this.app.vault.getFileByPath(ctx.filePath);
		if (!file) return "";
		try {
			const content = await this.app.vault.cachedRead(file);
			return describePinPosition(content, position, this.anchorOf(ctx), this.locale);
		} catch {
			return ""; // 落点提示读不到就不显示，不抛未处理拒绝
		}
	}

	/**
	 * 把整段问答写成默认收起的 Callout，按用户选的位置钉回原文。
	 * 返回明确状态：pinned / pinned-end 真写入；cancelled 用户取消（未写）；
	 * failed 写入失败（未写）。调用方据此决定是否报成功，
	 * 绝不在没写的时候误报成功丢对话。
	 */
	async pinToNote(
		ctx: SelectionContext,
		turns: Turn[],
		position: PinPosition = "paragraph"
	): Promise<PinResult> {
		const file = this.app.vault.getFileByPath(ctx.filePath);
		// PDF 伴随笔记可以还不存在（钉回时新建），不算找不到原笔记
		if (!file && !ctx.pdfSource) {
			new Notice(t("noticePinNoFile"));
			return "failed";
		}
		// 标题只留月-日 时:分，标签做小
		const now = new Date();
		const pad = (n: number) => String(n).padStart(2, "0");
		const dateStr = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
		const callout = formatCallout(ctx.selectedText, turns, dateStr, this.locale);

		// PDF 问答（0.6.2）：PDF 钉不进去，追加到同名伴随笔记（没有则
		// 新建），callout 上方一行可见的页引用 [[file.pdf#page=N]]。
		// 位置选择不适用，一律文末追加，绝不猜伴随笔记里的段落。
		if (ctx.pdfSource) {
			const citation = pdfCitation(ctx.pdfSource.pdfPath, ctx.pdfSource.page);
			const block = `${citation}\n\n${callout}`;
			try {
				const existing = this.app.vault.getAbstractFileByPath(ctx.filePath);
				if (existing instanceof TFile) {
					await this.app.vault.process(existing, (content) => {
						const next = insertAtPosition(content, block, "end", {
							paragraphText: "",
						});
						return next ?? content;
					});
				} else if (existing) {
					// 伴随路径被文件夹占住：不硬写，明说失败
					new Notice(t("noticeWriteFailed", { msg: ctx.filePath }));
					return "failed";
				} else {
					await this.app.vault.create(ctx.filePath, `${block}\n`);
				}
			} catch (e) {
				new Notice(
					t("noticeWriteFailed", {
						msg: e instanceof Error ? e.message : String(e),
					})
				);
				return "failed";
			}
			return "pinned-end";
		}

		if (!file) return "failed"; // 非 PDF 路径上方已保证 file 存在
		let inserted = false;
		try {
			await this.app.vault.process(file, (content) => {
				const next = insertAtPosition(content, callout, position, this.anchorOf(ctx));
				if (next !== null) {
					inserted = true;
					return next;
				}
				return content; // 定位失败先不改，交给下面的确认弹窗
			});
		} catch (e) {
			new Notice(
				t("noticeWriteFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
			return "failed";
		}
		if (inserted) return position === "end" ? "pinned-end" : "pinned";

		// 定位不到：等用户在确认弹窗里真正决定并写入完成，再返回真实结果。
		// 提问面板在这期间保持打开，取消也不会丢问答。
		return new Promise<PinResult>((resolve) => {
			new ConfirmModal(
				this.app,
				t("pinLocateFailedMsg"),
				async () => {
					const ok = await this.appendToEnd(file, callout);
					if (ok) resolve("pinned-end");
					return ok; // 失败保留确认弹窗，可重试或取消
				},
				{ onCancel: () => resolve("cancelled") }
			).open();
		});
	}

	/**
	 * 继续追问已钉回的批注：解析 Callout 里的选区与问答，载入面板接着聊。
	 * 已解析轮次视为已钉回（pinnedTurns = 轮数），再钉只写新增轮次，
	 * 不重复写旧问答。lineHint 是阅读模式 section 起始行或编辑模式光标行。
	 */
	private async continueFromCallout(
		sourcePath: string,
		lineHint: number
	): Promise<void> {
		const file = this.app.vault.getFileByPath(sourcePath);
		if (!file) {
			new Notice(t("noticeContinueNoFile"));
			return;
		}
		let content: string;
		try {
			content = await this.app.vault.cachedRead(file);
		} catch (e) {
			new Notice(
				t("noticeReadNoteFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
			return;
		}
		const lines = normalizeEol(content).split("\n");
		// 先按提示行找块；阅读模式 section 起始行可能在批注前几行，向下小范围扫
		let block = calloutBlockAt(lines, lineHint);
		if (!block) {
			for (let i = lineHint; i < Math.min(lines.length, lineHint + 5) && !block; i++) {
				block = calloutBlockAt(lines, i);
			}
		}
		if (!block) {
			new Notice(t("noticeCursorNotInAnnotation"));
			return;
		}
		const parsed = parseCallout(lines.slice(block.start, block.end + 1).join("\n"));
		if (!parsed) {
			new Notice(t("noticeParseAnnotationFailed"));
			return;
		}
		// 重建上下文：选区（可能被截断到 60 字）先在原文反查段落/标题/锚点，
		// 反查不到就退化为选区本身，钉回时走定位确认，绝不猜位置。
		// 伴随笔记里的 PDF 批注：callout 上方几行有页引用行，认出来
		// 重建 pdfSource，续问再钉仍追加到伴随笔记并带引用（0.6.2）
		let pdfSource: SelectionContext["pdfSource"];
		for (let i = block.start - 1; i >= Math.max(0, block.start - 3); i--) {
			const found = parsePdfCitation(lines[i]);
			if (found) {
				pdfSource = found;
				break;
			}
			if (lines[i].trim() !== "") break;
		}
		const selectedText = parsed.selectedText || t("originalSelectionMissing");
		const needle = selectedText.replace(/…$/, "");
		// PDF 批注不反查段落（选区不在伴随笔记正文里），直接用来源上下文
		const located =
			pdfSource || !needle ? null : locateSelectionLine(lines, needle);
		let ctx: SelectionContext;
		if (located !== null) {
			const para = paragraphAt(lines, located);
			ctx = {
				selectedText,
				paragraph: para.text,
				headingPath: headingPath(lines, para.start),
				filePath: sourcePath,
				paragraphEndLine: para.end,
				selectionLine: located,
			};
		} else if (pdfSource) {
			ctx = {
				...makePdfContext(selectedText, pdfSource.pdfPath, pdfSource.page),
				// 伴随笔记可能被改名/不在同名位置：以当前笔记为准
				filePath: sourcePath,
			};
		} else {
			ctx = {
				selectedText,
				paragraph: selectedText,
				headingPath: headingPath(lines, block.start),
				filePath: sourcePath,
			};
		}
		await this.activateAskPanel(ctx, activeDocument, parsed.turns);
	}

	/** 编辑模式：把光标所在批注块挪一段，光标跟过去 */
	private moveAnnotation(
		editor: import("obsidian").Editor,
		dir: 1 | -1
	): void {
		const cursor = editor.getCursor();
		const result = moveCalloutBlock(editor.getValue(), cursor.line, dir);
		if (!result) {
			new Notice(t("noticeMoveStuck"));
			return;
		}
		const lastLine = editor.lineCount() - 1;
		editor.transaction({
			changes: [
				{
					from: { line: 0, ch: 0 },
					to: { line: lastLine, ch: editor.getLine(lastLine).length },
					text: result.content,
				},
			],
			selection: { from: { line: result.newStartLine, ch: 0 } },
		});
	}

	/** 阅读模式按钮：按文件和起始行挪批注；写入失败必须明确提示，不静默 */
	private async moveAnnotationInFile(
		sourcePath: string,
		lineStart: number,
		dir: 1 | -1
	): Promise<void> {
		const file = this.app.vault.getFileByPath(sourcePath);
		if (!file) {
			new Notice(t("noticeMoveNoFile"));
			return;
		}
		let moved = false;
		try {
			await this.app.vault.process(file, (content) => {
				const result = moveCalloutBlock(content, lineStart, dir);
				if (result) {
					moved = true;
					return result.content;
				}
				return content;
			});
		} catch (e) {
			new Notice(
				t("noticeMoveFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
			return;
		}
		if (!moved) new Notice(t("noticeMoveBoundary"));
	}

	/**
	 * 批注 → Anki 闪卡 CSV（0.6.0）：扫描整个仓库或当前笔记里已钉回的
	 * [!glossnote] / 旧版自家 [!ai] 批注，每轮问答一张卡，写到设置里的
	 * 导出路径（覆盖上次导出）。没找到批注时不写文件，保住上次导出；
	 * 笔记只读不改。设置页按钮与命令面板共用这一条路径。
	 */
	async exportFlashcards(scope: "vault" | "current"): Promise<void> {
		if (this.exportingFlashcards) {
			new Notice(t("noticeFlashcardExporting"));
			return;
		}
		const path = sanitizeFlashcardExportPath(
			this.settings.flashcardExportPath
		);
		// 自定义配置目录（vault.configDir，不一定是 .obsidian）同样不许写进去
		const configDir = this.app.vault.configDir;
		if (
			path === null ||
			path === configDir ||
			path.startsWith(`${configDir}/`)
		) {
			new Notice(
				t("noticeFlashcardBadPath", {
					path: this.settings.flashcardExportPath,
				})
			);
			return;
		}
		let files: TFile[];
		if (scope === "current") {
			const file =
				this.app.workspace.getActiveViewOfType(MarkdownView)?.file ??
				this.app.workspace.getActiveFile();
			if (!file || file.extension !== "md") {
				new Notice(t("noticeFlashcardNoCurrentNote"));
				return;
			}
			files = [file];
		} else {
			// 按路径排序，导出顺序稳定（同题去重保留哪张不随扫描顺序漂移）
			files = this.app.vault
				.getMarkdownFiles()
				.sort((a, b) => a.path.localeCompare(b.path));
		}
		this.exportingFlashcards = true;
		try {
			const notes: { path: string; content: string }[] = [];
			let failedNotes = 0;
			for (const file of files) {
				try {
					notes.push({
						path: file.path,
						content: await this.app.vault.cachedRead(file),
					});
				} catch {
					failedNotes++; // 单篇读失败跳过并计数，不拖垮整次导出
				}
			}
			const result = collectFlashcards(notes, this.locale);
			if (result.cards.length === 0) {
				new Notice(
					t("noticeFlashcardNone", {
						scope: t(
							scope === "vault"
								? "flashcardScopeVault"
								: "flashcardScopeCurrent"
						),
					})
				);
				return;
			}
			const csv = buildAnkiCsv(result.cards);
			// 父目录逐级建（已存在且是文件夹就跳过；被文件占住则报错不硬写）
			const segments = path.split("/").slice(0, -1);
			let dir = "";
			for (const seg of segments) {
				dir = dir === "" ? seg : `${dir}/${seg}`;
				const existing = this.app.vault.getAbstractFileByPath(dir);
				if (existing instanceof TFolder) continue;
				if (existing) throw new Error(dir);
				await this.app.vault.createFolder(dir);
			}
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (existing instanceof TFile) {
				await this.app.vault.modify(existing, csv);
			} else if (existing) {
				throw new Error(path);
			} else {
				await this.app.vault.create(path, csv);
			}
			new Notice(
				t("noticeFlashcardExported", {
					count: result.cards.length,
					annotations: result.annotations,
					notes: result.notesScanned,
					duplicates: result.duplicatesRemoved,
					path,
					failed:
						failedNotes > 0
							? t("noticeFlashcardFailedNotes", {
										count: failedNotes,
									})
							: "",
				})
			);
		} catch (e) {
			new Notice(
				t("noticeFlashcardWriteFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
		} finally {
			this.exportingFlashcards = false;
		}
	}

	// ---------- 答案写回正文（0.6.1） ----------

	/** 有没有可撤销的答案写入（面板「撤销写入」按钮显隐用） */
	hasUndoApply(): boolean {
		return this.undoStack.length > 0;
	}

	/** 最近一次写入的笔记路径（撤销按钮 tooltip 用） */
	undoApplyFilePath(): string | null {
		return this.undoStack[this.undoStack.length - 1]?.snapshot.filePath ?? null;
	}

	/**
	 * 生成写回计划（只读不写）：读当前笔记全文，按选区/段落定位算 diff。
	 * 阅读模式上下文没有精确列位置，靠段落+选区唯一匹配，定位不唯一直接拒绝；
	 * 编辑模式验精确选区与段落原文，漂移拒绝。拒绝原因由面板翻译成提示。
	 */
	async planAnswerApply(
		ctx: SelectionContext,
		answer: string,
		mode: ApplyMode
	): Promise<PlanResult | { ok: false; reason: "no-file" }> {
		const file = this.app.vault.getFileByPath(ctx.filePath);
		if (!file) return { ok: false, reason: "no-file" };
		let content: string;
		try {
			content = await this.app.vault.cachedRead(file);
		} catch {
			return { ok: false, reason: "no-file" };
		}
		return planApply(content, ctx, answer, mode);
	}

	/**
	 * 确认后真正写入：vault.process 里先全文比对预览时的内容，
	 * 预览期间文件被改（changed）就不写，绝不按过期 diff 硬写。
	 * 成功压撤销快照（上限 10 条，仅内存），并返回刷新后的选区上下文
	 * （替换后选区变答案、段落按新文本重算；插入段落后原锚点仍有效）。
	 */
	async applyAnswerPlan(
		ctx: SelectionContext,
		answer: string,
		plan: ApplyPlan
	): Promise<
		| { status: "applied"; ctx: SelectionContext }
		| { status: "changed" | "failed" | "no-file" }
	> {
		if (this.applyingAnswer) return { status: "failed" };
		const file = this.app.vault.getFileByPath(ctx.filePath);
		if (!file) return { status: "no-file" };
		this.applyingAnswer = true;
		try {
			const outcome: { value: "applied" | "changed" } = { value: "changed" };
			await this.app.vault.process(file, (content) => {
				if (content !== plan.beforeContent) return content;
				outcome.value = "applied";
				return plan.afterContent;
			});
			if (outcome.value !== "applied") return { status: "changed" };
			const ctxAfter = this.ctxAfterApply(ctx, answer, plan);
			this.undoStack.push({
				snapshot: makeUndoSnapshot(ctx.filePath, plan, Date.now()),
				ctxBefore: { ...ctx, headingPath: [...ctx.headingPath] },
				ctxAfter: { ...ctxAfter, headingPath: [...ctxAfter.headingPath] },
			});
			if (this.undoStack.length > 10) this.undoStack.shift();
			this.askPanel?.refreshUndoButton();
			return { status: "applied", ctx: ctxAfter };
		} catch {
			return { status: "failed" };
		} finally {
			this.applyingAnswer = false;
		}
	}

	/** 写入后刷新锚点：让后续钉回/再写回尽量还能定位（定位不到时守卫会拒绝，不猜） */
	private ctxAfterApply(
		ctx: SelectionContext,
		answer: string,
		plan: ApplyPlan
	): SelectionContext {
		if (plan.mode === "insert-paragraph") return ctx;
		const normalized = normalizeEol(plan.afterContent);
		const answerOffset =
			plan.mode === "insert-selection"
				? plan.range.start + 2 // 插入文本以空行开头，答案在其后
				: plan.range.start;
		const answerLine = normalized
			.slice(0, Math.min(answerOffset, normalized.length))
			.split("\n").length - 1;
		const lines = normalized.split("\n");
		const para = paragraphAt(lines, answerLine);
		return {
			...ctx,
			selectedText:
				plan.mode === "replace" ? answer.trim() : ctx.selectedText,
			paragraph: para.text,
			headingPath: headingPath(lines, para.start),
			paragraphEndLine: para.end,
			selectionLine: answerLine,
			selectionFrom: undefined,
			selectionTo: undefined,
		};
	}

	/**
	 * 撤销最近一次答案写入（命令/面板按钮共用）：当前全文与写入后
	 * 完全一致才恢复写入前全文；之后又改过就警告且不写，快照保留
	 * （把笔记恢复到写入后状态还能再撤销），绝不吞掉新编辑。
	 */
	async undoLastApply(): Promise<void> {
		const entry = this.undoStack[this.undoStack.length - 1];
		if (!entry) {
			new Notice(t("noticeUndoNone"));
			return;
		}
		if (this.applyingAnswer) return;
		const file = this.app.vault.getFileByPath(entry.snapshot.filePath);
		if (!file) {
			new Notice(t("noticeUndoNoFile"));
			return;
		}
		this.applyingAnswer = true;
		try {
			const outcome: { value: "undone" | "changed" } = { value: "changed" };
			await this.app.vault.process(file, (content) => {
				const restored = planUndo(content, entry.snapshot);
				if (restored === null) return content;
				outcome.value = "undone";
				return restored;
			});
			if (outcome.value !== "undone") {
				new Notice(t("noticeUndoChanged"));
				return;
			}
			this.undoStack.pop();
			new Notice(t("noticeUndoDone"));
			// 面板还开着且聊的是同一笔记：把写入前的锚点还回去
			this.askPanel?.restoreCtxAfterUndo(entry.ctxBefore, entry.ctxAfter);
		} catch (e) {
			new Notice(
				t("noticeUndoFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
		} finally {
			this.applyingAnswer = false;
			this.askPanel?.refreshUndoButton();
		}
	}

	/** 追加到文末：成功返回 true；失败提示并返回 false（不假装成功） */
	private async appendToEnd(file: TFile, callout: string): Promise<boolean> {
		try {
			await this.app.vault.process(file, (content) => {
				const next = insertAtPosition(content, callout, "end", {
					paragraphText: "",
				});
				return next ?? content;
			});
			return true;
		} catch (e) {
			new Notice(
				t("noticeAppendFailed", {
					msg: e instanceof Error ? e.message : String(e),
				})
			);
			return false;
		}
	}
}

/**
 * PDF 兜底提问弹窗（0.6.2）：划词/页码 DOM 读取不可用时，
 * 手填 PDF 路径 + 页码（可空=未知）+ 粘贴文本。校验失败留在
 * 弹窗里改，不丢已填内容；成功才关闭并打开提问面板。
 */
class PdfAskModal extends Modal {
	private pdfPath: string;
	private pageText: string;
	private text: string;
	private onSubmit: (pdfPath: string, page: number | null, text: string) => boolean;
	/** 面板打开时多一个「加入上下文」入口（0.6.3）；无面板为 undefined 不显示 */
	private onAddToContext?: (
		pdfPath: string,
		page: number | null,
		text: string
	) => boolean;

	constructor(
		app: import("obsidian").App,
		initial: { pdfPath: string; page: number | null; text: string },
		onSubmit: (pdfPath: string, page: number | null, text: string) => boolean,
		onAddToContext?: (pdfPath: string, page: number | null, text: string) => boolean
	) {
		super(app);
		this.pdfPath = initial.pdfPath;
		this.pageText = initial.page === null ? "" : String(initial.page);
		this.text = initial.text;
		this.onSubmit = onSubmit;
		this.onAddToContext = onAddToContext;
	}

	onOpen(): void {
		this.titleEl.setText(t("pdfModalTitle"));
		this.contentEl.createEl("p", { text: t("pdfModalDesc") });
		new Setting(this.contentEl)
			.setName(t("pdfPathLabel"))
			.setDesc(t("pdfPathDesc"))
			.addText((text) =>
				text
					.setPlaceholder(t("pdfPathPlaceholder"))
					.setValue(this.pdfPath)
					.onChange((v) => (this.pdfPath = v.trim()))
			);
		new Setting(this.contentEl)
			.setName(t("pdfPageLabel"))
			.setDesc(t("pdfPageDesc"))
			.addText((text) =>
				text
					.setPlaceholder(t("pdfPagePlaceholder"))
					.setValue(this.pageText)
					.onChange((v) => (this.pageText = v.trim()))
			);
		new Setting(this.contentEl)
			.setName(t("pdfTextLabel"))
			.setDesc(t("pdfTextDesc"))
			.addTextArea((text) => {
				text
					.setPlaceholder(t("pdfTextPlaceholder"))
					.setValue(this.text)
					.onChange((v) => (this.text = v));
				text.inputEl.rows = 6;
				text.inputEl.addClass("glossnote-pdf-text-input");
			});
		const row = this.contentEl.createDiv({ cls: "glossnote-btn-row" });
		const yes = row.createEl("button", {
			cls: "mod-cta",
			text: t("pdfAskBtn"),
			attr: { type: "button" },
		});
		const addBtn = this.onAddToContext
			? row.createEl("button", {
					text: t("pdfAddToContextBtn"),
					attr: { type: "button" },
				})
			: null;
		const no = row.createEl("button", {
			text: t("cancel"),
			attr: { type: "button" },
		});
		const submit = (
			handler: (pdfPath: string, page: number | null, text: string) => boolean
		) => {
			if (this.text.trim() === "") {
				new Notice(t("noticePdfTextEmpty"));
				return;
			}
			const page =
				this.pageText === "" ? null : parsePageNumber(this.pageText);
			if (this.pageText !== "" && page === null) {
				new Notice(t("noticePdfPageInvalid"));
				return;
			}
			if (handler(this.pdfPath, page, this.text.trim())) this.close();
		};
		yes.addEventListener("click", () => submit(this.onSubmit));
		addBtn?.addEventListener("click", () => {
			if (this.onAddToContext) submit(this.onAddToContext);
		});
		no.addEventListener("click", () => this.close());
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
