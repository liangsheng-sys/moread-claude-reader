# CC Reader · read books with AI

[简体中文](README.md) · **English**

> A local desktop reader for PDF, EPUB, TXT, MOBI, CBZ, CBR, ZIP comics and other formats. Read on your own or invite a companion to discuss a passage, reply to annotations and take notes.

## Choose a companion

On Windows, open the library with `启动阅读器.bat`. On Mac, start with the [macOS preview guide](docs/macos.md#macos-quick-start). In Settings, choose the visible companions and a default. Use the arrow by the start button to switch once, or the Computer panel on your phone. The reader also works without a companion.

- **Codex** uses the local [Codex CLI](https://developers.openai.com/codex/app-server). Sign in with `codex` first. Requires App Server with isolated dynamic tools, tested with 0.179.0.
- **Pi** uses [RPC mode](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md). Configure a model in `pi` first. Tested with 1.5.2. Usage goes to the provider you choose.
- **Claude Code and Gemini** work individually or together. Dual mode launches Claude and Gemini together. For other combinations, use **Join the discussion** inside a book. Monitor, hooks and terminal chat below refer to Claude Code.

Leave model fields blank for CLI defaults or specify a Codex model ID or Pi `provider/model` for the next launch. Ask questions in the reader. The companion receives relevant reading context, selections and tool results. Codex and Pi use temporary sessions with their own context management. The reader keeps your messages and annotations. Choose a new session on book change to separate books.

Use **Stop companion** in the library or reader to close a managed companion window after it finishes answering. Library tasks have a separate backend picker. Saving a library default also applies it to automatic suggestions.

### Add companions to an ongoing discussion

Choose **Join the discussion** above the chat box or inside **Invite a companion** on an annotation. Start with zero, one or two companions and add Claude, Gemini, Codex or Pi one at a time. Open the roster to remove one member while the others continue. Close manually launched companions in their own terminals.

- New members take part from the next question onward, across books, for chat, passages and annotation replies. Type `@` to choose one or more speakers. Otherwise regular companions go first and new members take turns. Mentions select speakers. Records remain shared. Each participant uses its own service quota.
- Create distinct profiles on desktop. For example, add two Pi profiles with different `provider/model` values. For separate Pi accounts, merge `"piProfiles": {"Plan A": "E:/Pi/one", "Plan B": "E:/Pi/two"}` into `config.local.json` using existing configured Pi directories. Restart and select a Pi profile. Each directory sets `PI_CODING_AGENT_DIR` for its own process. Leave it blank for the default. An online phone can use existing profiles.
- **Catch up or hand off.** New members start with the next question by default. You can preview excerpts from the last 4 or 12 messages in this book, including chat and annotation replies but excluding one-off guest exchanges. To switch Pi profiles, select another Pi profile and change **Keep current members** to **Replace …**. Review the excerpts before confirming. Replacement selects up to 12 by default. Choose fewer or none if you prefer. The other members continue.
- **Shared discussion, separate sessions.** Ask one Pi a question and the other catches up when it next speaks. Added Pi and Codex participants receive only missed discussion in an ongoing session. After a restart, reconnection or book change, new sessions recover recent discussion from the individual’s time in that book. Added Claude and Gemini participants use the same record on each call. Catch-up covers up to eight earlier rounds and about 12,000 characters, with long messages shortened. Leaving and rejoining starts a new membership.
- Added participants receive text, selections and discussion replies. They have no images, full-book tools or proactive chapter tasks. The roster remains until you remove members. Leaving preserves prior replies and cannot undo a submitted call.

### Ask once on an annotation

Open a highlight or annotation and choose **Invite a companion → Ask once**. Add Codex or Pi, select a name, write your question, review the preview and choose **Ask only …**. For an independent opinion, keep the default context. To ask for feedback on a previous answer, include the last text reply. Choose **Leave** to free a seat. An online phone can use profiles created on the computer.

- Each annotation seats up to two guests. Create or copy a profile on desktop to give the same model two voices. Fill the editable voice field from a reading style or the name, description and personality of a character card (up to 800 characters). World books are excluded. Built-in profiles use companion settings. A blank model on a custom profile uses the CLI default.
- Each question starts a fresh session and uses the selected service's quota. The guest receives its name and voice, the passage and question, and optionally the last one or four text replies. The preview includes up to 8,000 characters of the passage and 4,000 per reply. Guests have no reader tools or automatic access to other threads, memories or images. Stopping prevents a pending reply from being saved. It cannot undo an earlier submission or charge.
- A successful exchange is saved in the annotation and is visible to regular companions when they read that thread. The regular reply field still goes to them. Reopen **Invite a companion** to ask a guest again. Saved replies keep the original name, model and voice after profile edits or deletion. Markdown exports include the speaker's name and omit the voice instructions.

![Reading page: Claude's wavy underlines and highlights on the page, the companion chat on the right](docs/images/en/reader-chat.png)

<table>
  <tr>
    <td width="33%"><img src="docs/images/en/annotation.png" alt="A note opened, with the discussion between you and Claude below it" /><br /><b>Margin discussions</b> · talk it through right next to the text</td>
    <td width="33%"><img src="docs/images/en/library.png" alt="Library: real covers, continue reading, status and categories" /><br /><b>Library</b> · real covers, filter by status, folder, reading list</td>
    <td width="33%"><img src="docs/images/en/stats.png" alt="Journey: conversations, books read together, timeline" /><br /><b>Journey</b> · what you read together and how much you talked</td>
  </tr>
  <tr>
    <td width="33%"><img src="docs/images/en/book.png" alt="A book's keepsake page: time spent, each reading session, favorites" /><br /><b>Keepsake page</b> · one page per book you finish</td>
    <td width="33%"><img src="docs/images/en/settings-lang.png" alt="Language settings: interface language and Claude's reply language" /><br /><b>Five UI languages</b> · Claude answers in yours</td>
    <td width="33%"></td>
  </tr>
</table>

<sub>Screenshots use a demo library (public-domain books plus the bundled sample book); notes and chats are demo data generated by <code>scripts/make-demo.mjs</code> and <code>scripts/shoot-readme.mjs</code>.</sub>

## How it differs from "ask-the-AI" reading

- **Claude speaks up on its own.** In companion mode the reader hands Claude small tasks at the right moments: leave a few margin notes when you finish a chapter, collect new terms, ask if you're stuck when you've been on the same page for a while, say hello when you come back after a few days. There is a daily budget, and every behavior can be switched off.
- **Claude writes on the page.** Notes are drawn on the page itself (highlight for key lines, underline for things to remember, wavy underline for something worth questioning). You can reply, and a discussion grows around the original text.
- **Claude remembers you.** Each book has a learning summary, plus long-term memory across books: where you got stuck, what you're curious about, which analogies work for you.
- **Your pace, no spoilers.** By default Claude can only read up to the furthest point you've reached.
- **Uses your own Claude Code subscription.** No API key, no third-party service. Books, progress and notes stay on your computer.

## How it works

```
 Reader in your browser ──HTTP── Local server (127.0.0.1:8848) ──MCP── Claude Code
   select / ask / turn pages        stores progress, notes, messages     reads, looks at figures, writes notes, says
        ▲                                   │
        └──── answers appear in the sidebar ◄┘
                                            │ new message / proactive task
                                            ▼
                         scripts/watch.mjs (kept running by Claude with the Monitor tool)
                                            │ prints a line → wakes Claude up
```

- **Claude → reader**: Claude reads the book, writes notes and talks in the sidebar through the `moread` MCP tools.
- **Reader → Claude**: when you click "Ask Claude", write in the sidebar, or reply to a note, the message is stored by the local server. Claude runs a small listener with Claude Code's Monitor tool, gets woken up by new messages, and answers back into the sidebar. **You don't need to switch to the terminal.**
- Talking to Claude directly in the terminal works too: a `UserPromptSubmit` hook attaches which book and page you're on and what you've selected.

## Languages

The interface is available in English, 简体中文, 繁體中文, 日本語 and 한국어. Switch at the top of the Settings page (it follows your browser by default). Claude answers, writes notes and summaries in the language you pick; quotes from the book stay in the original.

## Requirements

- **Windows 10/11** or the [macOS preview](docs/macos.md#macos-quick-start) with Node.js 24
- For Claude, sign in to [Claude Code](https://docs.claude.com/claude-code) with Monitor support.
- A modern browser (Chrome, Edge or Safari on Mac)
- Windows requires git and [Node.js](https://nodejs.org/) 18+. The one-line installer below installs them with winget if missing.
- Optional: OCR for scanned PDFs needs Python 3 and a few packages. Windows offers a one-click install. On Mac, set up OCR manually.

## Install

For Mac, see [macOS quick start](docs/macos.md#macos-quick-start). The three options below are for **Windows**.

**1. One line (recommended).** Open PowerShell (search "PowerShell" in the Start menu), paste, press Enter:

```powershell
irm https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/scripts/install.ps1 | iex
```

It installs git / Node.js with winget if needed → asks where to install and where your books are (Enter accepts the defaults) → downloads the program and its dependencies → creates **CC Reader** and **Read with Claude** shortcuts on the desktop and in the Start menu → opens the reader. If it stops halfway (usually the network), paste the line again and it continues.

**2. Let Claude Code do it.** Tell Claude Code:

> Install CC Reader for me following https://raw.githubusercontent.com/liangsheng-sys/moread-claude-reader/main/docs/install-with-claude.md

Claude asks where to install and where your books are, explains what will happen, then runs the same installer for you.

**3. Manually.**

```bash
git clone https://github.com/liangsheng-sys/moread-claude-reader.git
cd moread-claude-reader
```

Then double-click `启动阅读器.bat` ("start reader"): the first run does `npm install` by itself (and offers to install Node.js with winget if it's missing). For desktop shortcuts, click **Create** under *Version & updates* at the bottom of the Settings page, or run `node scripts/shortcuts.mjs --lang en`. A downloaded zip works too, it just can't update itself.

The first time you open a book, a semantic-search model (about 118 MB, stored in `%USERPROFILE%\.cache\moread-desk`) downloads in the background; until it's done, "search by meaning" is unavailable and everything else works. If the download breaks, `npm run fetch-model` resumes it.

### What the Chinese file names mean

| File / folder | Meaning |
| --- | --- |
| `启动阅读器.bat` | Start the reader (same as the **CC Reader** shortcut) |
| `和Claude一起读.bat` | Read with Claude: start the companion (same as the **Read with Claude** shortcut) |
| `更新.bat` | Update |
| `书库/` | Default library folder (put your books here, or point `libraryDir` elsewhere) |
| `词典/` | Your MDX dictionaries for foreign-language books |

## Usage

These steps use Windows and Claude. The two Mac launchers end in `.command`. See the [Mac guide](docs/macos.md#macos-quick-start) before your first launch.

1. Put books (PDF, EPUB, TXT, Markdown, MOBI, AZW3, FB2, CBZ, CBR) in the library folder. Subfolders become categories. A sample book (*Git 图解入门*, PDF and EPUB, generated Chinese text) is included to try things out. To keep your library elsewhere, see [Configuration](#configuration).
2. Double-click **CC Reader** on the desktop (or `启动阅读器.bat`). The library opens in your browser; books are parsed and indexed in the background the first time.
3. Start Claude:
   - **Companion mode (recommended):** double-click **Read with Claude** (`和Claude一起读.bat`). It starts Claude Code with `/companion`; once Claude is listening, your questions and the proactive tasks arrive in real time and the answers show up in the reader's sidebar. With Windows Terminal installed it opens in a new Terminal window; to stay in the classic console, set `"terminal": "console"` in `config.local.json`.
   - **Plain mode:** run `claude` in the program folder. Claude only responds when you type in the terminal, but still knows where you are in the book.
   - The first time, Claude Code asks whether you trust the folder: choose trust. The `moread` MCP server and the listener command `node scripts/watch.mjs` are pre-approved in the project settings, so you normally won't be asked about them one by one.
4. If the listener stops, type `/companion` in the terminal to resume. Messages sent meanwhile aren't lost.

You can also connect to the session with Remote Control in the Claude app and follow Claude's replies on your phone.

## Features

### Reader

- **Highlights and notes:** four highlight colors (add your own) and a wavy underline; click a highlight to see its note and discussion, and your replies go to Claude. New notes and replies from Claude are marked "new".
- **Favorites:** favorite any note or companion message; browse them in the sidebar or across books on the Favorites page.
- **Images:** paste or drop images into the question box, the companion panel or a note reply; Claude looks at them before answering.
- **Read it again:** start "read #2" of a finished book; margin notes start over for the new read-through and your old notes stay. Spoiler protection still uses the furthest point you've ever reached.
- **Sidebar:** contents (marks what you've read and where Claude commented, plus outline / terms / bookmarks), notes (mine / Claude's), favorites, notebook, companion chat, search (exact + by meaning; if you can't find something, ask Claude to look).
- **Bookmark several places in one chapter.** Click the star or press B on desktop. On a phone, tap the center of the page, then the bookmark icon. Choose Edit in the confirmation to name it. In Contents → Bookmarks, search names, locations and EPUB excerpts or sort by newest first. PDFs and long comic pages remember the vertical position. Earlier page-only bookmarks still open from the list.
- **Return to where you were reading.** Open Jump history with the clock icon in the top bar and choose a location. On a phone, tap the center of the page to reveal the bar. On desktop, use Alt+← to go back and Alt+→ to go forward. This works even after the quick return button disappears. The current tab keeps up to 50 locations per book and reading pass across reloads. Clearing the list leaves progress and bookmarks intact.
- **Find a discussion in the margin**. Open Notes and search for words in a highlighted passage, note or reply. Select a result to read the exchange alongside the book. Switch from Book order to Latest replies or Reply drafts. On a phone, tap Notes in the discussion header to go back to the results. Draft text stays in the current tab across reloads. Save important drafts before closing the tab. Images are excluded.
- **Revisit a conversation**. Search messages and quoted passages in the current book on desktop or mobile. Use the arrows to move between matches. Click a chapter or page to return to the book, or choose “Ask about this passage” to reuse the quote. When a reply arrives while you’re reading older messages, tap “New ↓” when you’re ready. The chat panel keeps unsent text and quotes per book across reloads in the current tab. Save important drafts before closing the tab. Images are excluded.
- **Formats:** PDF and EPUB, plus TXT, Markdown, MOBI / AZW3, FB2 and CBZ / CBR (comics), which generate EPUB reading copies when added. TXT encoding is detected and chapters are split at headings.
- **Display:** PDF single / double page, fit width / page / actual size; EPUB paginated / scrolling, one / two columns, font, size, line height and width (**Aa** in the top bar); light, cream, soft green and dark themes, with PDFs inverted or dimmed in dark mode.
- **Time left in chapter**, estimated from your own reading speed.
- **Reading time** only counts while the window is focused and you've been active in the last 3 minutes.
- **Finished:** reaching the end of the main text (no need to page through references and index) marks the book finished; you can also mark it by hand.
- **Broken table of contents** (e.g. a scanned PDF with one bookmark per page): ask Claude to rebuild it from the contents pages printed in the book; the original is kept.
- **Export** a book's summary, outline, terms, highlights, notes and chats as one Markdown file. On desktop, *Export discussion* also lets you select rounds or annotation threads with Markdown or JSON preview. Exports record image counts only and omit selected quotes by default. In compatible browsers, manually select a local Markdown file (such as an Obsidian note) for one-way updates of the marked section, leaving handwritten text outside the section untouched.
- **On your phone.** Enable *Phone reading* on Windows and sign in to the same Tailscale account on both devices. Open the library URL in [Safari on iPhone](docs/macos.md#iphone-safari-quick-start) or scan the Android app code. Progress, notes and chats sync with the computer. The Android app also supports volume keys and offline books.

### Manga and comics

- **Import:** Add CBZ or CBR directly, or use *Add books → Import comics* to confirm a regular RAR archive. CBR and RAR require a local `7z` command. Original files stay untouched and the reader uses a converted copy.
- Use the book icon on desktop or the display menu on mobile to choose single pages, continuous scroll and reading direction. In desktop spreads, landscape images stand alone and the cover can too. Click a page number in the contents grid to jump. Dots indicate annotations and ribbons indicate bookmarks.
- Choose *Fit width* for tall pages. Space and Shift+Space move down and up one screen. On phones, tap the edges to move a screen or swipe horizontally to turn a page. Reopening a tall page restores your position within it.
- On desktop, double-click to zoom in or reset, use Ctrl + wheel to zoom around the pointer and drag to pan. Click the percentage to reset zoom. Press F for focus mode or ? for shortcuts.
- Comics use the character, plot and spoiler controls from fiction by default. For educational comics, switch to study mode in the library menu. Previous manual choices are preserved.
- Press `N` or click *Write a note* (the pencil in narrow windows) on desktop. On a phone, tap the center of the page and choose *Write a note*. Select a detail to save a note or ask a companion. Tap a numbered pin for a preview, then tap its bubble to open the thread. The current page list matches the numbers on both pages of a spread. Press `H` to hide or restore the pins.
- The close-up preview stays local. Questions include the page and pin position so companions with vision and tool support can zoom in with `locate_comic`. To attach a specific panel on desktop, choose *Ask about page*, select the panel and check the attachment before sending. Click the page number in chat to return to the artwork.
- **Local OCR:** In each comic's display menu, select off (the default), on demand or whole book. Recognition uses RapidOCR on your computer. Look up words with an installed MDX dictionary. Once companion mode is enabled, images and recognized text may go to the selected model and consume its quota.
- **Fonts and layout:** Save font and layout preferences separately on desktop and phone, including adjustable phone page-turn tap zones.

### Fiction

Each book is either *study* or *fiction* (library **⋯** menu or **Aa** in the reader; Claude asks when a book looks like fiction). With fiction, Claude is a friend reading the same story: it talks about characters, foreshadowing and writing, no quizzes, no glossaries. When you finish a chapter it updates **character files, open threads and a rolling plot summary** (the Characters tab). Every fact records where it came from, so identity reveals, "these two are the same person" and payoffs only show once you've read that far. Spoiler protection is stricter: Claude must ask before reading past your position, and each book has its own "I don't mind spoilers" switch. Characters can be exported as SillyTavern cards or used directly as the companion persona.

### Foreign-language books

- **Look up words:** double-click or select a word for a dictionary card. Your own MDX dictionaries come first (put them in `词典/`, order and enable them in Settings), with automatic lemmatization; if nothing is found, Claude writes an entry that's saved for next time.
- **Inline glosses:** Claude picks the harder words of a section; EPUBs show a short gloss under each word, PDFs list them in the sidebar.
- **Paragraph translation** and a **vocabulary book** (per language, with the source sentence; jump back to the text, mark words as known, and let Claude quiz you).
- Each book has a learning language (detected automatically) and there's one translation language for everything. None of this appears in books in your own language.

### Reading styles, personas and world info

- **Reading styles:** friend / Socratic / concise / book-club / language tutor, or write your own under *Manage tones*. Implemented as Claude Code output styles and applied only to companion sessions started with **Read with Claude**, so your development sessions are untouched. Off by default.
- **Companion persona:** import a SillyTavern character card (PNG / JSON, V1–V3) and Claude reads with you in that character's voice, with its avatar in the sidebar. Reading rules and spoiler protection still apply.
- **World info:** the card's own lorebook and separately imported ones add matching entries to your messages by keyword, within a size budget.

### Scanned PDFs: local OCR

Text recognition runs locally with [RapidOCR](https://github.com/RapidAI/RapidOCR): **nothing leaves your computer.** Pages from your current position onward go first, and each page becomes selectable, highlightable and searchable as soon as it's done. It runs in the background at low priority, can be paused and resumes later. Results are stored separately; the PDF isn't modified. Multi-column and mixed layouts are put in reading order; if a page comes out wrong, click through the blocks in *Page text order* yourself or ask Claude to sort it from the page image. If the OCR components aren't installed, the top bar offers *Install text recognition* when you open a scanned book (Python is installed first if needed).

### Library and other pages

- **Library:** filter by status (reading / unread / finished / shelved), folder, tag and reading list, with several sort orders and real covers. Selecting a reading list sorts by the list, with "up next" first.
- **Import web pages:** paste URLs (several at once) or pick from a browser bookmarks export; each page becomes a book.
- **Reading lists:** ordered reading plans that can include books you don't have yet; ask Claude to recommend or reorder. Mark a book as core, optional or reference only (the last two don't count toward progress), and attach backup books to switch to if one doesn't work out, with one-click switch and switch back.
- **Review:** browse all highlights and notes across books; select a few and send them to Claude for a recap or a quiz.
- **Keepsake page:** one page per book: when you started and finished, total time, the hours you usually read, every reading session, your favorite lines.
- **Journey:** days since you met Claude, conversations, books read together, favorite times of day, plus reading time, streaks and a heatmap. Undelivered margin notes and program errors are listed at the top, with a resend button and a "copy error report" for GitHub issues.
- **Settings:** language, proactive companion switches and budgets, conversation length and what happens when you switch books, spoiler protection, theme, Claude's long-term memories (view and delete), shortcuts, version & updates.

### Proactive companion

Only in companion mode. Defaults:

| Behavior | Default | What it does |
| --- | --- | --- |
| Margin notes | on, after a chapter | Claude reads the chapter and leaves notes on the page. By chapter or by page range, with a daily cap; can also happen when you enter a chapter |
| Collect terms | on | New concepts go into the glossary when you finish a chapter |
| Chapter outline | off | Key points with supporting quotes when you finish a chapter |
| Ask when stuck | on, 8 min | Same page for too long |
| Welcome back | on, after 6 h | A short recap of where you left off |
| Track learning | on, after 15 min | Quietly updates the book's learning summary and long-term memory after a session |
| Break reminder | off | |

**The companion doesn't grow forever:** past a set length (200k tokens by default) the conversation is compacted automatically, and when you switch books you can choose to compact the old conversation or start a fresh session (off by default). The top bar shows the companion's model and whether Claude is busy.

"Finished a chapter" means you moved on to the next chapter after spending enough time on this one (1 minute per 10 pages by default). Margin notes that couldn't be delivered are marked in the contents and can be resent. The daily defaults are 300 proactive notes and 200 proactive events shared across all books. Manga defaults to grouping every 5 finished pages; set the interval to 0 to disable it. Existing saved settings are kept. These are caps, not targets. They use the selected companion service's quota, so reduce the limits or turn off unwanted behaviors in Settings → Proactive companion.

### Claude's tools (`moread` MCP)

| Tool | Purpose |
| --- | --- |
| `get_reading_progress` | Current book, page, chapter, selection, today's reading time, reading list |
| `get_recent_context` | The book's learning summary, recent notes and chats in one go (for a fresh session) |
| `list_books` / `set_book_tags` | Library (filter by status, tag) / tagging |
| `list_reading_lists` / `save_reading_list` | Reading lists |
| `list_chapters` / `read_book_section` | Contents (with read marks), read the text |
| `search_book` | Hybrid semantic + BM25 search (RRF fusion) |
| `grep_book` | Exact / regex search |
| `view_page` | Render a PDF page (or a region of it) as an image for Claude |
| `get_image` / `get_attachment` | Look at an EPUB or comic image / an image you pasted |
| `locate_comic` | Inspect a comic page or zoom in by grid cell or relative coordinates |
| `list_annotations` / `add_annotation` / `reply_annotation` | Notes and discussions |
| `list_notes` / `write_note` | Chapter notes |
| `say` / `get_questions` | Talk in the sidebar / fetch messages from the reader |
| `save_chapter_outline` / `list_outlines` | Chapter outlines |
| `save_term` / `list_terms` | Glossary |
| `save_book_summary` | Per-book learning summary |
| `save_toc` | Rebuild the contents from the printed contents pages |
| `save_memory` / `recall_memory` / `update_memory` / `forget_memory` | Long-term memory across books (core memories, trigger words, version history) |
| `search_notes` | Search the notes, discussions, summaries, terms and memories of all your books by meaning |
| `set_book_type` | Study / fiction |
| `list_characters` / `save_character` / `merge_characters` | Fiction character files (every fact sourced) |
| `list_foreshadows` / `save_foreshadow` / `save_plot_summary` | Open threads and rolling plot summary |
| `lookup_word` / `save_dict_entry` / `save_glosses` / `save_translation` | Local dictionaries, entries / glosses / translations |
| `list_vocabulary` / `save_vocabulary` | Vocabulary book |

How Claude uses these tools (when to look at figures, what to write in notes, tone) is in [`CLAUDE.md`](CLAUDE.md) and [`.claude/skills/companion`](.claude/skills/companion). These instructions are in Chinese; Claude reads them fine and replies in your language. To add your own instructions without editing tracked files, create `CLAUDE.local.md` (not committed); Claude Code reads it together with CLAUDE.md.

## Updating

For `git clone` installs, updating is one click:

- **Settings → Version & updates** (at the bottom): *Check for updates* shows whether GitHub has a newer version and what changed; *Update* installs it. It takes about a minute; the reader disconnects briefly and the page reloads itself. By default it checks once a day in the background and shows a dot next to *Settings* when there's an update (it never updates on its own; you can turn the check off).
- **If the reader won't start**, double-click `更新.bat` on Windows or run `node scripts/update.mjs` from the project directory on Mac.

Updates only fast-forward (like `git pull --ff-only`) and run `npm install` only when dependencies changed. If anything goes wrong (download, dependencies, the new version not starting), it rolls back to the previous version automatically. Your books, notes and settings live in `data/`, the library folder and `config.local.json`, which are not tracked, so updates never touch them. If you've edited tracked files or made local commits, it won't update and tells you why. If the companion is running, close its window and start **Read with Claude** again afterwards so Claude picks up the new version.

Not a git install (downloaded zip)? Download the new version from GitHub and unzip it over the old one.

## Configuration

`config.json` holds the defaults. To change something, create `config.local.json` next to it with just the keys you want to change. It isn't committed and won't conflict with updates. For example, to keep your library elsewhere:

```json
{ "libraryDir": "D:/Books" }
```

| Key | Default | Notes |
| --- | --- | --- |
| `port` | 8848 | If you change it, change `.mcp.json` too |
| `libraryDir` | `./书库` | Library folder; relative paths are relative to the program folder |
| `spoilerGuard` | true | Initial spoiler-protection setting (Settings page wins afterwards) |
| `terminal` | `auto` | `console` keeps the companion in the classic console instead of Windows Terminal |
| `embedding.enabled` | true | Turn off to use keyword search only and skip the model download |
| `embedding.modelDir` | `.cache` in your user folder | **Must be an ASCII-only path** (onnxruntime on Windows can't read non-ASCII paths) |
| `ocr.python` | auto | Full path to Python if it isn't found automatically |

## Data and privacy

- Everything lives in `data/` (ignored by git): one folder per book (progress, notes, chats, outlines, terms, bookmarks, cached cover and OCR results) plus global journey, long-term memory and settings. **To back up, copy this folder.**
- The local server only listens on `127.0.0.1`. With *Phone reading* turned on (off by default), devices on your own Tailscale account can also connect, through an entrance limited to reading, notes, chat, and switching the reader and companion on this computer. The reader itself only goes online to download the search model once, to check GitHub for updates once a day (`git fetch`; can be turned off), and when you ask it to install OCR components, download the connection program for phone reading, import a web page or update. Conversations with Claude go through your own Claude Code.
- Spoiler protection is on by default: tools only return what you've read unless you agree otherwise.

## Known limitations

- **macOS preview.** Phone access, reminders, login startup, shortcuts and moving books to Trash are unavailable. See the [Mac guide](docs/macos.md#macos-quick-start).
- In companion mode Claude restarts the listener every 30 minutes (Monitor's time limit), which uses a tiny bit of your quota.
- Scanned PDFs can't be searched or highlighted before OCR, though Claude can still look at page images with `view_page`.
- DRM-free books only.
- Web import doesn't run page scripts, so pages that need a login or load their text with JavaScript can't be imported; local and LAN addresses are refused.
- The changelog (shown by the updater) and the instructions Claude reads are in Chinese; the interface, installer and console messages follow your language.
- `server/channel.js` is an older approach based on Claude Code channels (research preview) and isn't used.

## Acknowledgements

### Design references

- **[MoRead · 墨知](https://github.com/ovo066/MoRead)** (Android, GPL-3.0): this project's predecessor and inspiration; the repository name `moread-claude-reader` comes from it (with the author's permission). The companion features follow its design: proactive companion (margin notes while reading, asking when you're stuck, welcome back), three note styles, the journey page and its "real conversation rounds" metric, long-term memory, chapter outlines and terms, the review page, reading status (finished is derived from progress and can be overridden) and tags / groups (simplified here to folders plus string tags). No MoRead code was copied; the designs were reimplemented in JavaScript and adapted for PDF and Claude Code.
- **MoRead's language-learning features** (local MDX dictionaries, AI dictionary entries, inline glosses, paragraph translation, learning language): the foreign-language design follows them. The MDX parser doesn't use js-mdict (AGPL-3.0, incompatible with this project's MIT license); it was written from writemdict's public format description (MIT) without looking at other implementations (`server/mdict.js`, including RIPEMD-128). Glosses are drawn on a foliate overlay under the words instead of changing the book's DOM.
- **[SillyTavern](https://github.com/SillyTavern/SillyTavern) / [TauriTavern](https://github.com/Darkatse/TauriTavern)** (AGPL-3.0): character card field semantics and world-info matching rules (primary / secondary keys, constant entries, whole words, scan depth, order and budget) follow them; the code is original. Card parsing follows MoRead's `SillyTavernCardParser`, adding iTXt / zTXt chunks and the V3 nickname.

### Open-source code and models used

| Project | Used for | License |
| --- | --- | --- |
| [Tailscale](https://github.com/tailscale/tailscale) (tsnet) | Connection program for phone reading (downloaded only when turned on; full licenses are in the release) | BSD-3-Clause |
| [uqr](https://github.com/unjs/uqr) | QR codes in Settings (bundled in `vendor/`) | MIT |
| [foliate-js](https://github.com/johnfactotum/foliate-js) | EPUB rendering (bundled as source in `vendor/`) | MIT |
| [PDF.js](https://github.com/mozilla/pdf.js) | PDF rendering, text extraction, page images, covers | Apache-2.0 |
| [Transformers.js](https://github.com/huggingface/transformers.js) | Running the embedding model locally | Apache-2.0 |
| [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) ([Xenova conversion](https://huggingface.co/Xenova/multilingual-e5-small)) | Semantic search | MIT |
| [RapidOCR](https://github.com/RapidAI/RapidOCR) · [ONNX Runtime](https://github.com/microsoft/onnxruntime) · [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) | Local OCR for scanned PDFs (optional) | Apache-2.0 / MIT / Apache-2.0 or BSD-3 |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | The `moread` MCP server | MIT |
| [Readability](https://github.com/mozilla/readability) · [linkedom](https://github.com/WebReflection/linkedom) · [iconv-lite](https://github.com/ashtuchkin/iconv-lite) | Web import: extracting the article, parsing HTML, decoding GBK etc. | Apache-2.0 / ISC / MIT |
| [Lucide](https://lucide.dev) | Interface icons (a few dozen, inlined in `web/icons.js`) | ISC |
| [Express](https://expressjs.com/) · [marked](https://github.com/markedjs/marked) · [fflate](https://github.com/101arrowz/fflate) · [node-html-parser](https://github.com/taoqf/node-html-parser) · [Zod](https://github.com/colinhacks/zod) | Local server, Markdown, unzipping, HTML parsing, validation | MIT |

Full licenses of npm dependencies are in `node_modules/<package>/LICENSE`.

### Similar projects

If this one isn't what you need, one of these might be:

- [Albert-ycc/reading-companion](https://github.com/Albert-ycc/reading-companion): a macOS app for reading PDFs while asking Claude Code
- [JasonBates/claude-reader](https://github.com/JasonBates/claude-reader): EPUB / PDF reader + MCP where Claude highlights on the page in real time (Claude Desktop)
- [idleprocesscc/co-reading-mcp](https://github.com/idleprocesscc/co-reading-mcp): a co-reading MCP with reading progress and margin notes
- [cynicalight/NeoRead](https://github.com/cynicalight/NeoRead): local EPUB / PDF reader with Claude Code / Codex / Kimi CLI reading assistants

## Links

- [LINUX DO](https://linux.do): a friendly Chinese tech community

## License

[MIT](LICENSE) © 2026 mangosagocreamwithpomelo

Bundled third-party code and dependencies keep their own licenses; see [Acknowledgements](#acknowledgements).
