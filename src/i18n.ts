// 双语界面字符串表（0.5.0 起，0.5.1 加提问模板，0.6.0 加闪卡导出）：英文优先，中文完整对应。
// 所有用户可见字符串都收在这里；其他 src 文件不得再写中文字符串字面量
// （测试有覆盖率扫描守着）。纯函数显式传 locale（默认 en），
// UI 代码用全局当前语言（插件加载/设置切换时 setLocale）。
// 占位符 {name} 由 t() 插值。

export type Locale = "en" | "zh";
export type LocaleSetting = "auto" | Locale;

const en = {
	// 通用
	askAi: "Ask AI",
	cancel: "Cancel",
	delete: "Delete",
	copy: "Copy",

	// 主入口：命令 / 功能区 / 浮窗外壳
	ribbonTooltip: "GlossNote ask panel",
	cmdOpenPanel: "Open ask panel",
	cmdAskSelection: "Ask about selected text",
	cmdAskPdf: "Ask about PDF text (paste text / enter page)",
	cmdAddFragment: "Add selected text to context",
	addFragmentBtn: "+ Context",
	addFragmentTitle: "Add this selection to the context of the open ask window (sent with the first question)",
	pdfAddToContextBtn: "Add to context",
	pdfModalTitle: "Ask about PDF text",
	pdfModalDesc:
		"Fallback for when PDF selection is unavailable: paste the text and enter its page. Pinning appends the Q&A to the same-name companion note (paper.pdf → paper.md, created if needed) with a [[paper.pdf#page=N]] citation — a PDF itself cannot be pinned into.",
	pdfPathLabel: "PDF file (vault-relative path)",
	pdfPathDesc: "Must be an existing .pdf in the vault.",
	pdfPathPlaceholder: "e.g. papers/paper.pdf",
	pdfPageLabel: "Page number",
	pdfPageDesc: "Leave blank if unknown; the citation then has no page (never guessed).",
	pdfPagePlaceholder: "e.g. 3",
	pdfTextLabel: "Selected / pasted text",
	pdfTextDesc: "The passage you want to ask about.",
	pdfTextPlaceholder: "Paste the PDF passage here…",
	pdfAskBtn: "Ask about this",
	noticePdfNotFound: "GlossNote: PDF not found in the vault: {path}; nothing loaded",
	noticePdfTextEmpty: "GlossNote: paste the PDF text first",
	noticePdfPageInvalid: "GlossNote: page must be a positive whole number, or blank if unknown",
	noticePinnedPdf: "Pinned to companion note {note} with PDF citation {citation} (collapsed by default)",
	pinHintPdf:
		"Will append to companion note {note} with citation {citation} (PDFs cannot be pinned into; pin position does not apply)",
	fullNotePdfTitle: "Not available for PDF selections (only the selected text + file/page source are sent)",
	pinPositionPdfTitle: "PDF Q&A always appends to the companion note; pin position does not apply",
	previewPdf: "PDF source: {citation}; pins to companion note {note}",
	fragmentsLabel: "Context fragments ({count}/{max})",
	fragmentsClear: "Clear all",
	fragmentsEmptyHint: "Select more text and click “+ Context” (or run the add-to-context command) to attach extra passages before sending.",
	fragmentRemoveAria: "Remove fragment {n}: {source}",
	noticeFragmentAdded: "GlossNote: added to context ({count}/{max}); it will be sent with the first question",
	noticeFragmentDuplicate: "GlossNote: that passage is already in the context (or is the main selection); not added again",
	noticeFragmentFullCount: "GlossNote: at most {max} context fragments; remove one before adding another",
	noticeFragmentFullChars: "GlossNote: context fragments are capped at {cap} characters in total; remove one or select a shorter passage",
	noticeFragmentEmpty: "GlossNote: select some text first",
	noticeFragmentLocked: "GlossNote: the first question is already sent (or sending), so context fragments can no longer change; start a new conversation to use different context",
	noticeFragmentAsMain: "GlossNote: loaded as the main selection (the window had none yet); add more fragments before sending",
	confirmFragments: "{count} context fragment(s) have not been sent yet; to {action} will discard them. Continue?",
	previewFragments: "Extra fragments: {count} · {chars} chars · {labels}",
	previewFragmentsNone: "Extra fragments: none",
	statsTitleFragments: "; fragments about {frag} tokens",
	// 图片提问（0.6.4）：附图/粘贴/拖放、隐私提示、视觉能力门
	attachImageBtn: "Attach image",
	attachImageTitle: "Attach an image to this question (png/jpg/webp/gif, up to 5 MB each, 4 max). You can also paste into the input box or drag files onto the window. Needs a vision-capable model.",
	imageRemoveAria: "Remove image {name}",
	imagePrivacy: "Image(s) will be sent to {host} with this question only. Kept in memory only — never saved in data.json, the saved session, or the note (pinning only notes the file name). Follow-up questions do not resend the image; attach it again if needed.",
	imageAttachedNote: "Attached image: {names}",
	previewImages: "Attached images: {count} · {size} · {names} (sent to {host} with this question; memory only, not saved)",
	previewImagesNone: "Attached images: none",
	statsTitleImages: "; images about {img} tokens (rough)",
	pastedImageName: "pasted-image.png",
	noticeImageRejectedType: "GlossNote: “{name}” is not a supported image (png/jpg/webp/gif only); not attached",
	noticeImageRejectedSize: "GlossNote: “{name}” is over the 5 MB per-image limit; not attached — shrink or crop it first",
	noticeImageRejectedEmpty: "GlossNote: “{name}” is empty; not attached",
	noticeImageRejectedCount: "GlossNote: at most {max} images per question; remove one before adding another",
	noticeImageRejectedTotal: "GlossNote: attached images are capped at 10 MB in total; remove one before adding another",
	noticeImageReadFailed: "GlossNote: could not read “{name}”; not attached",
	noticeImageWhileGenerating: "GlossNote: a reply is being generated; attach images after it finishes",
	confirmImages: "{count} attached image(s) have not been sent yet; to {action} will discard them (images are memory-only and cannot be restored). Continue?",
	visionSupported: "Model “{model}” is a known vision model; the image will be sent with this question.",
	visionBlockedDeepseek: "DeepSeek’s official chat/reasoner models (deepseek-chat / deepseek-reasoner) are text-only and cannot see images, so this was not sent. Switch to a vision model profile (e.g. OpenAI gpt-4o-mini, or Ollama llava / qwen2.5vl) or remove the image and ask in text.",
	visionBlockedTextOnly: "Model “{model}” is a known text-only model and cannot see images, so this was not sent. Switch to a vision model (e.g. gpt-4o-mini) or remove the image.",
	visionBlockedNoModel: "No model is set in the current profile yet, so the image was not sent. Set a vision-capable model in settings first.",
	visionUnknownDeepseek: "Model “{model}” on the DeepSeek endpoint is not a known vision model (chat/reasoner are text-only). Sending the image may fail or be ignored. Send anyway?",
	visionUnknownOpenai: "Model “{model}” is not a known OpenAI vision model (known ones include gpt-4o / gpt-4o-mini / gpt-4.1 / gpt-5 / o3 / o4-mini). The endpoint may reject or ignore the image. Send anyway?",
	visionUnknownOllama: "Model “{model}” is not a known Ollama vision model (known ones include llava, llama3.2-vision, qwen2.5vl, moondream, minicpm-v, gemma3). A text-only local model will reject or ignore the image. Send anyway?",
	visionUnknownCustom: "This is a custom endpoint and model “{model}” is not a known vision model, so whether the image is accepted is unknown — it may be rejected or silently ignored. Send anyway?",
	visionUnknownCustomVisionModel: "Model “{model}” looks vision-capable, but this is a custom endpoint and whether it passes image_url through is unknown — it may be rejected or silently ignored. Send anyway?",
	visionConfirmBtn: "Send with image anyway",
	visionConfirmCancelBtn: "Cancel; keep editing",
	calloutImage: "*Attached image: {names} (image not embedded in this note)*",
	noticeSessionCapFragmentsDropped: "GlossNote: the conversation is long, so {count} context fragment(s) were omitted from local saving (the panel still shows everything)",
	restoredPdfCompanionMissing: " (companion note will be created when pinning)",
	cmdMoveUp: "Move annotation up one paragraph",
	cmdMoveDown: "Move annotation down one paragraph",
	cmdContinue: "Continue follow-up on annotation at cursor",
	cmdExportFlashcardsVault: "Export annotations to Anki CSV (whole vault)",
	cmdExportFlashcardsCurrent: "Export annotations to Anki CSV (current note)",
	flashcardSource: "Source: {link}",
	flashcardsName: "Anki flashcard export",
	flashcardsDesc:
		"Turns every pinned GlossNote annotation (including legacy [!ai] ones) into Anki flashcards: front = question, back = answer + source note link, tagged glossnote, deduplicated by question + source. The CSV is written into the vault (overwriting the previous export) for Anki's File > Import. Nothing is exported until you click a button or run the command; notes are never modified.",
	flashcardPathName: "Export file path",
	flashcardPathDesc:
		"Vault-relative path of the CSV file. Blank uses glossnote-flashcards.csv in the vault root; a missing .csv suffix is added automatically, and paths inside .obsidian or with .. are refused.",
	flashcardExportVaultBtn: "Export whole vault",
	flashcardExportCurrentBtn: "Export current note",
	flashcardExportingBtn: "Exporting…",
	noticeFlashcardExporting: "GlossNote: a flashcard export is already running",
	noticeFlashcardNoCurrentNote: "GlossNote: no current note to export annotations from",
	noticeFlashcardBadPath:
		"GlossNote: invalid export path “{path}”; use a vault-relative .csv path (no .., not inside .obsidian)",
	noticeFlashcardNone:
		"GlossNote: no pinned annotations found in {scope}; nothing written (previous export kept)",
	flashcardScopeVault: "the whole vault",
	flashcardScopeCurrent: "the current note",
	noticeFlashcardExported:
		"GlossNote: exported {count} flashcard(s) from {annotations} annotation(s) in {notes} note(s) to {path} ({duplicates} duplicate(s) removed){failed}",
	noticeFlashcardFailedNotes: "; {count} note(s) could not be read and were skipped",
	noticeFlashcardWriteFailed: "GlossNote: failed to write the flashcard CSV; nothing exported ({msg})",
	continueBtn: "Follow up",
	continueTitle: "Continue this Q&A",
	noticeNoNoteFile: "GlossNote: note file not found",
	noticeContinueNoFile: "GlossNote: original note file not found",
	noticeMigrationWriteFailed:
		"GlossNote: legacy settings were migrated to model profiles, but writing back to data.json failed; check the plugin data file permissions",
	noticeSecretMigrationFailed:
		"GlossNote: moving your API key into Obsidian SecretStorage failed; the key stays in data.json for now and nothing was lost",
	floatPanelAria: "GlossNote ask window; drag the title bar to move",
	floatHeaderTitle: "Drag to move; double-click to minimize/restore",
	minimizeAria: "Minimize window",
	minimizeTitle: "Minimize (Esc works too; conversation is kept)",
	closeWindowAria: "Close window",
	closeWindowTitle: "Close window (unpinned Q&A asks first)",
	noticeReadNoteFailed: "GlossNote: failed to read the note ({msg})",
	noticeSelectFirst: "GlossNote: select some text first",
	noticeOpenPanelFailed: "GlossNote: failed to open the ask panel ({msg})",
	noticeLoadSelectionFailed: "GlossNote: failed to load the selection ({msg})",
	noticePinNoFile: "GlossNote: original note not found; nothing written",
	noticeWriteFailed: "GlossNote: failed to write to the note; not saved ({msg})",
	pinLocateFailedMsg:
		"Could not uniquely locate the paragraph containing the selected text (reading-mode lookup failed, the same paragraph appears more than once, or the selection is inside an unclosed code block). Append this Q&A to the end of the note instead?",
	noticeCursorNotInAnnotation:
		"GlossNote: cursor is not inside a GlossNote annotation; cannot continue",
	noticeParseAnnotationFailed:
		"GlossNote: could not parse this annotation's Q&A (it may have been hand-edited); not loaded",
	originalSelectionMissing: "(original selection not recorded)",
	noticeMoveStuck:
		"GlossNote: cursor is not in an annotation, or it is already at a boundary/heading",
	noticeMoveNoFile: "GlossNote: original note not found; annotation not moved",
	noticeMoveFailed: "GlossNote: failed to move the annotation; note unchanged ({msg})",
	noticeMoveBoundary: "GlossNote: already at a boundary or heading; cannot move",
	noticeAppendFailed: "GlossNote: failed to append to the end of the note; not saved ({msg})",

	// 提问面板
	emptyHint: "Select text in a note or PDF and click “Ask AI” to ask.",
	setupHint:
		"No API key configured yet. Fill in the base URL and key (local Ollama may leave the key empty) to start asking.",
	goSettings: "Open settings",
	inputPlaceholder: "Type your question; Enter to send; / for templates",
	inputAria: "Ask AI",
	fullNoteTitle:
		"By default only the selection + paragraph + headings are sent; turn this on to attach the full note (60,000-character cap). Locks after the first turn.",
	fullNoteAria: "Include full note",
	fullNoteLabel: "Full note",
	pinPositionAria: "Pin position",
	pinPositionTitle: "Where the Q&A is pinned back into the note",
	pinPosParagraph: "Below paragraph",
	pinPosLine: "Below selection line",
	pinPosSection: "End of section",
	pinPosEnd: "End of note",
	previewLabel: "Preview",
	clearBtn: "Clear",
	clearAria: "Clear current conversation",
	clearTitle: "End the current conversation (window stays open)",
	pinBtn: "Pin to note",
	sendBtn: "Send",
	stopBtn: "Stop",
	sendAria: "Send question (Stop while generating)",
	restoredSavedAt: " (saved {when})",
	restoredBanner: "Restored {count} turn(s){when}",
	restoredFileMissing: " (original note missing; pinning will fail)",
	noticeRestored: "GlossNote: restored the previous conversation ({count} turn(s))",
	questionPrefix: "Q: ",
	noticePinningWaitSelection:
		"GlossNote: pinning to the note right now; ask about a new selection in a moment",
	noticePinningWaitContinue:
		"GlossNote: pinning to the note right now; continue in a moment",
	actionSwitchSelection: "switch to the new selection",
	actionContinue: "continue from the pinned annotation",
	actionClear: "clear",
	actionClosePanel: "close the panel",
	continuedBanner:
		"Loaded {count} pinned turn(s); pinning again writes only new turns.",
	noticeContinued: "GlossNote: loaded {count} turn(s); you can keep asking",
	previewEmpty: "After you select text and ask, this shows the context sent this turn.",
	previewSendTo: "Sending to: {name} · {model}",
	modelNotSetParen: "(no model set)",
	modelNotSet: "not set",
	previewContext:
		"Selection: {sel} chars; paragraph: {para} chars; heading path: {head}",
	headingNone: "(none)",
	previewFullOn: "Full note: on, about {chars} chars",
	previewFullOff: "Full note: off (the full note is not sent)",
	previewHistory: "History: {count} turn(s) · about {tokens} tokens (estimate)",
	previewQuestion: "This question: {chars} chars",
	previewTotal:
		"Estimated total sent this turn: about {tokens} tokens (roughly 2 chars ≈ 1 token; not real billing)",
	statsApprox: "≈ {tokens} tokens",
	statsTitle: "History {count} turn(s), about {hist} tokens",
	statsTitleFull: "; full note about {full} tokens",
	statsTitleSuffix: " (estimate; see Preview for details)",
	confirmGenerating:
		"A reply is being generated; to {action} will stop generation and discard the current conversation. Continue?",
	confirmUnsaved:
		"{count} turn(s) have not been pinned to the note yet; to {action} will discard them. Continue?",
	confirmDraft:
		"There is an unsent question in the input box; to {action} will discard it. Continue?",
	confirmDiscardBtn: "Discard and {action}",
	keepConversation: "Keep conversation",
	noticeSessionCapDropped:
		"GlossNote: the conversation is long, so the oldest {count} unpinned turn(s) were omitted from local saving (the panel still shows everything; pinning is unaffected)",
	noticeSessionSaveFailed:
		"GlossNote: failed to save the conversation; it may not restore after restart ({msg})",
	noticeSessionDiscardFailed: "GlossNote: failed to discard the conversation ({msg})",
	noticeSelectFirstAsk: "Select some text and click “Ask AI” first",
	noticeTypeQuestion: "Type a question first",
	reasoningSummary: "Reasoning (collapsed by default; not pinned to the note)",
	thinking: "Thinking…",
	announceGenerating: "Generating reply",
	announceDone: "Reply complete",
	announceStopped: "Generation stopped",
	trimNote:
		"This send trimmed {trimmed} middle turn(s) (full history estimated at about {total} tokens; actually sending about {sent} tokens); the full panel record is kept.",
	overThresholdNote:
		"Conversation history is estimated at about {total} tokens, over the {threshold} threshold, but only the first and most recent turns exist with no middle turns to trim; sending everything this time.",
	stoppedMark: "(stopped)",
	errorEmptyAnswer:
		"The endpoint returned an empty answer; try another model or check the endpoint settings",
	errorPrefix: "Error: {msg}",
	noticePrefix: "GlossNote: {msg}",
	noticeFullNoteMissing:
		"GlossNote: the original note file does not exist; the full note was not attached this turn",
	noticePinWhileGenerating:
		"A reply is being generated; click Stop or wait for it to finish before pinning",
	noticeNothingToPin: "No Q&A to save yet",
	noticePinnedEnd: "Appended to the end of the note (collapsed by default; click to view)",
	noticePinned: "Pinned to the note (collapsed by default; click to view)",
	noticePinCancelled:
		"Nothing was written; the Q&A is still in the panel. Change the pin position and retry.",
		confirmAppendBtn: "Append to end of note",
	confirmCancelNoWrite: "Cancel; don't write",

	// 答案写回正文（0.6.1）：每轮回答下的替换/插入、diff 预览、撤销
	applyReplaceBtn: "Replace selection",
	applyInsertParagraphBtn: "Insert after paragraph",
	applyInsertSelectionBtn: "Insert after selection",
	applyActionsAria: "Write this answer into the note",
	applyModeReplace: "Replace the selection with this answer",
	applyModeInsertParagraph: "Insert this answer after the paragraph",
	applyModeInsertSelection: "Insert this answer after the selection",
	diffTitle: "{mode} — {file}",
	diffHint: "Lines starting with - are removed, + are added. Nothing is written until you confirm.",
	diffConfirmBtn: "Confirm and write",
	diffCancelBtn: "Cancel; don't write",
	undoApplyBtn: "Undo write",
	undoApplyTitle: "Undo the last answer write ({file}); only works if the note has not changed since",
	cmdUndoApply: "Undo last answer write to note",
	noticeApplyDone: "GlossNote: written to the note; use “Undo write” in the panel or the command palette to undo",
	noticeApplyCancelled: "Nothing was written; the answer is still in the panel",
	noticeApplyNoFile: "GlossNote: original note not found; nothing written",
	noticeApplyFailed: "GlossNote: failed to write to the note; nothing changed ({msg})",
	noticeApplyChanged:
		"GlossNote: the note changed while previewing, so nothing was written; click the write button again to preview the current text",
	noticeApplyRefusedEmpty: "GlossNote: this answer is empty; nothing to write",
	noticeApplyRefusedSelectionNotFound:
		"GlossNote: the selected text is no longer in its paragraph (the note may have been edited); nothing written — select the text again and retry",
	noticeApplyRefusedSelectionAmbiguous:
		"GlossNote: the selected text appears more than once in its paragraph, so the exact spot is ambiguous; nothing written — select a longer, unique passage (reading mode cannot tell them apart)",
	noticeApplyRefusedParagraphNotFound:
		"GlossNote: the original paragraph was not found (the note may have been edited since asking); nothing written — select the text again and retry",
	noticeApplyRefusedParagraphAmbiguous:
		"GlossNote: the same paragraph appears more than once in the note, so the spot is ambiguous; nothing written — ask from edit mode, where the exact selection is known",
	noticeApplyRefusedDrift:
		"GlossNote: the selection or paragraph has changed since asking (drift); nothing written — select the text again and retry",
	noticeApplyRefusedUnsafe:
		"GlossNote: the paragraph ends inside an unclosed code block, so there is no safe spot to insert; nothing written",
	noticeUndoNone: "GlossNote: no answer write to undo",
	noticeUndoDone: "GlossNote: undone; the note is back to before the write",
	noticeUndoChanged:
		"GlossNote: the note has changed since that write, so undoing would overwrite newer edits; nothing was restored. Undo manually in the editor, or restore the note to its post-write state and retry",
	noticeUndoNoFile: "GlossNote: the note from that write no longer exists; cannot undo",
	noticeUndoFailed: "GlossNote: undo failed; the note is unchanged ({msg})",

	// 设置页
	settingsTitle: "GlossNote settings",
	settingsIntro:
		"Uses an OpenAI-compatible endpoint. You can save multiple model profiles (base URL / model / key / prompt / temperature switch as a set); profiles and favorite models are managed here in settings, while the floating window is only for Q&A. When you ask, the selected text, its paragraph and the heading path are sent to the current profile's endpoint; with “Full note” on, the whole note is sent too (60,000-character cap). Attached images are sent to the endpoint with that one question and kept in memory only (never written to data.json or notes; pinning only notes the file name). Each profile's API key and the current conversation (selection, Q&A, draft) are stored only in the local plugin data file data.json; Clear or Close in the panel discards the conversation.",
	languageName: "Language",
	languageDesc:
		"Interface language. Auto follows Obsidian's language (Chinese → 中文， anything else → English). Applies to settings immediately; reopen the ask window for the panel, and reload the plugin for command names.",
	languageAuto: "Auto (follow Obsidian)",
	languageEn: "English",
	languageZh: "中文",
	profilesName: "Model profiles",
	profilesDesc:
		"{count} profile(s); editing the current profile “{name}” below. Each profile's base URL, model, key, system prompt and temperature are independent.",
	noticeSwitchedProfile: "GlossNote: switched to profile “{name}”",
	addProfileBtn: "Add (copy current)",
	profileCopyName: "{name} copy",
	noticeProfileAdded:
		"GlossNote: added profile “{name}” (including the copied API key); rename it or change the model to use it",
	deleteProfileBtn: "Delete current profile",
	deleteProfileConfirm:
		"Delete profile “{name}”? Its base URL, model and API key will be deleted too and cannot be recovered. Other profiles and the current conversation are unaffected.",
	noticeKeepOneProfile: "GlossNote: keep at least one profile; cannot delete the last one",
	noticeProfileDeleted: "GlossNote: deleted profile “{name}”; current is “{current}”",
	profileNameLabel: "Profile name",
	profileNameDesc:
		"Give the current profile a recognizable name, e.g. “DeepSeek reasoning” or “Local Ollama”. Clearing it keeps the old name until you type a new one.",
	profileNamePlaceholder: "e.g. DeepSeek",
	presetName: "Quick presets",
	presetDesc:
		"Create or switch to a profile for a common service (DeepSeek / OpenAI / local Ollama) in one click, without changing or clearing other profiles' keys; a new profile's key still needs to be filled in by you, and the preset model (e.g. OpenAI gpt-4o-mini) can be changed afterwards.",
	presetOllamaName: "Local Ollama",
	noticePresetOllamaCreated:
		"GlossNote: created and switched to the “Local Ollama” profile (the original profile and its key are kept as-is); change the model name to one you have pulled locally",
	noticePresetCreated:
		"GlossNote: created and switched to profile “{name}”; please fill in the API key",
	presetLocalKeyWarn:
		" Note: this profile has an API key stored, which will be sent to the local/LAN address with requests; clear it manually if not needed.",
	noticePresetSwitched:
		"GlossNote: switched to existing profile “{name}” (model {model}; existing settings unchanged){warn}",
	baseUrlName: "Base URL",
	baseUrlDesc:
		"Current profile's endpoint. DeepSeek: https://api.deepseek.com; OpenAI: https://api.openai.com/v1; Ollama: http://localhost:11434/v1. Switching to a different endpoint origin (protocol/host/port) automatically clears this profile's API key when you leave the field (so the old key is not sent to the new endpoint); non-HTTPS public addresses ask for confirmation.",
	noticeKeyClearedHostChange:
		"GlossNote: the endpoint origin changed, so this profile's API key was cleared automatically; enter the new endpoint's key",
	insecureConfirm:
		"“{url}” is a non-HTTPS public address: the API key and note content will be sent in plain text and could be intercepted. Use it anyway?",
	insecureConfirmBtn: "I understand the risk; use it",
	insecureCancelBtn: "Cancel; restore the original address",
	apiKeyName: "API Key",
	apiKeyDesc:
		"Current profile's key, filled in by you; the plugin does not upload it anywhere else. On Obsidian 1.11.4+ it is stored in SecretStorage on this device (data.json keeps only a reference, so syncing .obsidian does not sync the key — re-enter it on each device); older Obsidian falls back to plaintext in data.json. Local Ollama may leave it empty. Switching the base URL to a different endpoint origin (protocol/host/port) clears it automatically when you leave the field (so the old key is not sent to the new endpoint).",
	modelManualName: "Model (manual)",
	modelManualDesc:
		"e.g. deepseek-chat, deepseek-reasoner, qwen3:8b. Or fetch the list below and pick from the dropdown.",
	fetchModelsName: "Fetch model list from endpoint",
	fetchModelsDesc:
		"Requests /models with the current profile's base URL and key; pick from the dropdown after fetching. Failures show the reason and manual entry keeps working.",
	fetchModelsDescInvalidated:
		"The base URL or key changed; click “Fetch model list” to fetch again with the current profile, or keep typing the model name manually.",
	modelListPlaceholderFetch: "(click “Fetch model list” first)",
	fetchModelsBtn: "Fetch model list",
	fetchingBtn: "Fetching…",
	selectModelPlaceholder: "(select a model)",
	currentModelNotInList: "{model} (current entry, not in list)",
	fetchedModelsDesc: "Fetched {count} model(s); pick from the dropdown or keep typing manually.",
	noticeFetchedModels: "GlossNote: fetched {count} model(s)",
	fetchFailedDesc: "Fetch failed: {msg}. You can keep typing the model name manually.",
	noticeFetchFailed: "Failed to fetch the model list: {msg}",
	favoritesName: "Favorite models",
	favoritesDesc:
		"{count} saved; pick one from the dropdown to set it as the current profile's model.",
	favoritesDescEmpty: "None saved yet. Click “Fetch model list” above and they are collected automatically.",
	selectFavoritePlaceholder: "(select a favorite model)",
	clearFavoritesBtn: "Clear favorites",
	noticeModelSet: "GlossNote: current profile's model set to {model}",
	noticeFavoritesCleared: "GlossNote: favorite models cleared",
	temperatureName: "Temperature",
	temperatureDesc: "Current profile's temperature. 0 is more rigorous, 1 more divergent. 0.5–0.8 is recommended for study Q&A.",
	systemPromptName: "System prompt",
	systemPromptDesc:
		"Current profile's system prompt, which sets the answer style. The default explains by: intuition → definition → numeric example → confusable concepts → why/cost → your context → one-line summary.",
	restoreDefaultBtn: "Restore default",
	// 提问模板（0.5.1）：设置页管理 + 面板 / 选择器；预设文案种子时落盘
	templatesName: "Question templates",
	templatesDesc:
		"Type / in the ask window input to pick a template; it is inserted into the input box for you to edit and send manually (no template buttons in the panel). In a template prompt, {{selection}} expands to the selected text, {{paragraph}} to its paragraph, and {{question}} to what you already typed outside the /query. The five presets are examples and can be edited or deleted.",
	addTemplateBtn: "Add template",
	restoreTemplatesBtn: "Restore presets",
	restoreTemplatesConfirm:
		"Restore the five preset templates (Explain / Example / Counterexample / Self-test / Flashcard)? Presets you edited will be reset and deleted ones added back; templates you created yourself are kept.",
	noticeTemplatesRestored: "GlossNote: preset templates restored",
	templatesEmpty: "No templates yet. Add one, or restore the presets.",
	templateNamePlaceholder: "Template name (filter by typing after /)",
	templateNameAria: "Template name",
	templatePromptPlaceholder:
		"Prompt inserted into the input box; {{selection}} {{paragraph}} {{question}} are expanded on insert",
	templatePromptAria: "Template prompt",
	deleteTemplateAria: "Delete template “{name}”",
	deleteTemplateConfirm:
		"Delete template “{name}”? Presets can be restored with “Restore presets”; a template you wrote yourself cannot be recovered.",
	noticeTemplateAdded: "GlossNote: template “{name}” added; fill in its prompt",
	noticeTemplateDeleted: "GlossNote: template “{name}” deleted",
	templateNewName: "New template",
	templateUnnamed: "Untitled template",
	pickerAria: "Question templates",
	pickerEmpty: "No matching template (Esc to close)",
	pickerHint: "↑↓ select · Enter insert · Esc close",
	tplExplainName: "Explain",
	tplExplainPrompt:
		"Explain this: {{selection}}\nStart from my likely intuition, then give a one-sentence definition, a concrete numeric example, the concepts it is easily confused with, and why it is designed this way (with the trade-offs). End with a one-sentence summary.",
	tplExampleName: "Example",
	tplExamplePrompt:
		"Give a concrete example of {{selection}} and walk through it step by step with real numbers, then say what the example shows and where it breaks down.",
	tplCounterexampleName: "Counterexample",
	tplCounterexamplePrompt:
		"Give a counterexample or boundary case for {{selection}}: where does it fail, stop holding, or mislead? Explain exactly which assumption breaks.",
	tplSelfTestName: "Self-test",
	tplSelfTestPrompt:
		"Quiz me on {{selection}}: ask 3 questions from easy to hard, one at a time, and wait for my answer before revealing or grading it.",
	tplFlashcardName: "Flashcard",
	tplFlashcardPrompt:
		"Turn {{selection}} into review flashcards: front = a question that tests understanding (not just recall), back = a concise answer with one concrete example. One card per key point.",

	clearSessionName: "Clear saved conversation",
	clearSessionDesc:
		"Deletes only the locally saved conversation (selection/Q&A/draft), without touching any API key. If the panel is still open, the in-memory conversation may be saved again; close the panel first.",
	clearSessionBtn: "Clear session only",
	clearSessionConfirm: "Clear the saved conversation? API keys are unaffected.",
	clearSessionConfirmBtn: "Clear session",
	noticeSessionCleared: "GlossNote: saved conversation cleared",
	clearKeyName: "Clear API keys",
	clearKeyDesc: "Clears only keys, without touching the saved conversation. Clear the current profile's key or all profiles' keys.",
	clearCurrentKeyBtn: "Clear current key",
	clearCurrentKeyConfirm: "Clear the API key of profile “{name}”? The conversation is unaffected.",
	noticeCurrentKeyCleared: "GlossNote: current profile's API key cleared",
	clearAllKeysBtn: "Clear all keys",
	clearAllKeysConfirm: "Clear the API keys of all profiles? The conversation is unaffected; this cannot be undone.",
	clearAllKeysConfirmBtn: "Clear all keys",
	clearKeyConfirmBtn: "Clear key",
	noticeAllKeysCleared: "GlossNote: all API keys cleared",
	diagnosticsName: "Copy diagnostics",
	diagnosticsDesc:
		"Copies version/profile/endpoint host/model/conversation turns/last error, without keys or note content. No telemetry.",
	noticeDiagnosticsCopied: "GlossNote: diagnostics copied (no key or note content)",
	noticeDiagnosticsCopyFailed: "GlossNote: copy failed; diagnostics:\n{text}",
	testConnectionName: "Test connection",
	testConnectionDesc: "Requests the model list from the current profile's endpoint to verify the base URL and key.",
	testBtn: "Test",
	testingBtn: "Testing…",
	noticeConnectionFailed: "Connection failed: {msg}",

	// AI 接口错误
	errNoBaseUrl: "No base URL yet; fill it in under GlossNote settings",
	errNoModel: "No model name yet; fill it in under GlossNote settings",
	errNoApiKey: "No API key yet; fill it in under GlossNote settings (local Ollama may leave it empty)",
	errTimeout: "Request timed out (no data for {seconds} seconds); check the network or whether the local service is running",
	errNetwork:
		"Network request failed; check the base URL and network (is local Ollama running?): {msg}",
	errNetworkModels: "Network request failed (is local Ollama running?): {msg}",
	errHttp: "Endpoint returned HTTP {status}: {detail}",
	errNoStreamBody: "The endpoint returned no streaming data (response.body is empty)",
	errEndpoint: "Endpoint returned an error: {msg}",
	reasoningCapNote:
		"\n\n(Reasoning reached the display cap of {max} characters; the rest is not shown)",
	errEmptyAnswerFinish:
		"The endpoint returned an empty answer (finish_reason={reason}); try another model or check the endpoint settings",
	answerCapNote: "\n\n(Answer reached the output cap of {max} characters; stopped receiving)",
	answerTruncatedLength: "\n\n(Answer was truncated by the length limit, finish_reason=length)",
	answerTruncatedFilter:
		"\n\n(Answer was truncated by content filtering, finish_reason=content_filter)",
	errConnectTimeout:
		"Connection timed out (30 seconds); check the base URL and network (is local Ollama running?)",
	errNotJson:
		"The endpoint did not return JSON (maybe an HTML login or proxy error page); check the base URL",
	errModelsEmpty: "The endpoint returned an empty model list; you can keep typing the model name manually",

	// 端点兼容（0.5.2）：能力检测 / 错误分类指引 / 自动重试
	capabilityName: "Detected endpoint capability",
	capabilityDesc: "Guessed from the current profile's base URL and model name only (no extra probe request); “Test connection” below verifies /models for real.",
	providerKindDeepseek: "DeepSeek",
	providerKindOpenai: "OpenAI",
	providerKindOllama: "Ollama (local)",
	providerKindCustom: "Custom OpenAI-compatible endpoint",
	capYes: "yes",
	capNo: "no",
	providerSummary: "Detected: {kind} · /models: {models} · streaming: {stream} · reasoning: {reasoning}.",
	providerNoteDeepseek: "API key required; deepseek-reasoner streams reasoning, deepseek-chat does not.",
	providerNoteOpenai: "API key required; the preset model gpt-4o-mini is just a starting point — change it to any model your key can use. Reasoning text is shown only if the endpoint streams reasoning_content.",
	providerNoteOllama: "Key may be empty; if requests fail with network/CORS errors start Ollama with OLLAMA_ORIGINS=*; watch num_ctx for long notes.",
	providerNoteCustom: "Unknown provider: assumed OpenAI-compatible. If /models fails, type the model name manually; streaming needs SSE + CORS support.",
	providerNoteMissingV1: "This base URL does not end with /v1 — OpenAI/Ollama usually need it (e.g. https://api.openai.com/v1).",
	providerNoteInvalidUrl: "The base URL cannot be parsed yet; fill in a full address like https://api.deepseek.com or http://localhost:11434/v1.",
	errGuideAuth: "Next step: check the API key in this profile (and that it belongs to this endpoint's host); retrying with the same key will not help.",
	errGuideModelNotFound: "Next step: check the model name, or fetch the model list in settings and pick one that exists.",
	errGuideRateLimit: "Next step: wait a bit and send again; if it keeps happening, check the provider's quota/balance or switch profiles.",
	errGuideContextLength: "Next step: shorten the conversation — turn off “Full note”, clear the conversation, or select a shorter passage.",
	errGuideNetwork: "Next step: check the network and base URL (for local Ollama: is it running, and was it started with OLLAMA_ORIGINS=*?).",
	errGuideCors: "Next step: the endpoint blocked the browser request (CORS). For Ollama restart it with OLLAMA_ORIGINS=*; for a custom endpoint, check its CORS settings.",
	errGuideTimeout: "Next step: check the network / whether the local service is stuck loading the model, then send again.",
	errGuideServer: "Next step: the provider had a server-side problem; wait a bit and send again, or switch profiles.",
	errGuideBadResponse: "Next step: check the base URL (missing /v1? login/proxy page?) — this may not be an OpenAI-compatible endpoint.",
	errGuideUnknown: "Next step: check the base URL, model name and key in settings, or run “Test connection” there.",
	retryingNotice: "Request failed ({msg}); nothing was received yet, so retrying once automatically…",

	// 对话组装 / 模型列表 / 诊断（chat.ts）
	ctxSection: "[Section] {path}",
	ctxPdfSource: "[PDF source] {file}{page}",
	pdfPageSuffix: " · page {page}",
	pdfPageUnknown: " · page unknown",
	ctxSelected: "[Selected text]\n{text}",
	ctxFragment: "[Extra context fragment {n} · {source}]\n{text}",
	ctxParagraph: "[Paragraph]\n{text}",
	ctxFullNote: "[Full note]\n{text}",
	ctxQuestion: "[My question]\n{text}",
	ctxFullNoteTruncated: "\n… (full note too long; truncated)",
	errNotExpectedJson:
		"The endpoint did not return the expected JSON (maybe an HTML login or proxy error page); check the base URL",
	errMissingDataArray:
		"The endpoint response has no data array; it may not be an OpenAI-compatible endpoint. Check the base URL",
	modelsEmptyUnverified:
		"The endpoint is reachable, but the model list is empty, so model “{model}” is unverified and asking may fail",
	modelsNotInList: "Connected, but model “{model}” is not in the model list. Available models: {list}",
	listJoiner: ", ",
	modelsOk: "Connected; model “{model}” is available",
	ollamaWarning:
		"⚠ This is an Ollama endpoint and this send is estimated at about {tokens} tokens, over Ollama's common context window (about {ctx} when num_ctx is not raised). The overflow may be silently truncated, as if the model never saw it. Consider turning off “Full note”, shortening the conversation, or raising num_ctx in Ollama.",
	diagProfile: "Profile: {name}",
	diagHost: "Endpoint host: {host}",
	diagHostMissing: "(not set / unparseable)",
	diagModel: "Model: {model}",
	diagNotSet: "(not set)",
	diagTurns: "Conversation turns: {count}, full note: {full}",
	diagOn: "on",
	diagOff: "off",
	diagLastError: "Last error: {error}",
	diagNone: "none",

	// Callout / 钉回提示（markdown.ts）
	calloutTitle: "AI Q&A",
	calloutSelection: "*Selection: {text}*",
	calloutQuestion: "**Q:** {text}",
	pinHintEnd: "Will be appended to the end of the note",
	pinHintAmbiguous: "Paragraph location is not unique; pinning will ask first",
	pinHintUnclosedFence: "Selection is inside an unclosed code block; pinning will ask first",
	pinHintMoved: " (moved past code block/table/properties)",
	pinHintParagraph: "Will be inserted after line {line} (below the paragraph){moved}",
	pinHintLine: "Will be inserted after line {line}{moved}",
	pinHintSection: "End of section “{title}” (after line {line}){moved}",

	// 配置默认名（profiles.ts）
	profileDefaultName: "Default",
	profileUnnamed: "Untitled profile",

	// 默认系统提示词
	systemPromptDefault: `You are a study assistant. The user selects text while reading their own technical notes and asks you about it.
Follow this explanation standard when answering:
1. First meet the user's intuition or the understanding implied by the question, pointing out what is right and what is missing;
2. Give a one-sentence definition;
3. Walk through it with concrete numbers or a small example instead of only abstract concepts;
4. Distinguish easily confused neighboring concepts;
5. Explain why it is designed this way and what the trade-offs are;
6. Connect to the context of the user's notes (section, paragraph) or what they have already learned where possible;
7. End with a one-sentence summary.
Answer in the language of the question, and explain terms in plain language the first time they appear. Do not invent interfaces, functions or data that do not exist; say so when you are unsure.`,
} as const;

