# GlossNote

**Ask AI about the text you're reading, and pin the answer beside the paragraph — as a native, movable, collapsed callout in your own note.**

Unlike chat panels that keep answers in a separate history (or a plugin data file), GlossNote turns each Q&A into plain Markdown inside the note itself. Uninstall the plugin and your annotations stay: readable, searchable, Git-friendly, and movable paragraph by paragraph.

[中文说明](README.zh-CN.md)

**Privacy in one line:** your selection, context and question go only to the endpoint you configure; no telemetry, and images are never saved to disk. [Full privacy details](#privacy)

## Screenshots

![Ask in a floating window](docs/images/floating-qa.png)

![Q&A pinned beside the paragraph as a collapsed callout](docs/images/pinned-callout.png)

![Model profiles in settings](docs/images/settings.png)

## Features

- **Select to ask**: select text in editing (live preview/source) or reading mode; a floating "Ask AI" button appears next to the selection. You can also bind your own hotkey to the "Ask about selected text" command in Obsidian's hotkey settings (no default hotkey is imposed).
- **Small draggable floating window**: the conversation lives in a floating panel you can drag by its title bar, resize by dragging any edge or corner, and minimize with Esc or the — button (position, size and minimized state are remembered). Clicking elsewhere or switching notes won't dismiss it; only the title-bar × ends it; the window is Q&A-first with a compact footer (full-note toggle, pin position, preview, clear/pin/send). Type your own question (no preset buttons; type `/` to insert a question template, see below), follow up over multiple turns, answers stream in (100,000-character cap per answer). Selecting new text starts a new conversation, with a confirmation if the current one has unpinned Q&A. Pinning doesn't close the panel; pin again later and only new turns are written.
- **Ask about PDF text, with page source**: select text in a PDF tab and the same floating "Ask AI" button appears; the panel shows `paper.pdf · p.3`, and the first message tells the model the file and page. A PDF cannot be pinned into, so pinning appends the Q&A to the same-name companion note (`paper.pdf` → `paper.md`, created on first pin if needed) under a visible `[[paper.pdf#page=3]]` citation that jumps back to the page; pin position, "full note" and answer write-back don't apply to PDF Q&A. Honest limits: Obsidian has no public PDF-viewer selection/page API, so selection and page are read from the built-in viewer's DOM (`.page[data-page-number]`) — if a future Obsidian changes that DOM, or the PDF is a scanned image with no text layer, use the "Ask about PDF text (paste text / enter page)" command to paste the passage and type the page (blank = unknown, citation without page; the page is never guessed). Cross-page selections cite the starting page; PDFs embedded inside a note are treated as ordinary note selections (no page source).
- **Context included automatically**: selection + surrounding paragraph + heading path. An optional "include full note" toggle (off by default, 60,000-character cap) attaches the whole note; it locks after the first turn so conversation history is never rewritten. The toggle shows the note's character count and a token estimate (roughly 2 characters ≈ 1 token; an order-of-magnitude estimate, not real billing) before you turn it on.
- **Multi-fragment context**: while the ask window is open and before you send the first question, select more passages — in any note or PDF — and click the floating **+ Context** button next to "Ask AI" (or run "Add selected text to context"; the PDF paste dialog also gets an "Add to context" button). Each fragment shows as a compact chip under the selection preview with its source label (`note.md · Heading > Sub`, or `paper.pdf · p.3`), hover for the full text, × to remove one, "Clear all" to drop them all. Fragments are sent with the first message, each numbered and labeled with its source (plus its paragraph when that adds context), and counted in the send preview and token estimate. Duplicates (including the main selection) are refused with a notice; caps are 8 fragments / 30,000 characters total, refused with a notice rather than silently truncated. Once the first question is sent the chips lock (history is never rewritten) — start a new conversation to change context. Unsent fragments are saved with the session and restored after restart; switching selections asks before discarding them.
- **Ask with images (vision)**: attach images to a question with the **Attach image** button, by pasting into the input box, or by dragging files onto the window (png/jpg/webp/gif, up to 5 MB each, 4 per question, 10 MB total; oversize/unsupported files are refused with a notice). Thumbnails with file name/size and a remove button appear above the input, together with a privacy line naming the endpoint host the image will be sent to. Images are sent as OpenAI-compatible `image_url` data URLs with that one question only — **kept in memory only, never written to `data.json`, the saved session, or the note** (pinning only notes the file name, e.g. `*Attached image: diagram.png (image not embedded in this note)*`; follow-ups do not resend the image, attach it again if needed). A capability gate checks the current profile before sending: known vision models (OpenAI gpt-4o/gpt-4o-mini/gpt-4.1/gpt-5/o3/o4-mini, Ollama llava/llama3.2-vision/qwen2.5vl/moondream/minicpm-v/gemma3, …) send directly; known text-only models — notably DeepSeek `deepseek-chat`/`deepseek-reasoner` — are blocked with an explanation and nothing is sent; unknown models and custom endpoints ask for confirmation first (remembered for that endpoint+model while the panel stays open). The send preview lists attached images and counts a rough per-image token estimate.
- **Reasoning shown folded**: with reasoning models (e.g. deepseek-reasoner), the streamed `reasoning_content` appears in a collapsed section in the panel. It is **not pinned into the note and not saved with the session** — only the question and the final answer are.
- **Long-conversation cost is visible, trimming is never silent**: the panel shows history turns and a token estimate. Past an estimated 30,000 tokens it warns, and the next send includes only the first turn + recent turns + your new question; middle turns are not sent, but the full panel record is kept and the trim is announced in the panel and a notice.
- **Pin back into the note, where you choose**: paragraph below (default) / below the selection line / end of current section / end of note, with a live hint showing where it will land. The Q&A is written as a collapsed callout:

  ```markdown
  > [!glossnote]- AI Q&A · 12-27 17:33
  > *Selection: RoPE*
  >
  > **Q:** Why rotate?
  >
  > Answer…
  ```

  Nothing is written until you explicitly click pin. In reading mode the paragraph is located by matching the selection against the source; if it can't be located uniquely, you're asked before anything is appended to the end of the note — GlossNote never guesses a position.
- **Session survives restarts**: the current conversation (selection context, turns, pinned count, "include full note" toggle, and your unsent draft) is saved locally as you go. Close the panel tab or restart Obsidian and reopening the panel restores it, with a banner showing when it was saved. The panel's **Clear** button and the title-bar **×** explicitly discard the saved session; selecting new text still asks before replacing an unpinned conversation.
- **Continue from a pinned callout**: in reading mode, own `[!glossnote]` callouts (and legacy `[!ai]` ones) get a **Follow up** button on the title; in editing mode, put the cursor inside the callout and run "Continue follow-up on annotation at cursor". The Q&A is parsed back into the panel as history, already counted as pinned — follow up, pin again, and only the new turns are written as a new callout. Note the selection line stored in a callout is truncated to 60 characters, so very long selections continue from the truncated text.
- **Move annotations**: shift a pinned callout up/down one paragraph (commands in editing mode, small ↑ ↓ buttons on the callout title in reading mode). Headings are boundaries; your original text is never modified. Legacy `[!ai]` callouts created by older GlossNote versions (title `AI问答 · MM-DD HH:mm` or `AI Q&A · MM-DD HH:mm`) still work; generic `[!ai]` callouts from you or other plugins are left untouched.
- **Write an answer into the note body**: every answer in the panel (each turn separately, so in a multi-turn chat you pick the turn you want — the latest is just the last set of buttons) has **Replace selection** / **Insert after paragraph** / **Insert after selection**. Clicking one opens a diff preview (removed lines prefixed `-`, added lines `+`, ±2 lines of context); nothing is written until you confirm, and cancel writes nothing. Guards: in edit mode the exact selection and paragraph must still match what you asked about (drift is refused); in reading mode the paragraph and selection must match uniquely (ambiguous spots are refused with an explanation, never guessed); if the note changes while the preview is open, confirming writes nothing and asks you to preview again. After a write, **Undo write** in the panel (or the "Undo last answer write to note" command) restores the note to before the write — but only if the note has not changed since; if it has, undo warns and restores nothing rather than overwriting newer edits. Undo snapshots (up to 10) live in memory only and are gone after restarting Obsidian.
- **Export annotations to Anki flashcards**: run "Export annotations to Anki CSV (whole vault)" or "(current note)" from the command palette (or the buttons in Settings → GlossNote → Anki flashcard export) and every pinned `[!glossnote]` annotation — legacy `[!ai]` ones included, generic `[!ai]` callouts untouched — becomes a flashcard: front = question, back = answer + a `[[source note]]` link, tagged `glossnote`, deduplicated by normalized question + source. The CSV (Anki `#separator`/`#html`/`#tags column` headers included) is written to `glossnote-flashcards.csv` in the vault root by default (path configurable in settings; a missing `.csv` suffix is added, `.obsidian`/`..` paths are refused), overwriting the previous export — import it in Anki via File > Import. If no annotations are found nothing is written, so the previous export survives; notes are never modified, and a notice reports cards/annotations/notes/duplicates.
- **Any OpenAI-compatible endpoint, multiple profiles**: DeepSeek, Ollama (local), OpenAI, etc. Save several named profiles (base URL / model / key / system prompt / temperature switch as a set), add/rename/delete and switch them in settings only — the floating window has no model controls at all. Favorite models (collected when fetching the model list) are also picked/cleared in settings. One-click presets for DeepSeek, OpenAI and local Ollama create or switch to a profile without touching other profiles' keys. Settings also shows a detected capability summary for the current profile (provider, `/models`, streaming, reasoning — guessed from the base URL and model name, no extra probe request), and API errors are classified (auth / model-not-found / rate-limit / context-length / network / CORS / timeout / server / bad-response) with a next-step hint. If a retryable failure (network/429/5xx/timeout) happens before any text has streamed, the send retries once automatically with the same profile and messages; partial answers and user stops are never auto-retried, and your question stays in the input box on failure. Type the model name manually, or click "Fetch model list" to fetch the endpoint's `/models` with the current profile's URL/key and pick from a dropdown; failures are shown and manual entry always remains available. Settings from ≤0.3.1 migrate automatically into one profile, preserving your API key and saved session — back up `data.json` before upgrading, just in case.
- **Bilingual UI (English / 中文）**: the interface follows Obsidian's language by default (Chinese → 中文， anything else → English), or force a language under Settings → GlossNote → Language (Auto / English / 中文）. Pinned callouts use the current UI language's labels, and both Chinese and English callouts (including legacy `[!ai]` ones) can be continued and moved. The default system prompt exists in both languages and always asks the model to answer in the language of your question.
- **Question templates (`/` to insert)**: type `/` at the start of the input (or after whitespace) and pick from your templates — filter by typing, ↑↓ + Enter or click to insert. The template is filled into the input box for you to edit and send manually; nothing is sent automatically, and there are no template buttons in the panel. Templates are managed in settings (add/edit/delete, restore presets); five editable preset examples (Explain / Example / Counterexample / Self-test / Flashcard, in your UI language at first seed) come preloaded and can be deleted for good. In a template prompt, `{{selection}}` expands to the selected text, `{{paragraph}}` to its paragraph, and `{{question}}` to what you already typed outside the `/query`.
- **Explanation style**: the default system prompt explains new terms step by step (intuition → one-sentence definition → concrete numbers/example → confusable concepts → why/trade-offs → link to note context → one-line summary). Fully editable in settings.

## Installation

Once listed in the community directory: Settings → Community plugins → Browse → search "GlossNote" → Install → Enable.

Manual install:

1. Create `.obsidian/plugins/glossnote/` in your vault.
2. Copy `main.js`, `manifest.json`, and `styles.css` into it.
3. Restart Obsidian (or refresh the plugin list) and enable GlossNote.
4. Open the plugin settings and fill in your endpoint. If no API key is configured yet, the panel shows a setup notice with a button that jumps to the settings tab.

Desktop only for this first release (`isDesktopOnly: true`); mobile is not yet tested or supported.

## Configuration

| Service | Base URL | Example model | API key | `/models` | Streaming | Reasoning | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` | Your own key from the DeepSeek platform | Yes | Yes (SSE) | `deepseek-reasoner` streams `reasoning_content`, shown folded | No `/v1` needed |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` (preset starting point; change to any model your key can use) | Your own OpenAI key | Yes | Yes (SSE) | Shown only if the endpoint streams `reasoning_content` | Base URL must end with `/v1` |
| Local Ollama | `http://localhost:11434/v1` | `qwen3:8b` (whatever you pulled) | Leave empty | Yes | Yes (SSE) | Depends on the local model (e.g. qwen3 / deepseek-r1) | `OLLAMA_ORIGINS=*` if network/CORS errors; watch `num_ctx` |
| Custom OpenAI-compatible | Your relay/self-hosted URL (usually ends `/v1`) | Type manually if `/models` fails | Per provider | Assumed; manual entry always works | Needs SSE + CORS | Shown if it streams `reasoning_content` | Capability summary in settings is a guess from host/model name |

The "Local Ollama" preset creates (or switches to) its own profile with an empty key, so a cloud key is never sent to a local address — and your cloud profile keeps its key untouched. Use "Test connection" to verify. If Ollama reports network/CORS errors, start it with `OLLAMA_ORIGINS=*`.

## Privacy

- When you ask, the selected text, its paragraph, the heading path (for PDF selections: the PDF file path and page number instead of paragraph/headings), any extra context fragments you added (with their source labels), and your question are sent to the endpoint **you** configured. With "include full note" on, the entire note is sent too (60,000-character cap, **including frontmatter**).
- **Every follow-up turn re-sends the first-turn context and the full conversation history** to the same endpoint (chat models are stateless). Full-note mode plus long conversations therefore cost more. Past an estimated 30,000 history tokens, only the first + recent turns are sent (the panel announces the trim); middle turns stop being sent.
- Attached images are sent to your configured endpoint with that one question (as a base64 `image_url` data URL) and kept **in panel memory only**: they are never written to `data.json`, the saved session, or your notes — pinning only records the file name, and follow-up turns do not resend the image. Only attach images you are willing to send to that endpoint; with a local Ollama vision model the image never leaves your machine.
- On Obsidian 1.11.4+, your API key is stored in **SecretStorage on this device**; `data.json` keeps only a `secretId` reference, so syncing your whole `.obsidian` folder does **not** sync the key — re-enter it on each device. Existing plaintext keys migrate automatically on first load and are cleared from `data.json` only after the secret is written and read back successfully; if migration fails, the key stays in `data.json` and nothing is lost. On older Obsidian (no SecretStorage), the key remains **plaintext** in `.obsidian/plugins/glossnote/data.json` and syncs with `.obsidian` — assess that risk or exclude the file.
- The current conversation session (selection, paragraph, heading path, Q&A turns, draft) is also stored **locally in the same `data.json`** (under a separate `session` key) so it can be restored after a restart; it is not sent anywhere except as part of your questions to your configured endpoint. It syncs with `.obsidian` (the key itself no longer does on Obsidian 1.11.4+). Use the panel's Clear button or title-bar × to discard it.
- Each profile's key is only sent to that profile's base URL. **Changing a profile's base URL to a different endpoint origin (protocol, host, or port) clears its key automatically** when you leave the field, so the old key is never sent to the new endpoint; while you are still typing, nothing is saved. Changing only the path (e.g. adding `/v1`) keeps the key. Non-HTTPS public endpoints ask for confirmation first and transmit your key and note content in plaintext; use `http://` only for localhost/LAN.
- "Test connection" and "fetch model list" send one request with an Authorization header to the endpoint's `/models`.
- Streaming answers use the browser `fetch` API directly against your endpoint (Obsidian's `requestUrl` cannot stream). Beyond that, the plugin has no telemetry and contacts no third-party servers.

## What's new in 0.6.6

API keys move to SecretStorage: on Obsidian 1.11.4+, each profile's key is stored in Obsidian's on-device SecretStorage and `data.json` keeps only a `secretId` reference, so syncing `.obsidian` no longer syncs your key (re-enter it on each device). Existing plaintext keys migrate automatically on first load, cleared from `data.json` only after a verified write; migration failure keeps the plaintext key and shows a notice. Older Obsidian without SecretStorage keeps the previous plaintext behavior, and the minimum Obsidian version is unchanged. Clearing a key or deleting a profile also clears its secret. Existing settings, sessions and panel position are preserved — back up `data.json` before upgrading, as usual.

## What's new in 0.6.5

Pre-listing review fixes (no new features): changing a profile's base URL to a different endpoint origin (protocol/host/port — not just host) now clears its API key, and the new address is only saved when you leave the field, so a crash or unconfirmed dialog can never leave the new address stored together with the old key; the English privacy note now describes this accurately. Answer write-back no longer fails silently when the note was shortened externally past the selection (it reports drift instead). Multi-paragraph questions pin and parse back correctly (blank lines in the question are collapsed on pin). An image that finishes loading after you clear/switch the conversation no longer attaches to the new conversation. Existing settings, API keys, sessions and panel position are preserved.

## What's new in 0.6.4

Image questions (vision): attach/paste/drag-drop images into the ask window (png/jpg/webp/gif, 5 MB each, 4 per question, 10 MB total) with thumbnail preview and removal, sent as OpenAI-compatible `image_url` data URLs with that one question. A per-provider/model capability gate lets known vision models through, blocks DeepSeek chat/reasoner (text-only) with an explanation, and asks for confirmation on unknown models/custom endpoints. Images live in panel memory only — never in `data.json`, the saved session, or the pinned note (pinning only notes the file name; follow-ups do not resend the image). Existing settings, API keys, sessions and panel position are preserved.

## What's new in 0.6.3

Multi-fragment context: with the ask window open, add more selections (Markdown or PDF) via the floating "+ Context" button, the "Add selected text to context" command, or the PDF paste dialog — compact source-labeled chips in the panel, remove/clear, deduplication, 8-fragment / 30,000-character caps with notices, included in the first message, send preview and token estimate, locked after the first send, and restored with the saved session. Existing settings, API keys, sessions and panel position are preserved (older saved sessions simply have no fragments).

## What's new in 0.6.2

PDF selection Q&A with page source: select text in a PDF tab, ask in the floating window with file + page context, and pin to the same-name companion note (`paper.pdf` → `paper.md`) with a `[[paper.pdf#page=N]]` citation. Page/selection are read from the built-in viewer's DOM because Obsidian exposes no public PDF selection/page API; a paste-text + enter-page command is the fallback when that fails. Existing settings, API keys, sessions and panel position are preserved.

## What's new in 0.6.1

Write answers into the note body: each turn's answer can replace the selection or be inserted after the paragraph/selection, always behind a diff preview (confirm/cancel, nothing written on cancel). Selection-drift, ambiguous-location (reading mode) and changed-while-previewing guards refuse instead of guessing; a successful write can be undone from the panel or command palette as long as the note hasn't changed since (otherwise undo warns and touches nothing). Existing settings, API keys, sessions and panel position are preserved.

## What's new in 0.6.0

Annotations → Anki flashcards: export every pinned Q&A (whole vault or current note, command palette or settings buttons) to an Anki-importable CSV — front = question, back = answer + source wikilink, `glossnote` tag, deduplicated by normalized question + source, written to `glossnote-flashcards.csv` by default (configurable path in settings). Existing settings, API keys, sessions and panel position are preserved; the new export-path setting defaults on first load.

## What's new in 0.5.2

Endpoint compatibility & recovery: an OpenAI one-click preset (`https://api.openai.com/v1`, model `gpt-4o-mini` as a changeable starting point) alongside DeepSeek/Ollama; a detected capability summary for the current profile in settings (provider / `/models` / streaming / reasoning, derived deterministically from base URL + model name — no extra probe); classified API errors with next-step guidance (original detail kept, truncated, API key never included); and one safe automatic retry when a network/429/5xx/timeout failure happens before any text has streamed (same profile/messages, with a notice) — partial answers, auth/model/context errors and user stops are never auto-retried, and the question/draft and session are preserved on failure. Existing settings, API keys, sessions and panel position are preserved.

## What's new in 0.5.1

Question templates: type `/` in the ask window to insert a template into the input (filter, ↑↓/Enter/click, Esc closes; edit then send manually). Five preset examples (Explain / Example / Counterexample / Self-test / Flashcard) are seeded once in your UI language and are fully editable/deletable in settings, with a restore-presets button; `{{selection}}` / `{{paragraph}}` / `{{question}}` placeholders expand on insert. Existing settings, API keys, sessions and panel position are preserved — back up `data.json` before upgrading, as the seeded templates are written back on first load.

## What's new in 0.5.0

Bilingual English/Chinese UI: language follows Obsidian by default with an Auto/English/中文 override in settings; all notices, buttons, errors and diagnostics are localized, pinned callouts use the UI language's labels while older Chinese/English callouts remain continuable, and the default system prompt (both languages) answers in the language of your question. Existing settings, API keys, sessions and panel position are preserved.

## What's new in 0.3.3

Panel favorite-model quick switch, pre-send context preview with Ollama context-overflow warning, copy-diagnostics (host/model/error only, no key or note content), privacy guardrails (changing base-URL host clears that profile's key; non-HTTPS public endpoints require confirmation; clear session and clear key are separate), persisted-session size cap, and a release gate (`npm run gate` + `docs/SMOKE.md`).

## Development

```bash
npm install
npm run build   # typecheck + esbuild bundle to main.js
npm test        # pure-function unit tests
npm run dev     # watch mode
```

Source layout: `src/main.ts` (floating button, commands, pinning), `src/view.ts` (floating panel content + confirm modal), `src/float.ts` (window geometry), `src/ai.ts` (streaming endpoint), `src/settings.ts` (settings tab), `src/i18n.ts` (English/Chinese string table), and pure, unit-tested helpers in `src/utils.ts`, `src/profiles.ts`, `src/templates.ts`, `src/flashcards.ts`, `src/apply.ts`, `src/pdf.ts`, `src/fragments.ts`, `src/vision.ts`, `src/session.ts`, `src/markdown.ts`, `src/chat.ts` and `src/provider.ts`.

## Known limitations

- Reading-mode pinning locates the paragraph by matching selection text against the source; selections spanning rendered markup (links, math) may fail to locate, in which case you're asked before appending to the end of the note.
- PDF page detection relies on the built-in viewer's internal DOM (`.page[data-page-number]`), not a public API; if Obsidian changes it, PDF floating-button selection stops appearing and the paste/enter-page command is the fallback. Scanned PDFs without a text layer cannot be selected at all.
- Desktop only in this release; mobile is untested.
- Streaming uses `fetch`; endpoints without CORS support may fail (desktop is generally fine).

## License

MIT
