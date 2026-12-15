# Session share

Hand an agent session to a teammate. `share` stores a session's transcript, and files when the
sharer names them, and returns a link; `load` gives the transcript back for any agent to read and
continue from. A one-time handoff, not live sharing. A share is the transcript only: no summary.

**Interface:** native app (no provider, no accounts) with a web page (`ui/`). Storage is the
app's own SQLite (`migrations/`), one database for the organization's copy of the app.

**Page:** `https://session-share.executor.apps.brandnewops.com/s/<ID>` shows a share as a chat
transcript: the title, sharer and dates at the top; each user message and each assistant turn as
a message with its Markdown rendered; tool calls in groups ("Ran 3 steps"), one line each (name and
first argument), opened to show their input and output; attachments after the first message that
names their path or file name (else at the end); the prompt to continue in an agent, with Copy, at
the bottom. A rail in the left gutter (hidden under 900 px) is a minimap of the transcript in horizontal
bars, from its start to the continue box: a red bar starts each prompt, answers are grey lines that
fill the space they take on the page (by paragraph), each tool call is a short light stripe,
indented, an attachment a square, the end a cap; marks keep a minimum gap. A box shows the part on
screen; click or drag to move; hover a mark for its first words and time (the page dims behind the
label).
Thinking is never exported. Shares made before the page had messages show their parts.
The design is a Juice generation, ported as it is (`ui/style.css`). `/` lists the shares. Executor signs the reader in with their
Executor session and lets in only those who may use the app (its audience; it is private to its
creator now). It needs `EXECUTOR_APP_UI_BASE_URL=https://apps.brandnewops.com` and the
`session-share.executor.apps.brandnewops.com` record and Ingress (brandnewbox/dns#48,
brandnewbox/brandnewbox-shared-stack#31). `PAGE_BASE` in `schema.ts` holds the address. The page
renders Markdown with `marked`'s lexer into React elements only (raw HTML stays text), and shows
images from their bytes.

**Tools**

| Tool | Kind | What it does |
|---|---|---|
| `share` | mutation | `{ title, sharedBy, source, messages[] \| transcript, attachments[], expiresInDays }` → `{ id, link (the page), expiresAt, parts, attachments, loadPrompt }` |
| `load` | query | `{ link, part? }` → Markdown. No `part`: header, attachment list, the first user message and the latest part(s). With `part`: that part |
| `attachment` | query | `{ link, name }` → a text file as text, an image as base64 |
| `transcript` | query | `{ link, offset }` → `{ total, messages }`, 200 at a time: the page's messages, with each tool call's input and output (at most 8,000 characters each) |
| `view` | query | A share's details and attachment list, without the transcript (the page uses it) |
| `list` | query | Shares that have not expired, newest first |
| `remove` | mutation | Delete a share and its attachments now |

`messages` is the generic input: `{ role: user | assistant | tool | summary, text, at? }`. An
adapter per agent app makes it (Reins: `v2/clients/session-share/reins.js`; its `shareSession`
exports a session and shares it through Reins' `executor` MCP server in one call, and `SKILL.md`
beside it tells a Reins agent how). `transcript` takes Markdown as it is, for apps with no adapter.

**Attachments:** `{ name, mimeType, base64 }`. PNG, JPEG, GIF and WebP images are kept as they
are; any other file must be UTF-8 text; other binary files are refused. At most 2 MB a file, 10 MB and 20 files a share. Reins sends only files the
user names: pasted images and images in tool results are references in Reins' entries (no script
API gives their bytes), so the transcript names them and they stay out.

**Access:** whoever may use the app in the organization can list and load every share, and
remove any. There is no per-share permission and no public link. The app sees no caller
identity, so `sharedBy` is what the sharer says.

**Privacy:** nothing is redacted. The transcript, tool input and output and attached files are
stored as sent, so share only sessions and files your teammates may see. Shares expire (14 days by
default, at most 90); `share` deletes expired ones.

**Limits:** a part is 40,000 characters (about 10k tokens); a share is at most 4.8 MB of text
(SQLite rows are at most 2 MB, so the text is stored in parts). The Reins adapter keeps text in
full and cuts each tool call to 300 characters of arguments and 400 of result: a 1,700-entry
session (5.1 MB raw) became 0.7 MB in 18 parts.

**Known gaps**

- No upload from an agent with no shell or script tool: it would have to write the whole
  transcript into the tool call.
- Shares made before migration 0002 keep their summary in the database; nothing shows it.
