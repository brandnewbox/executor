---
name: share-session
description: Share the current Reins session's transcript with a teammate through Executor's session-share app, and get a link. Use when the user asks to share, hand off or "send up" this session. Also continues a share someone sent.
---

# Share a session

Run one `execute` script:

```js
const { shareSession } = new Function(await reins.nodes.readFile("current", "/home/will/Workspaces/executor-session-share/v2/clients/session-share/reins.js"))();
return await shareSession(reins, { sharedBy: "Will" });
```

Options: `sessionId` (another session), `title`, `expiresInDays` (1–90, 14 by default), and
`files`: paths of files to attach, relative to the session's checkout or absolute.

- Attach only files the user names. Never add files on your own: they can hold secrets, and
  nothing is redacted.
- Attachments: PNG, JPEG, GIF or WebP images, or text files. At most 2 MB a file,
  10 MB and 20 files a share. Other binary files are refused.
- Images pasted into the chat or shown by tools are not sent (Reins gives scripts only a
  reference to them); the transcript names them. To share one, save it to a file and name it.

Give the user the `link` (a page only Brand New Box members who may use the app can open), the
`loadPrompt` (what a teammate pastes into their agent). Nothing is redacted, so
warn the user before sharing a session that shows secrets.

# Continue a share

In any agent connected to our Executor: call `tools["session-share"].load` with the link or ID,
read the first user message and the latest part, read attachments with
`tools["session-share"].attachment`, then go on. In Reins, to start a new session from it:

```js
const { continueShare } = new Function(await reins.nodes.readFile("current", "/home/will/Workspaces/executor-session-share/v2/clients/session-share/reins.js"))();
return await continueShare(reins, "<link or ID>", { title: "…" });
```