export type StringKey = keyof typeof en;

const zh: Record<StringKey, string> = {
	askAi: "问 AI",
	cancel: "取消",
	delete: "删除",
	copy: "复制",

	ribbonTooltip: "GlossNote 提问面板",
	cmdOpenPanel: "打开提问面板",
	cmdAskSelection: "就选中文本提问",
	cmdAskPdf: "就 PDF 文本提问（粘贴文本 / 填页码）",
	cmdAddFragment: "把选中文本加入上下文",
	addFragmentBtn: "+上下文",
	addFragmentTitle: "把这处选区加入已打开小窗的上下文（随首轮问题一起发送）",
	pdfAddToContextBtn: "加入上下文",
	pdfModalTitle: "就 PDF 文本提问",
	pdfModalDesc:
		"PDF 划词不可用时的兜底：粘贴文本并填页码。钉回会把问答追加到同名伴随笔记（paper.pdf → paper.md，没有则新建），并带 [[paper.pdf#page=N]] 页引用——PDF 本身钉不进去。",
	pdfPathLabel: "PDF 文件（仓库相对路径）",
	pdfPathDesc: "必须是仓库里已存在的 .pdf。",
	pdfPathPlaceholder: "如 papers/paper.pdf",
	pdfPageLabel: "页码",
	pdfPageDesc: "不知道就留空，引用不带页码（绝不猜页码）。",
	pdfPagePlaceholder: "如 3",
	pdfTextLabel: "选中 / 粘贴的文本",
	pdfTextDesc: "你想提问的那段文字。",
	pdfTextPlaceholder: "把 PDF 里的段落粘贴到这里…",
	pdfAskBtn: "就这段提问",
	noticePdfNotFound: "GlossNote：仓库里找不到这个 PDF：{path}，未载入",
	noticePdfTextEmpty: "GlossNote：先粘贴 PDF 文本",
	noticePdfPageInvalid: "GlossNote：页码须为正整数，不知道就留空",
	noticePinnedPdf: "已钉到伴随笔记 {note}，带 PDF 页引用 {citation}（默认收起）",
	pinHintPdf: "将追加到伴随笔记 {note}，带引用 {citation}（PDF 钉不进去；钉回位置不适用）",
	fullNotePdfTitle: "PDF 选区不可用（只发送选区文本 + 文件/页码来源）",
	pinPositionPdfTitle: "PDF 问答一律追加到伴随笔记，钉回位置不适用",
	previewPdf: "PDF 来源：{citation}；钉到伴随笔记 {note}",
	fragmentsLabel: "上下文片段（{count}/{max}）",
	fragmentsClear: "全部清除",
	fragmentsEmptyHint: "再选中其他文本，点「+上下文」（或运行加入上下文命令），可在发送前附带更多片段。",
	fragmentRemoveAria: "移除片段 {n}：{source}",
	noticeFragmentAdded: "GlossNote：已加入上下文（{count}/{max}），随首轮问题一起发送",
	noticeFragmentDuplicate: "GlossNote：这段已在上下文里（或就是主选区），未重复加入",
	noticeFragmentFullCount: "GlossNote：上下文片段最多 {max} 个，先移除一个再加",
	noticeFragmentFullChars: "GlossNote：上下文片段总计上限 {cap} 字符，先移除一个或选短一点的段落",
	noticeFragmentEmpty: "GlossNote：先选中一段文本",
	noticeFragmentLocked: "GlossNote：首轮问题已发送（或正在发送），上下文片段不能再改；换新对话才能换上下文",
	noticeFragmentAsMain: "GlossNote：已载入为主选区（小窗还没有选区），发送前可再加片段",
	confirmFragments: "还有 {count} 个上下文片段没有发送，{action}后将丢弃。确定吗？",
	previewFragments: "补充片段：{count} 个 · {chars} 字符 · {labels}",
	previewFragmentsNone: "补充片段：无",
	statsTitleFragments: "；片段约 {frag} tokens",
	attachImageBtn: "附图",
	attachImageTitle: "给这轮问题附一张图片（png/jpg/webp/gif，每张≤5MB，最多 4 张）。也可以直接粘贴到输入框、或把文件拖到小窗上。需要支持看图的模型。",
	imageRemoveAria: "移除图片 {name}",
	imagePrivacy: "图片只随这轮问题发送到 {host}。只存在内存里——不写入 data.json、不进保存的会话、不进笔记（钉回时只标注文件名）。后续追问不会重发图片，需要时重新附上。",
	imageAttachedNote: "附带图片：{names}",
	previewImages: "附带图片：{count} 张 · {size} · {names}（随这轮问题发送到 {host}；只存内存，不落盘）",
	previewImagesNone: "附带图片：无",
	statsTitleImages: "；图片约 {img} tokens（粗估）",
	pastedImageName: "粘贴的图片.png",
	noticeImageRejectedType: "GlossNote：「{name}」不是支持的图片格式（只收 png/jpg/webp/gif），未附上",
	noticeImageRejectedSize: "GlossNote：「{name}」超过单张 5MB 上限，未附上——先压缩或裁剪一下",
	noticeImageRejectedEmpty: "GlossNote：「{name}」是空文件，未附上",
	noticeImageRejectedCount: "GlossNote：每轮最多附 {max} 张图片，先移除一张再加",
	noticeImageRejectedTotal: "GlossNote：附带图片总计上限 10MB，先移除一张再加",
	noticeImageReadFailed: "GlossNote：读不了「{name}」，未附上",
	noticeImageWhileGenerating: "GlossNote：正在生成回答，生成完再附图",
	confirmImages: "还有 {count} 张附带图片没有发送，{action}后将丢弃（图片只存内存，无法恢复）。确定吗？",
	visionSupported: "模型「{model}」是已知支持看图的模型，图片将随这轮问题发送。",
	visionBlockedDeepseek: "DeepSeek 官方的 chat/reasoner 模型（deepseek-chat / deepseek-reasoner）是纯文本模型，看不了图片，所以没有发送。换一个支持看图的模型配置（如 OpenAI gpt-4o-mini，或 Ollama 的 llava / qwen2.5vl），或移除图片改用文字提问。",
	visionBlockedTextOnly: "模型「{model}」是已知纯文本模型，看不了图片，所以没有发送。换支持看图的模型（如 gpt-4o-mini），或移除图片。",
	visionBlockedNoModel: "当前配置还没有填模型，图片没有发送。先在设置里填一个支持看图的模型。",
	visionUnknownDeepseek: "DeepSeek 端点上的模型「{model}」不是已知看图模型（chat/reasoner 是纯文本）。发图可能被拒绝或被忽略。仍然发送吗？",
	visionUnknownOpenai: "模型「{model}」不是已知 OpenAI 看图模型（已知的有 gpt-4o / gpt-4o-mini / gpt-4.1 / gpt-5 / o3 / o4-mini）。端点可能拒绝或忽略图片。仍然发送吗？",
	visionUnknownOllama: "模型「{model}」不是已知 Ollama 看图模型（已知的有 llava、llama3.2-vision、qwen2.5vl、moondream、minicpm-v、gemma3）。纯文本本地模型会拒绝或忽略图片。仍然发送吗？",
	visionUnknownCustom: "这是自定义端点，模型「{model}」也不是已知看图模型，图片能否被接受未知——可能被拒绝或被静默忽略。仍然发送吗？",
	visionUnknownCustomVisionModel: "模型「{model}」看起来支持看图，但这是自定义端点，是否透传 image_url 未知——可能被拒绝或被静默忽略。仍然发送吗？",
	visionConfirmBtn: "仍然带图发送",
	visionConfirmCancelBtn: "取消，继续编辑",
	calloutImage: "*附带图片：{names}（图片未嵌入笔记）*",
	noticeSessionCapFragmentsDropped: "GlossNote：对话过长，本地保存时已省略 {count} 个上下文片段（面板里仍完整）",
	restoredPdfCompanionMissing: "（伴随笔记将在钉回时新建）",
	cmdMoveUp: "将批注上移一段",
	cmdMoveDown: "将批注下移一段",
	cmdContinue: "继续追问光标所在的批注",
	cmdExportFlashcardsVault: "导出批注为 Anki 闪卡 CSV（整个仓库）",
	cmdExportFlashcardsCurrent: "导出批注为 Anki 闪卡 CSV（当前笔记）",
	flashcardSource: "来源：{link}",
	flashcardsName: "Anki 闪卡导出",
	flashcardsDesc:
		"把已钉回的 GlossNote 批注（含旧版 [!ai]）导出成 Anki 闪卡：正面=问题，背面=回答+来源笔记链接，标签 glossnote，按「问题+来源」去重。CSV 写进仓库（覆盖上次导出），在 Anki 里用「文件 > 导入」即可。点按钮或运行命令才导出，笔记本身不会被修改。",
	flashcardPathName: "导出文件路径",
	flashcardPathDesc:
		"CSV 文件在仓库里的相对路径。留空用仓库根目录的 glossnote-flashcards.csv；缺 .csv 后缀会自动补上，指向 .obsidian 或含 .. 的路径会被拒绝。",
	flashcardExportVaultBtn: "导出整个仓库",
	flashcardExportCurrentBtn: "导出当前笔记",
	flashcardExportingBtn: "导出中…",
	noticeFlashcardExporting: "GlossNote：闪卡导出正在进行中",
	noticeFlashcardNoCurrentNote: "GlossNote：没有当前笔记可导出批注",
	noticeFlashcardBadPath:
		"GlossNote：导出路径「{path}」不合法，请用仓库内相对 .csv 路径（不含 ..、不在 .obsidian 里）",
	noticeFlashcardNone:
		"GlossNote：{scope}里没有找到已钉回的批注，未写入（上次导出保留）",
	flashcardScopeVault: "整个仓库",
	flashcardScopeCurrent: "当前笔记",
	noticeFlashcardExported:
		"GlossNote：已导出 {count} 张闪卡（{notes} 篇笔记、{annotations} 条批注，去重 {duplicates} 张）到 {path}{failed}",
	noticeFlashcardFailedNotes: "；{count} 篇笔记读取失败已跳过",
	noticeFlashcardWriteFailed: "GlossNote：写入闪卡 CSV 失败，未导出（{msg}）",
	continueBtn: "续问",
	continueTitle: "继续追问这段问答",
	noticeNoNoteFile: "GlossNote：找不到当前笔记文件",
	noticeContinueNoFile: "GlossNote：找不到原笔记文件",
	noticeMigrationWriteFailed:
		"GlossNote：旧版设置已迁移为模型配置，但写回 data.json 失败，请检查插件数据文件权限",
	noticeSecretMigrationFailed:
		"GlossNote：API Key 迁入 Obsidian SecretStorage 失败，Key 暂仍保存在 data.json，未丢失",
	floatPanelAria: "GlossNote 提问小窗，可拖动标题栏移动",
	floatHeaderTitle: "拖动移动小窗，双击最小化/展开",
	minimizeAria: "最小化小窗",
	minimizeTitle: "最小化（Esc 也可以，对话保留）",
	closeWindowAria: "关闭小窗",
	closeWindowTitle: "关闭小窗（未钉回问答会先确认）",
	noticeReadNoteFailed: "GlossNote：读取笔记失败（{msg}）",
	noticeSelectFirst: "GlossNote：先选中一段文本再提问",
	noticeOpenPanelFailed: "GlossNote：打开提问面板失败（{msg}）",
	noticeLoadSelectionFailed: "GlossNote：载入选区失败（{msg}）",
	noticePinNoFile: "GlossNote：找不到原笔记文件，未写入",
	noticeWriteFailed: "GlossNote：写入笔记失败，未保存（{msg}）",
	pinLocateFailedMsg:
		"没能唯一定位到选中文本所在的段落（阅读模式反查失败，或相同段落出现多次，或选区在未闭合代码块里）。要把这段问答追加到笔记末尾吗？",
	noticeCursorNotInAnnotation: "GlossNote：光标不在 GlossNote 批注里，无法续问",
	noticeParseAnnotationFailed: "GlossNote：没能解析这段批注的问答（格式可能被手改过），未载入",
	originalSelectionMissing: "（原选区未记录）",
	noticeMoveStuck: "GlossNote：光标不在批注里，或已到边界/标题处，挪不动",
	noticeMoveNoFile: "GlossNote：找不到原笔记文件，批注未移动",
	noticeMoveFailed: "GlossNote：移动批注失败，笔记未修改（{msg}）",
	noticeMoveBoundary: "GlossNote：已到边界或标题处，挪不动",
	noticeAppendFailed: "GlossNote：追加到文末失败，未保存（{msg}）",

	emptyHint: "在笔记或 PDF 里选中文本，点「问 AI」提问。",
	setupHint: "还没配置 API Key。填好接口地址和 Key（本地 Ollama 可留空）后就能提问。",
	goSettings: "去设置",
	inputPlaceholder: "输入问题，Enter 发送；输入 / 调用模板",
	inputAria: "向 AI 提问",
	fullNoteTitle: "默认只发选区+段落+标题；打开附带整篇（上限 60000 字符），首轮发送后锁定",
	fullNoteAria: "带整篇笔记",
	fullNoteLabel: "带整篇",
	pinPositionAria: "钉回位置",
	pinPositionTitle: "问答钉回原文的位置",
	pinPosParagraph: "段落下",
	pinPosLine: "选区行下",
	pinPosSection: "小节末尾",
	pinPosEnd: "笔记末尾",
	previewLabel: "预览",
	clearBtn: "清空",
	clearAria: "清空当前对话",
	clearTitle: "结束当前对话（小窗保持打开）",
	pinBtn: "钉到笔记",
	sendBtn: "发送",
	stopBtn: "停止",
	sendAria: "发送问题（生成中为停止）",
	restoredSavedAt: "（保存于 {when}）",
	restoredBanner: "已恢复 {count} 轮对话{when}",
	restoredFileMissing: "（原笔记不存在，钉回会失败）",
	noticeRestored: "GlossNote：已恢复上次对话（{count} 轮）",
	questionPrefix: "问：",
	noticePinningWaitSelection: "GlossNote：正在钉回笔记，稍后再换选区提问",
	noticePinningWaitContinue: "GlossNote：正在钉回笔记，稍后再续问",
	actionSwitchSelection: "换新选区提问",
	actionContinue: "续问已钉回批注",
	actionClear: "清空",
	actionClosePanel: "关闭面板",
	continuedBanner: "已载入 {count} 轮已钉回问答，再钉只写新增。",
	noticeContinued: "GlossNote：已载入 {count} 轮问答，可继续追问",
	previewEmpty: "划词提问后，这里显示本轮将发送的上下文。",
	previewSendTo: "发送到：{name} · {model}",
	modelNotSetParen: "（未填模型）",
	modelNotSet: "未填",
	previewContext: "选区：{sel} 字符；段落：{para} 字符；标题路径：{head}",
	headingNone: "（无）",
	previewFullOn: "整篇：开，约 {chars} 字符",
	previewFullOff: "整篇：关（不发送整篇笔记）",
	previewHistory: "历史：{count} 轮 · 约 {tokens} tokens（估算）",
	previewQuestion: "本轮问题：{chars} 字符",
	previewTotal: "本轮发送总估算：约 {tokens} tokens（约 2 字符 ≈ 1 token，非真实计费）",
	statsApprox: "约 {tokens} tokens",
	statsTitle: "历史 {count} 轮约 {hist} tokens",
	statsTitleFull: "；整篇约 {full} tokens",
	statsTitleSuffix: "（估算，详情点「预览」）",
	confirmGenerating: "正在生成回答，{action}会中断生成并丢弃当前对话。确定吗？",
	confirmUnsaved: "还有 {count} 轮问答没有钉回笔记，{action}后将丢弃。确定吗？",
	confirmDraft: "输入框里有未发送的问题，{action}后将丢弃。确定吗？",
	confirmDiscardBtn: "确定{action}，丢弃问答",
	keepConversation: "保留当前对话",
	noticeSessionCapDropped:
		"GlossNote：对话过长，本地保存时已省略最旧的 {count} 轮未钉回问答（面板里仍完整，钉回笔记不受影响）",
	noticeSessionSaveFailed: "GlossNote：会话保存失败，重启后可能无法恢复（{msg}）",
	noticeSessionDiscardFailed: "GlossNote：丢弃会话失败（{msg}）",
	noticeSelectFirstAsk: "先选中一段文本，点「问 AI」再提问",
	noticeTypeQuestion: "先输入问题再发送",
	reasoningSummary: "思考过程（默认折叠，不钉回笔记）",
	thinking: "思考中…",
	announceGenerating: "正在生成回答",
	announceDone: "回答已完成",
	announceStopped: "已停止生成",
	trimNote:
		"本次发送已裁剪中间 {trimmed} 轮问答（全部历史估算约 {total} tokens，实际发送估算约 {sent} tokens）；面板完整记录未删除。",
	overThresholdNote:
		"对话历史估算约 {total} tokens，已超过 {threshold} 阈值，但只有首轮+最近轮次、无中间轮次可裁，本次全量发送。",
	stoppedMark: "（已停止）",
	errorEmptyAnswer: "接口返回了空回答，换个模型或检查接口设置",
	errorPrefix: "出错了：{msg}",
	noticePrefix: "GlossNote：{msg}",
	noticeFullNoteMissing: "GlossNote：原笔记文件不存在，本轮未带整篇笔记",
	noticePinWhileGenerating: "正在生成回答，先点「停止」或等生成完成再钉回",
	noticeNothingToPin: "还没有可保存的问答",
	noticePinnedEnd: "已追加到笔记末尾（默认收起，点开查看）",
	noticePinned: "已钉到笔记（默认收起，点开查看）",
	noticePinCancelled: "未写入笔记，问答还在面板里，可改位置后重试",
		confirmAppendBtn: "追加到文末",
	confirmCancelNoWrite: "取消，不写入",

	// 答案写回正文（0.6.1）：每轮回答下的替换/插入、diff 预览、撤销
	applyReplaceBtn: "替换选区",
	applyInsertParagraphBtn: "插入段落后",
	applyInsertSelectionBtn: "插入选区后",
	applyActionsAria: "把这轮回答写进笔记正文",
	applyModeReplace: "用这轮回答替换选区",
	applyModeInsertParagraph: "把这轮回答插入段落后",
	applyModeInsertSelection: "把这轮回答插入选区后",
	diffTitle: "{mode} — {file}",
	diffHint: "以 - 开头的行会被删除，+ 开头的行会被加入。点确认之前不会写入任何内容。",
	diffConfirmBtn: "确认写入",
	diffCancelBtn: "取消，不写入",
	undoApplyBtn: "撤销写入",
	undoApplyTitle: "撤销上一次答案写入（{file}）；笔记之后没再改过才能撤销",
	cmdUndoApply: "撤销上一次答案写入正文",
	noticeApplyDone: "GlossNote：已写入笔记；可用面板里的「撤销写入」或命令面板撤销",
	noticeApplyCancelled: "未写入笔记，回答还在面板里",
	noticeApplyNoFile: "GlossNote：原笔记文件不存在，未写入",
	noticeApplyFailed: "GlossNote：写入笔记失败，未做任何改动（{msg}）",
	noticeApplyChanged:
		"GlossNote：预览期间笔记已被改动，未写入；再点一次写入按钮按当前文本重新预览",
	noticeApplyRefusedEmpty: "GlossNote：这轮回答是空的，没有可写入的内容",
	noticeApplyRefusedSelectionNotFound:
		"GlossNote：选区文本已不在原段落里（笔记可能被改过），未写入——重新划词再试",
	noticeApplyRefusedSelectionAmbiguous:
		"GlossNote：选区文本在段落里出现多次，位置不唯一，未写入——划一段更长、唯一的文本再试（阅读模式分不清是哪一处）",
	noticeApplyRefusedParagraphNotFound:
		"GlossNote：找不到原段落（提问后笔记可能被改过），未写入——重新划词再试",
	noticeApplyRefusedParagraphAmbiguous:
		"GlossNote：同一段落在笔记里出现多次，位置不唯一，未写入——在编辑模式划词提问，位置才精确",
	noticeApplyRefusedDrift:
		"GlossNote：选区或段落自提问后已变化（漂移），未写入——重新划词再试",
	noticeApplyRefusedUnsafe:
		"GlossNote：段落尾在未闭合的代码块里，没有安全的插入位置，未写入",
	noticeUndoNone: "GlossNote：没有可撤销的答案写入",
	noticeUndoDone: "GlossNote：已撤销，笔记恢复到写入之前",
	noticeUndoChanged:
		"GlossNote：该笔记自写入后又被改过，撤销会覆盖新编辑，未恢复。可在编辑器里手动撤销，或把笔记恢复到写入后的状态再重试",
	noticeUndoNoFile: "GlossNote：那次写入的笔记已不存在，无法撤销",
	noticeUndoFailed: "GlossNote：撤销失败，笔记未改动（{msg}）",

	settingsTitle: "GlossNote 设置",
	settingsIntro:
		"使用 OpenAI 兼容接口，可保存多套模型配置（地址/模型/Key/提示词/温度成套切换），模型配置与常用模型只在设置里切换，浮窗只管问答。提问时，选中文本、所在段落和标题路径会发送到当前配置的接口地址；开启「带整篇」时还会发送整篇笔记（上限 60000 字符）。附带图片只随那一轮问题发送到接口、只存内存（不写入 data.json 或笔记，钉回只标注文件名）。各配置的 API Key 与当前提问会话（选区、问答、草稿）只保存在本地插件数据 data.json 中，点面板「清空」或「关闭」会丢弃会话。",
	languageName: "语言 (Language)",
	languageDesc:
		"界面语言。自动跟随 Obsidian 的语言（中文显示中文，其余显示英文）。设置页立即生效；提问小窗重新打开后生效，命令名需重载插件后生效。",
	languageAuto: "自动（跟随 Obsidian）",
	languageEn: "English",
	languageZh: "中文",
	profilesName: "模型配置",
	profilesDesc:
		"共 {count} 套，下面编辑的是当前配置「{name}」。每套配置的地址、模型、Key、系统提示词、温度互相独立。",
	noticeSwitchedProfile: "GlossNote：已切换到配置「{name}」",
	addProfileBtn: "新增（复制当前）",
	profileCopyName: "{name} 副本",
	noticeProfileAdded:
		"GlossNote：已新增配置「{name}」（含复制的 API Key），改名/改模型后即可切换使用",
	deleteProfileBtn: "删除当前配置",
	deleteProfileConfirm:
		"删除配置「{name}」？它的接口地址、模型和 API Key 会一并删除，无法恢复。其他配置和当前对话不受影响。",
	noticeKeepOneProfile: "GlossNote：至少保留一套配置，不能删除最后一套",
	noticeProfileDeleted: "GlossNote：已删除配置「{name}」，当前为「{current}」",
	profileNameLabel: "配置名称",
	profileNameDesc: "给当前配置起个好认的名字，如「DeepSeek 深度思考」「本地 Ollama」。清空重打时旧名保留，输入新名即生效。",
	profileNamePlaceholder: "如 DeepSeek",
	presetName: "快速预设",
	presetDesc: "一键新建或切换到常用服务（DeepSeek / OpenAI / 本地 Ollama）的配置，不会改动/清空其他配置的 Key；新配置的 Key 仍需自己填，预设模型（如 OpenAI 的 gpt-4o-mini）之后可改。",
	presetOllamaName: "本地 Ollama",
	noticePresetOllamaCreated:
		"GlossNote：已新建「本地 Ollama」配置并切换（原配置和它的 Key 原样保留）；模型名改成你本地已拉取的",
	noticePresetCreated: "GlossNote：已新建「{name}」配置并切换，请填写 API Key",
	presetLocalKeyWarn:
		"注意：这套配置里存有 API Key，会随请求发往本地/局域网地址，不需要请手动清空。",
	noticePresetSwitched:
		"GlossNote：已切换到已有配置「{name}」（模型 {model}，原有设置未改动）{warn}",
	baseUrlName: "接口地址 (Base URL)",
	baseUrlDesc:
		"当前配置的地址。DeepSeek: https://api.deepseek.com ；OpenAI: https://api.openai.com/v1 ；Ollama: http://localhost:11434/v1。换到不同端点（协议/主机/端口任一变化）并失焦提交时会自动清空本配置的 API Key（防旧 Key 发往新端点）；打字未失焦不落盘，非 HTTPS 公网地址会要求确认。",
	noticeKeyClearedHostChange:
		"GlossNote：接口端点已更换，本配置的 API Key 已自动清空，请填新端点的 Key",
	insecureConfirm:
		"地址「{url}」是非 HTTPS 公网地址：API Key 和笔记内容会明文传输，可能被窃听。确定使用吗？",
	insecureConfirmBtn: "我知道风险，使用",
	insecureCancelBtn: "取消，恢复原地址",
	apiKeyName: "API Key",
	apiKeyDesc:
		"当前配置的 Key，自己填，插件不会上传到别处。Obsidian 1.11.4+ 存入本机 SecretStorage（data.json 只留引用，同步 .obsidian 不带 Key，换设备需重填）；旧版回退 data.json 明文。本地 Ollama 可留空。把接口地址换到不同端点（协议/主机/端口）并失焦提交时会自动清空（防旧 Key 发往新端点）。",
	modelManualName: "模型名（手动填写）",
	modelManualDesc: "如 deepseek-chat、deepseek-reasoner、qwen3:8b。也可以用下面下拉从接口获取后选择。",
	fetchModelsName: "从接口获取模型列表",
	fetchModelsDesc:
		"用当前配置的接口地址和 Key 请求 /models，拉到后在下拉里选；拉取失败会显示原因，手动填写不受影响。",
	fetchModelsDescInvalidated:
		"接口地址或 Key 已修改，点「获取模型列表」按当前配置重新拉取；也可继续手动填写模型名。",
	modelListPlaceholderFetch: "（先点「获取模型列表」）",
	fetchModelsBtn: "获取模型列表",
	fetchingBtn: "获取中…",
	selectModelPlaceholder: "（请选择模型）",
	currentModelNotInList: "{model}（当前填写，不在列表中）",
	fetchedModelsDesc: "已获取 {count} 个模型，在下拉里选择，或继续手动填写。",
	noticeFetchedModels: "GlossNote：已获取 {count} 个模型",
	fetchFailedDesc: "获取失败：{msg}。可继续手动填写模型名。",
	noticeFetchFailed: "获取模型列表失败：{msg}",
	favoritesName: "常用模型",
	favoritesDesc: "已收藏 {count} 个，在下拉里选一个设为当前配置的模型。",
	favoritesDescEmpty: "暂无收藏。点上方「获取模型列表」后会自动收录。",
	selectFavoritePlaceholder: "（选择常用模型）",
	clearFavoritesBtn: "清空收藏",
	noticeModelSet: "GlossNote：当前配置模型已设为 {model}",
	noticeFavoritesCleared: "GlossNote：常用模型收藏已清空",
	temperatureName: "温度 (Temperature)",
	temperatureDesc: "当前配置的温度。0 更严谨，1 更发散。学习问答建议 0.5~0.8。",
	systemPromptName: "系统提示词",
	systemPromptDesc:
		"当前配置的系统提示词，决定回答风格。默认按「接直觉→定义→数字例子→区分易混→为什么/代价→接上下文→一句话收尾」解释。",
	restoreDefaultBtn: "恢复默认",
	templatesName: "提问模板",
	templatesDesc:
		"在提问小窗输入框里打 / 即可挑选模板，选中的模板会填进输入框，你可再编辑、手动发送（面板里没有模板按钮）。模板内容里 {{selection}} 展开为选中文本，{{paragraph}} 为所在段落，{{question}} 为你已在 /查询 之外打好的文字。下面 5 条预设只是示例，可改可删。",
	addTemplateBtn: "新增模板",
	restoreTemplatesBtn: "恢复预设",
	restoreTemplatesConfirm:
		"恢复 5 条预设模板（解释 / 举例 / 反例 / 自测 / 复习卡）？改过的预设会重置、删掉的会补回；你自己新建的模板保留不动。",
	noticeTemplatesRestored: "GlossNote：预设模板已恢复",
	templatesEmpty: "暂无模板。新增一条，或恢复预设。",
	templateNamePlaceholder: "模板名（打 / 后按名字过滤）",
	templateNameAria: "模板名称",
	templatePromptPlaceholder:
		"插入输入框的提示词；{{selection}} {{paragraph}} {{question}} 插入时展开",
	templatePromptAria: "模板内容",
	deleteTemplateAria: "删除模板「{name}」",
	deleteTemplateConfirm:
		"删除模板「{name}」？预设可用「恢复预设」找回；自己写的模板删了无法恢复。",
	noticeTemplateAdded: "GlossNote：已新增模板「{name}」，填好内容即可用",
	noticeTemplateDeleted: "GlossNote：已删除模板「{name}」",
	templateNewName: "新模板",
	templateUnnamed: "未命名模板",
	pickerAria: "提问模板",
	pickerEmpty: "没有匹配的模板（Esc 关闭）",
	pickerHint: "↑↓ 选择 · Enter 插入 · Esc 关闭",
	tplExplainName: "解释",
	tplExplainPrompt:
		"请解释：{{selection}}\n先接住我可能的直觉，再给一句话定义、一个具体数字例子、容易混淆的相近概念，以及为什么这样设计（代价是什么）。最后用一句话收尾。",
	tplExampleName: "举例",
	tplExamplePrompt:
		"请给 {{selection}} 一个具体例子，用真实数字一步步走一遍，再说明这个例子说明了什么、在哪里会失效。",
	tplCounterexampleName: "反例",
	tplCounterexamplePrompt:
		"请给 {{selection}} 一个反例或边界情况：它在哪里失效、不成立或容易误导？具体指出是哪条假设被打破了。",
	tplSelfTestName: "自测",
	tplSelfTestPrompt:
		"请就 {{selection}} 考我：出 3 道由易到难的题，一次只问一道，等我回答后再公布答案并批改。",
	tplFlashcardName: "复习卡",
	tplFlashcardPrompt:
		"请把 {{selection}} 做成复习卡：正面是考理解的问题（不要只考记忆），背面是简洁答案加一个具体例子。每个关键点一张卡。",

	clearSessionName: "清除已保存会话",
	clearSessionDesc:
		"只删本地保存的对话（选区/问答/草稿），不动任何 API Key。面板还开着时内存里的对话可能再次保存，建议先关面板再清。",
	clearSessionBtn: "仅清会话",
	clearSessionConfirm: "清除已保存的对话会话？API Key 不受影响。",
	clearSessionConfirmBtn: "清除会话",
	noticeSessionCleared: "GlossNote：已清除保存的会话",
	clearKeyName: "清除 API Key",
	clearKeyDesc: "只清 Key，不动已保存会话。可只清当前配置，或清全部配置。",
	clearCurrentKeyBtn: "清当前配置 Key",
	clearCurrentKeyConfirm: "清除配置「{name}」的 API Key？会话不受影响。",
	noticeCurrentKeyCleared: "GlossNote：当前配置的 API Key 已清除",
	clearAllKeysBtn: "清全部 Key",
	clearAllKeysConfirm: "清除全部配置的 API Key？会话不受影响，此操作无法恢复。",
	clearAllKeysConfirmBtn: "清除全部 Key",
	clearKeyConfirmBtn: "清除 Key",
	noticeAllKeysCleared: "GlossNote：全部 API Key 已清除",
	diagnosticsName: "复制诊断信息",
	diagnosticsDesc: "复制版本/配置/接口主机/模型/会话轮次/最近错误，不含 Key 与笔记内容，无遥测。",
	noticeDiagnosticsCopied: "GlossNote：诊断信息已复制（不含 Key 与笔记内容）",
	noticeDiagnosticsCopyFailed: "GlossNote：复制失败，诊断信息：\n{text}",
	testConnectionName: "测试连接",
	testConnectionDesc: "用当前配置向接口地址请求模型列表，验证地址和 Key 是否可用。",
	testBtn: "测试",
	testingBtn: "测试中…",
	noticeConnectionFailed: "连接失败：{msg}",

	errNoBaseUrl: "还没有填接口地址，请到 GlossNote 设置里填写",
	errNoModel: "还没有填模型名，请到 GlossNote 设置里填写",
	errNoApiKey: "还没有填 API Key，请到 GlossNote 设置里填写（本地 Ollama 可留空）",
	errTimeout: "请求超时（{seconds} 秒没收到数据），检查网络或本地服务是否正常",
	errNetwork: "网络请求失败，检查接口地址和网络（本地 Ollama 是否已启动？）：{msg}",
	errNetworkModels: "网络请求失败（本地 Ollama 是否已启动？）：{msg}",
	errHttp: "接口返回 HTTP {status}：{detail}",
	errNoStreamBody: "接口没有返回流式数据（response.body 为空）",
	errEndpoint: "接口返回错误：{msg}",
	reasoningCapNote: "\n\n（思考过程已达到显示上限 {max} 字符，后续不再显示）",
	errEmptyAnswerFinish: "接口返回了空回答（finish_reason={reason}），换个模型或检查接口设置",
	answerCapNote: "\n\n（回答已达到输出上限 {max} 字符，已停止接收）",
	answerTruncatedLength: "\n\n（回答被长度上限截断，finish_reason=length）",
	answerTruncatedFilter: "\n\n（回答被内容过滤截断，finish_reason=content_filter）",
	errConnectTimeout: "连接超时（30 秒），检查接口地址和网络（本地 Ollama 是否已启动？）",
	errNotJson: "接口返回的不是 JSON（可能是 HTML 登录页或代理错误页），检查接口地址",
	errModelsEmpty: "接口返回的模型列表为空，可继续手动填写模型名",

	capabilityName: "检测到的端点能力",
	capabilityDesc: "只按当前配置的接口地址和模型名推测（不发额外探测请求）；下面「测试连接」会真实验证 /models。",
	providerKindDeepseek: "DeepSeek",
	providerKindOpenai: "OpenAI",
	providerKindOllama: "Ollama（本地）",
	providerKindCustom: "自定义 OpenAI 兼容端点",
	capYes: "支持",
	capNo: "不支持",
	providerSummary: "检测为：{kind} · /models：{models} · 流式：{stream} · 思考过程：{reasoning}。",
	providerNoteDeepseek: "需要 API Key；deepseek-reasoner 会流式返回思考过程，deepseek-chat 不会。",
	providerNoteOpenai: "需要 API Key；预设模型 gpt-4o-mini 只是起点，可改成你的 Key 能用的任何模型。思考过程只在端点流式返回 reasoning_content 时才显示。",
	providerNoteOllama: "Key 可留空；若报网络/CORS 错误，用 OLLAMA_ORIGINS=* 启动 Ollama；长笔记注意 num_ctx。",
	providerNoteCustom: "未知服务商：按 OpenAI 兼容假设。/models 拉不到就手动填模型名；流式需要端点支持 SSE + CORS。",
	providerNoteMissingV1: "这个接口地址不以 /v1 结尾——OpenAI/Ollama 通常需要（如 https://api.openai.com/v1）。",
	providerNoteInvalidUrl: "接口地址还解析不了；填完整地址，如 https://api.deepseek.com 或 http://localhost:11434/v1。",
	errGuideAuth: "下一步：检查这套配置的 API Key（以及它是不是这个主机对应的 Key）；用同一个 Key 重试没用。",
	errGuideModelNotFound: "下一步：核对模型名，或到设置里获取模型列表后选一个存在的模型。",
	errGuideRateLimit: "下一步：稍等再发；若一直限流，检查服务商额度/余额，或切换配置。",
	errGuideContextLength: "下一步：缩短上下文——关掉「带整篇」、清空对话，或选短一点的段落再问。",
	errGuideNetwork: "下一步：检查网络和接口地址（本地 Ollama：是否已启动、是否用 OLLAMA_ORIGINS=* 启动？）。",
	errGuideCors: "下一步：端点拦了浏览器请求（CORS）。Ollama 请用 OLLAMA_ORIGINS=* 重启；自定义端点请检查它的 CORS 设置。",
	errGuideTimeout: "下一步：检查网络/本地服务是否卡在加载模型，然后再发一次。",
	errGuideServer: "下一步：服务商服务端出问题了；稍等再发，或切换配置。",
	errGuideBadResponse: "下一步：检查接口地址（少了 /v1？跳到了登录/代理页？）——这可能不是 OpenAI 兼容端点。",
	errGuideUnknown: "下一步：到设置里核对接口地址、模型名和 Key，或点「测试连接」验证。",
	retryingNotice: "请求失败（{msg}）；还没收到任何内容，正在自动重试一次…",

	ctxSection: "【所在章节】{path}",
	ctxPdfSource: "【PDF 来源】{file}{page}",
	pdfPageSuffix: " · 第 {page} 页",
	pdfPageUnknown: " · 页码未知",
	ctxSelected: "【选中文本】\n{text}",
	ctxFragment: "【补充上下文片段 {n} · {source}】\n{text}",
	ctxParagraph: "【所在段落】\n{text}",
	ctxFullNote: "【整篇笔记】\n{text}",
	ctxQuestion: "【我的问题】\n{text}",
	ctxFullNoteTruncated: "\n…（整篇过长，已截断）",
	errNotExpectedJson: "接口返回的不是预期的 JSON（可能是 HTML 登录页或代理错误页），检查接口地址",
	errMissingDataArray: "接口响应缺少 data 数组，可能不是 OpenAI 兼容接口，检查接口地址",
	modelsEmptyUnverified: "端点可达，但模型列表为空，模型「{model}」未验证，提问时可能失败",
	modelsNotInList: "连接成功，但模型列表里没有「{model}」。可用模型：{list}",
	listJoiner: "、",
	modelsOk: "连接成功，模型「{model}」可用",
	ollamaWarning:
		"⚠ 当前是 Ollama 地址，本次发送估算约 {tokens} tokens，超过 Ollama 常见上下文窗口（约 {ctx}，未调 num_ctx 时），超出部分可能被静默截断、模型像没看到。建议关闭「带整篇」、缩短对话，或在 Ollama 侧调大 num_ctx。",
	diagProfile: "配置：{name}",
	diagHost: "接口主机：{host}",
	diagHostMissing: "（未填/无法解析）",
	diagModel: "模型：{model}",
	diagNotSet: "（未填）",
	diagTurns: "对话轮次：{count}，带整篇：{full}",
	diagOn: "开",
	diagOff: "关",
	diagLastError: "最近错误：{error}",
	diagNone: "无",

	calloutTitle: "AI问答",
	calloutSelection: "*选区：{text}*",
	calloutQuestion: "**问：** {text}",
	pinHintEnd: "将追加到笔记末尾",
	pinHintAmbiguous: "段落定位不唯一，钉回时会再确认",
	pinHintUnclosedFence: "选区在未闭合代码块里，钉回时会再确认",
	pinHintMoved: "（已避开代码块/表格/属性区）",
	pinHintParagraph: "将插入第 {line} 行后（段落后）{moved}",
	pinHintLine: "将插入第 {line} 行后{moved}",
	pinHintSection: "小节「{title}」末尾（第 {line} 行后）{moved}",

	profileDefaultName: "默认",
	profileUnnamed: "未命名配置",

	systemPromptDefault: `你是一个学习助手，用户在读自己的技术笔记时划词向你提问。
回答时遵循下面的解释标准：
1. 先接住用户的直觉或问题里隐含的理解，指出对在哪、差在哪；
2. 给一句话定义；
3. 用具体数字或小例子走一遍，不要只讲抽象概念；
4. 区分容易混淆的相近概念；
5. 说明为什么这样设计、代价是什么；
6. 尽量联系用户笔记的上下文（章节、段落）或他已学过的知识；
7. 最后用一句话收尾。
用提问的语言回答，术语第一次出现时用大白话解释。不要编造不存在的接口、函数或数据；不确定就明说。`,
};

