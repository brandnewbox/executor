// Reins client for the session-share app. Share the current session in one `execute` script:
//
//   const { shareSession } = new Function(await reins.nodes.readFile("current", "<checkout>/v2/clients/session-share/reins.js"))();
//   return await shareSession(reins, { sharedBy: "Will", files: ["notes/plan.md", "shot.png"] });
//   // → { link, id, parts, attachments, loadPrompt }
//
// It calls the app through Reins' MCP server "executor" (our Executor, signed in as the user).
//
// It turns a session's entries into the app's generic input: user and assistant text in full,
// compaction summaries, and each tool call cut to one line of arguments and a short result.
// Thinking is left out. Nothing is redacted: share only what teammates may see.
//
// Images pasted into a message or returned by a tool are not sent: Reins' entries hold only a
// reference to them (attachmentId), and no script API returns their bytes. The transcript names
// them. Files go along only when named in `files` (paths on the session's node, relative to its
// checkout or absolute): PNG, JPEG, GIF and WebP images, or text.

const ARG_CHARS = 300;
const RESULT_CHARS = 400;
/** A tool call's input and output for the share's page (expanded view). */
const IO_CHARS = 6000;

const cut = (text, max) => {
  const s = String(text ?? "").trim();
  return s.length <= max ? s : `${s.slice(0, max)}… [${s.length - max} more chars]`;
};

const imageNote = (b) =>
  `[image${b.filename ? `: ${b.filename}` : ""}, ${b.mimeType ?? "image"}${b.byteSize ? `, ${Math.round(b.byteSize / 1024)} KB` : ""}; not included in the share]`;

const textOf = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) => (b.type === "text" ? b.text : b.type === "image" ? imageNote(b) : ""))
    .filter((t) => t !== "")
    .join("\n\n");
};

const argsOf = (name, args) => {
  if (args == null) return "";
  if (typeof args.command === "string") return args.command;
  if (typeof args.path === "string") return args.path;
  if (typeof args.code === "string") return args.code;
  if (typeof args.query === "string") return args.query;
  return JSON.stringify(args);
};

const toMessage = (e) => {
  if (e.type === "user") return { role: "user", text: textOf(e.content), at: e.createdAt };
  if (e.type === "assistant") {
    const text = textOf(e.content);
    return text === "" ? null : { role: "assistant", text, at: e.createdAt };
  }
  if (e.type === "compactionSummary") return { role: "summary", text: e.summary ?? textOf(e.content), at: e.createdAt };
  if (e.type === "toolCall") {
    const call = `**${e.name}** \`${cut(argsOf(e.name, e.arguments), ARG_CHARS).replace(/`/g, "'").replace(/\n/g, " ⏎ ")}\``;
    const r = e.result;
    const result = r == null ? "(no result)" : `${r.isError ? "error: " : "→ "}${cut(r.contentPreview, RESULT_CHARS)}`;
    const args = e.arguments ?? {};
    const input = Object.keys(args).length === 1 && typeof Object.values(args)[0] === "string" ? Object.values(args)[0] : JSON.stringify(args, null, 2);
    const output = r == null ? "" : Array.isArray(r.content) ? textOf(r.content) : (r.contentPreview ?? "");
    return { role: "tool", text: `${call}\n${result}`, tool: e.name, input: cut(input, IO_CHARS), output: cut(output, IO_CHARS), isError: r?.isError === true, at: e.createdAt };
  }
  return null;
};

// A message and its tool calls share a seq, so each page starts one seq back and repeats are dropped.
const allEntries = async (reins, sessionId) => {
  const entries = [];
  const seen = new Set();
  let afterSeq;
  for (;;) {
    const page = await reins.sessions.entries(sessionId, { order: "asc", limit: 1000, includeContent: true, ...(afterSeq === undefined ? {} : { afterSeq }) });
    for (const e of page) {
      const key = `${e.type}:${e.seq}:${e.id ?? ""}`;
      if (!seen.has(key)) (seen.add(key), entries.push(e));
    }
    if (page.length < 1000) return entries;
    afterSeq = page[page.length - 1].seq - 1;
  }
};

const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", md: "text/markdown", json: "application/json", html: "text/html", csv: "text/csv" };

// Reins scripts have neither Buffer nor btoa.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const base64Of = (bytes) => {
  const out = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out.push(
      B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "="),
    );
  }
  return out.join("");
};

/** Read the named files from the session's node. The app checks the caps and refuses binary files that are not images. */
const readFiles = async (reins, session, files) => {
  const out = [];
  for (const path of files) {
    const absolute = path.startsWith("/") || path.startsWith("~") ? path : `${session.source.path.replace(/\/$/, "")}/${path}`;
    const bytes = await reins.nodes.readFile(session.source.nodeId, absolute, { binary: true });
    const ext = absolute.split(".").at(-1)?.toLowerCase() ?? "";
    out.push({ name: absolute.split("/").at(-1), path, mimeType: MIME[ext] ?? "text/plain", base64: base64Of(bytes) });
  }
  return out;
};

const exportSession = async (reins, { sessionId = "current", title, sharedBy = "unknown", files = [], expiresInDays = 14 } = {}) => {
  const session = sessionId === "current" ? await reins.sessions.current() : await reins.sessions.get(sessionId);
  const messages = (await allEntries(reins, session.id)).map(toMessage).filter((m) => m !== null && m.text !== "");
  return {
    title: title ?? session.name ?? (session.firstMessage ?? "Reins session").replace(/…? \[\d+ more chars\]$/, "").trim().slice(0, 80),
    sharedBy,
    source: "reins",
    messages,
    attachments: await readFiles(reins, session, files),
    expiresInDays,
  };
};

/** Start a new Reins session from a loaded share: the share goes in as a hidden block of its first message. */
const startFromShare = async (
  reins,
  handoff,
  {
    title,
    parentSessionId = null,
    prompt = "Continue the shared session below from where it stands. First say in a few lines what you take over and what you will do next.",
  } = {},
) =>
  reins.sessions.start([prompt, { text: handoff, hidden: true, label: "Shared session" }], {
    parentSessionId,
    ...(title === undefined ? {} : { title }),
  });

/** Export a session and share it through Reins' "executor" MCP server; returns the share's link. */
const shareSession = async (reins, { server = "executor", ...options } = {}) => {
  const input = await exportSession(reins, options);
  const result = await reins.tools.call(`mcp__${server}__call`, { calls: { path: 'tools["session-share"].share', input } });
  const outcome = result?.structuredContent ?? JSON.parse(result?.content?.[0]?.text ?? "null");
  const call = outcome?.execution?.value ?? outcome?.value ?? outcome;
  if (!call?.ok) throw new Error(`share failed: ${JSON.stringify(outcome).slice(0, 1000)}`);
  return call.value;
};

/** Load a share through the "executor" MCP server and start a new Reins session from it. */
const continueShare = async (reins, link, { server = "executor", ...options } = {}) => {
  const result = await reins.tools.call(`mcp__${server}__call`, { calls: { path: 'tools["session-share"].load', input: { link } } });
  const outcome = result?.structuredContent ?? JSON.parse(result?.content?.[0]?.text ?? "null");
  const call = outcome?.execution?.value ?? outcome?.value ?? outcome;
  if (!call?.ok) throw new Error(`load failed: ${JSON.stringify(outcome).slice(0, 1000)}`);
  return startFromShare(reins, call.value, options);
};

return { exportSession, shareSession, startFromShare, continueShare };