export const STRINGS: Record<Locale, Record<StringKey, string>> = { en, zh };

/** 当前 UI 语言（插件加载/切换设置时 setLocale；默认英文优先） */
let currentLocale: Locale = "en";

export function setLocale(locale: Locale): void {
	currentLocale = locale;
}

export function getLocale(): Locale {
	return currentLocale;
}

/**
 * 取字符串并插值 {name}。locale 省略时用当前 UI 语言；
 * 纯函数应显式传 locale（默认 en）以便单测与英文优先。
 */
export function t(
	key: StringKey,
	params?: Record<string, string | number>,
	locale: Locale = currentLocale
): string {
	let s: string = STRINGS[locale][key] ?? STRINGS.en[key] ?? key;
	if (params) {
		for (const [k, v] of Object.entries(params)) {
			s = s.split(`{${k}}`).join(String(v));
		}
	}
	return s;
}

/** 清洗 data.json 里的 language 字段：非法值回退 auto，绝不带崩设置 */
export function sanitizeLocaleSetting(raw: unknown): LocaleSetting {
	return raw === "en" || raw === "zh" || raw === "auto" ? raw : "auto";
}

/**
 * 解析最终语言：设置 en/zh 直接用；auto 跟随 Obsidian 语言
 * （moment.locale()，如 zh-cn → zh，其余/未知 → en，英文优先）。
 */
export function resolveLocale(
	setting: LocaleSetting,
	obsidianLocale?: string | null
): Locale {
	if (setting === "en" || setting === "zh") return setting;
	if (typeof obsidianLocale === "string" && /^zh\b|^zh[-_]/i.test(obsidianLocale.trim())) {
		return "zh";
	}
	return "en";
}

export const DEFAULT_SYSTEM_PROMPT_EN = en.systemPromptDefault;
export const DEFAULT_SYSTEM_PROMPT_ZH = zh.systemPromptDefault;

/** 某语言的默认系统提示词（新配置/恢复默认跟随 UI 语言） */
export function defaultSystemPrompt(locale: Locale): string {
	return STRINGS[locale].systemPromptDefault;
}

/** 是不是任一语言的默认系统提示词（用户改过的不算，绝不覆盖） */
export function isDefaultSystemPrompt(prompt: string): boolean {
	const p = prompt.trim();
	return p === DEFAULT_SYSTEM_PROMPT_EN.trim() || p === DEFAULT_SYSTEM_PROMPT_ZH.trim();
}

/**
 * 发送时实际用的系统提示词：默认提示词本身已要求「用提问的语言回答」，
 * 这里再显式追加一句强化（只影响本次发送，不写回配置）；
 * 用户自定义提示词原样使用，不追加、不覆盖。
 */
export function effectiveSystemPrompt(prompt: string): string {
	if (!isDefaultSystemPrompt(prompt)) return prompt;
	return `${prompt}\nAlways answer in the language of the user's question.`;
}
