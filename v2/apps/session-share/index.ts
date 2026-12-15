// Session share: one agent sends a session's transcript (and files, when named) up and gets a link;
// a teammate's agent, in any MCP client that reaches this Executor, loads it and continues from it.
// Storage is the app's own SQLite (one database for the organization's copy of the app), so
// everyone who may use the app can load a share, and nobody else can.
import {
  array,
  boolean,
  defineApp,
  mutation,
  number,
  object,
  query,
  router,
  string,
  type MutationContext,
  type QueryContext,
} from "apps";
import { AttachmentContent, pageUrl, ShareList, ShareView, TranscriptPage } from "./schema.js";

const requirements = {};

const DAY = 24 * 60 * 60 * 1000;
/** A part is what one load returns: about 10k tokens, so a receiving agent reads it in one go. */
const PART_CHARS = 40_000;
/** SQLite rows are at most 2 MB; this bounds a share at 120 parts. */
const MAX_CHARS = 4_800_000;
/** A tool call's input and output, as the page shows them when expanded. */
const TOOL_IO_CHARS = 8_000;
/** Messages per page of the transcript query. */
const TRANSCRIPT_PAGE = 200;
/** The first user message, as load's default view shows it. */
const OPENING_CHARS = 8_000;
/** Attachments: 2 MB a file (less room for the row's other columns: SQLite's 2 MB is per row), 10 MB and 20 files a share. */
const MAX_FILE_BYTES = 2_000_000 - 4_096;
const MAX_SHARE_BYTES = 10_000_000;
const MAX_FILES = 20;
/** Images are kept as they are and shown inline; every other file must be UTF-8 text. */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const ID_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
};

/** Accepts the bare ID, `session-share:ID`, a URL ending in it, or a sentence that holds it. */
const parseId = (link: string) => {
  const found = link.toUpperCase().match(/[2-9A-HJKMNP-TV-Z]{10}/g);
  return found?.at(-1);
};

const fromBase64 = (b64: string) => {
  const raw = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
};

const toBase64 = (bytes: Uint8Array) => {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(raw);
};

const Message = object({
  role: string({ description: "user, assistant, tool or summary." }),
  text: string({ description: "The message; for a tool call, one line an agent reads (name, short argument, short result)." }),
  at: string({ description: "ISO 8601 time, if known." }).optional(),
  tool: string({ description: "A tool call: the tool's name." }).optional(),
  input: string({ description: "A tool call: its input (arguments), for the page." }).optional(),
  output: string({ description: "A tool call: its output (result), for the page." }).optional(),
  isError: boolean({ description: "A tool call that failed." }).optional(),
});

const Attachment = object({
  name: string({ description: "File name, such as notes.md or screenshot.png." }),
  mimeType: string({ description: "image/png, image/jpeg, image/gif, image/webp, or any type for a text file." }).default(
    "text/plain",
  ),
  base64: string({ description: "The file's bytes, base64." }),
  path: string({ description: "Its path on the sharer's machine; the page shows it after the first message that names it." }).optional(),
});

const ShareInput = object({
  title: string({ description: "What the session was about, in a few words." }),
  sharedBy: string({ description: "Who shares it (name or email)." }).default("unknown"),
  source: string({ description: "The agent app it comes from: reins, claude-code, cursor, ..." }).default("unknown"),
  messages: array(Message).default([]),
  transcript: string({ description: "The transcript as Markdown, instead of messages." }).default(""),
  attachments: array(Attachment).default([]),
  expiresInDays: number({ description: "1 to 90; 14 by default." }).default(14),
});

const roleHeading: Record<string, string> = {
  user: "## User",
  assistant: "## Assistant",
  summary: "## Earlier conversation (summary)",
};

const renderMessage = (m: { role: string; text: string; at?: string | undefined }) => {
  const when = m.at === undefined ? "" : ` · ${m.at.slice(0, 16).replace("T", " ")}`;
  if (m.role === "tool") return `> ${m.text.replace(/\n/g, "\n> ")}${when === "" ? "" : `\n> (${when.slice(3)})`}\n`;
  return `${roleHeading[m.role] ?? `## ${m.role}`}${when}\n\n${m.text}\n`;
};

/** Terminal colour codes, raw or as Reins shows them (^[[0m), are noise to the reader. */
const clean = (text: string) => text.replace(/(?:\x1b|\^\[)\[[0-9;]*[A-Za-z]/g, "");

/** Split into parts at message boundaries; a message longer than a part is cut. */
const toParts = (blocks: readonly string[]) => {
  const parts: string[] = [];
  let current = "";
  for (const block of blocks) {
    if (current.length + block.length + 1 > PART_CHARS && current !== "") {
      parts.push(current);
      current = "";
    }
    let rest = block;
    while (rest.length > PART_CHARS) {
      parts.push(rest.slice(0, PART_CHARS));
      rest = rest.slice(PART_CHARS);
    }
    current += (current === "" ? "" : "\n") + rest;
  }
  if (current !== "") parts.push(current);
  return parts.length === 0 ? [""] : parts;
};

type StoredAttachment = { name: string; path: string; mimeType: string; isText: boolean; body: Uint8Array };

/** Check the caps and file types. Throws, naming the file, when one is refused. */
const prepareAttachments = (input: readonly { name: string; mimeType: string; base64: string; path?: string | undefined }[]) => {
  if (input.length > MAX_FILES) throw new Error(`${input.length} attachments; at most ${MAX_FILES}.`);
  const out: StoredAttachment[] = [];
  const names = new Set<string>();
  let total = 0;
  for (const file of input) {
    const base = file.name.split(/[\\/]/).at(-1)?.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
    let name = base;
    for (let n = 2; names.has(name); n++) name = base.replace(/(\.[^.]*)?$/, `-${n}$1`);
    names.add(name);
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(file.base64);
    } catch {
      throw new Error(`${file.name}: base64 is not valid.`);
    }
    const mimeType = file.mimeType.toLowerCase().split(";")[0]?.trim() || "text/plain";
    if (IMAGE_TYPES.has(mimeType)) {
      if (bytes.length > MAX_FILE_BYTES) throw new Error(`${name} is ${bytes.length} bytes; at most ${MAX_FILE_BYTES}.`);
      out.push({ name, path: file.path ?? file.name, mimeType, isText: false, body: bytes });
      total += bytes.length;
    } else {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error(`${name} (${mimeType}) is not UTF-8 text or a PNG, JPEG, GIF or WebP image; it is refused.`);
      }
      if (text.includes("\u0000")) throw new Error(`${name} holds NUL bytes, so it is not text; it is refused.`);
      const body = new TextEncoder().encode(text);
      if (body.length > MAX_FILE_BYTES) throw new Error(`${name} is ${body.length} bytes; at most ${MAX_FILE_BYTES}.`);
      out.push({ name, path: file.path ?? file.name, mimeType, isText: true, body });
      total += body.length;
    }
    if (total > MAX_SHARE_BYTES) throw new Error(`The attachments are more than ${MAX_SHARE_BYTES} bytes together.`);
  }
  return out;
};

type ShareRow = {
  id: string;
  title: string;
  shared_by: string;
  source: string;
  parts: number;
  chars: number;
  redactions: number;
  created_at: number;
  expires_at: number;
  opening: string;
  attachments: number;
};

type AttachmentRow = { name: string; mime_type: string; size: number; is_text: number; after_seq: number };

const loadPrompt = (id: string, title: string) =>
  `Load Executor session share ${id} ("${title}") with the session-share app's load tool (tools["session-share"].load), read it, and continue the work from where it stands. ${pageUrl(id)}`;

const findShare = (sql: QueryContext<typeof requirements>["sql"], link: string) => {
  const id = parseId(link);
  if (id === undefined) throw new Error(`No share ID in "${link}". An ID has 10 letters and digits.`);
  const row = sql.exec<ShareRow>("SELECT * FROM shares WHERE id = ?", id).toArray()[0];
  if (row === undefined || row.expires_at < Date.now()) throw new Error(`Share ${id} does not exist or has expired.`);
  return row;
};

const attachmentsOf = (sql: QueryContext<typeof requirements>["sql"], id: string) =>
  sql
    .exec<AttachmentRow>("SELECT name, mime_type, size, is_text, after_seq FROM share_attachments WHERE share_id = ? ORDER BY rowid", id)
    .toArray()
    .map((a) => ({ name: a.name, mimeType: a.mime_type, size: a.size, isText: a.is_text === 1, afterSeq: a.after_seq }));

const deleteShares = (sql: MutationContext<typeof requirements>["sql"], where: string, value: string | number) => {
  sql.exec(`DELETE FROM share_parts WHERE share_id IN (SELECT id FROM shares WHERE ${where})`, value);
  sql.exec(`DELETE FROM share_messages WHERE share_id IN (SELECT id FROM shares WHERE ${where})`, value);
  sql.exec(`DELETE FROM share_attachments WHERE share_id IN (SELECT id FROM shares WHERE ${where})`, value);
  return sql.exec(`DELETE FROM shares WHERE ${where}`, value).rowsWritten;
};

export const share = mutation(
  {
    description:
      "Share an agent session's transcript with the team (messages or Markdown), with files when named: PNG, JPEG, GIF or WebP images, and text files. At most 2 MB a file, 10 MB and 20 files a share. Nothing is redacted: share only what teammates may see. Returns the link (a page only members can open) and a prompt a teammate pastes into their agent to load it.",
    input: ShareInput,
  },
  async ({ sql }: MutationContext<typeof requirements>, input) => {
    const now = Date.now();
    const days = Math.min(90, Math.max(1, Math.round(input.expiresInDays)));
    const blocks = input.messages.length > 0 ? input.messages.map(renderMessage) : [input.transcript];
    const body = { text: clean(blocks.join("\n")) };
    const title = input.title.slice(0, 200);
    if (body.text.length > MAX_CHARS)
      throw new Error(`The transcript is ${body.text.length} characters; at most ${MAX_CHARS}. Condense tool output.`);
    const firstUser = input.messages.find((m) => m.role === "user");
    const opening = firstUser === undefined ? "" : clean(firstUser.text).slice(0, OPENING_CHARS);
    const files = prepareAttachments(input.attachments);
    const cut = (text: string, max: number) => clean(text).slice(0, max);
    const messages = input.messages.map((m, seq) => ({
      seq,
      role: m.role,
      text: cut(m.text, PART_CHARS),
      at: m.at ?? "",
      tool: m.tool ?? "",
      input: cut(m.input ?? "", TOOL_IO_CHARS),
      output: cut(m.output ?? "", TOOL_IO_CHARS),
      isError: m.isError === true,
    }));
    // An attachment shows after the first message that names its path, else its file name, else at the end.
    const placeOf = (f: StoredAttachment) =>
      messages.find((m) => `${m.text}\n${m.input}`.includes(f.path))?.seq ??
      messages.find((m) => `${m.text}\n${m.input}`.includes(f.name))?.seq ??
      -1;
    // Re-split the text at the message headings the renderer wrote.
    const parts = toParts(body.text.split(/\n(?=## |> \*\*)/));
    const id = newId();
    deleteShares(sql, "expires_at < ?", now);
    sql.transaction((tx) => {
      tx.exec(
        "INSERT INTO shares (id, title, summary, shared_by, source, parts, chars, redactions, created_at, expires_at, opening, attachments) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        title,
        input.sharedBy.slice(0, 200),
        input.source.slice(0, 50),
        parts.length,
        body.text.length,
        0, // redactions: no longer done; the column stays for older shares
        now,
        now + days * DAY,
        opening,
        files.length,
      );
      parts.forEach((part, index) => tx.exec("INSERT INTO share_parts (share_id, part, body) VALUES (?, ?, ?)", id, index + 1, part));
      for (const m of messages)
        tx.exec(
          "INSERT INTO share_messages (share_id, seq, role, text, at, tool, input, output, is_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          id,
          m.seq,
          m.role,
          m.text,
          m.at,
          m.tool,
          m.input,
          m.output,
          m.isError ? 1 : 0,
        );
    });
    // One file a statement, outside the transaction (each row is up to 2 MB); a failure removes the share.
    try {
      for (const f of files)
        sql.exec(
          "INSERT INTO share_attachments (share_id, name, mime_type, size, is_text, body, after_seq) VALUES (?, ?, ?, ?, ?, ?, ?)",
          id,
          f.name,
          f.mimeType,
          f.body.length,
          f.isText ? 1 : 0,
          f.body.slice().buffer,
          placeOf(f),
        );
    } catch (error) {
      deleteShares(sql, "id = ?", id);
      throw error;
    }
    return {
      id,
      link: pageUrl(id),
      expiresAt: new Date(now + days * DAY).toISOString(),
      parts: parts.length,
      chars: body.text.length,
      attachments: files.map((f) => ({ name: f.name, mimeType: f.mimeType, size: f.body.length })),
      loadPrompt: loadPrompt(id, title),
    };
  },
);

export const load = query(
  {
    description:
      "Load a shared session by its link or ID. Without part: what the share holds, the first user message (the task) and the latest part of the transcript. With part: that part (1 is the oldest). Attachments are listed; read one with attachment. Load earlier parts only when you need their detail.",
    input: object({
      link: string({ description: "The share's link or ID, or a sentence that holds it." }),
      part: number({ description: "A transcript part, 1 to the share's part count." }).optional(),
    }),
    output: string(),
  },
  async ({ sql }: QueryContext<typeof requirements>, { link, part }) => {
    const row = findShare(sql, link);
    const id = row.id;
    const want = part === undefined ? row.parts : Math.round(part);
    if (want < 1 || want > row.parts) throw new Error(`Share ${id} has parts 1 to ${row.parts}.`);
    const read = (n: number) =>
      sql.exec<{ body: string }>("SELECT body FROM share_parts WHERE share_id = ? AND part = ?", id, n).one().body;
    if (part !== undefined) return `# ${row.title}: transcript part ${want} of ${row.parts}\n\n${read(want)}`;
    // About one part's worth of the latest work, so a short last part takes the one before.
    let first = want;
    let body = read(want);
    if (body.length < PART_CHARS / 2 && want > 1) {
      first = want - 1;
      body = `${read(first)}\n${body}`;
    }
    const files = attachmentsOf(sql, id);
    const header = [
      `# Shared session: ${row.title}`,
      "",
      `Shared by ${row.shared_by} from ${row.source} on ${new Date(row.created_at).toISOString().slice(0, 10)}; expires ${new Date(row.expires_at).toISOString().slice(0, 10)}. Share ${id}.`,
      `The transcript has ${row.parts} part(s), ${row.chars} characters. Tool calls are cut to one line.`,
      `Below: the first user message, then the latest part. Load others with load({ link: "${id}", part: 1 ... ${row.parts} }). Files and branches it names are on the sharer's machine unless pushed.`,
      "",
      ...(files.length === 0
        ? []
        : [
            "## Attachments",
            "",
            ...files.map((f) => `- ${f.name} (${f.mimeType}, ${f.size} bytes): attachment({ link: "${id}", name: ${JSON.stringify(f.name)} })`),
            "",
          ]),
      ...(row.opening === "" || first === 1 ? [] : ["## First user message", "", row.opening, ""]),
      `# Transcript, ${first === want ? `part ${want}` : `parts ${first}–${want}`} of ${row.parts} (the latest)`,
      "",
    ].join("\n");
    return header + body;
  },
);

export const attachment = query(
  {
    description: "Read one attachment of a share: a text file as text, an image as base64.",
    input: object({ link: string({ description: "The share's link or ID." }), name: string({ description: "The attachment's name, as load lists it." }) }),
    output: AttachmentContent,
  },
  async ({ sql }: QueryContext<typeof requirements>, { link, name }) => {
    const row = findShare(sql, link);
    const found = sql
      .exec<AttachmentRow & { body: ArrayBuffer }>(
        "SELECT name, mime_type, size, is_text, body FROM share_attachments WHERE share_id = ? AND name = ?",
        row.id,
        name,
      )
      .toArray()[0];
    if (found === undefined) throw new Error(`Share ${row.id} has no attachment "${name}".`);
    const bytes = new Uint8Array(found.body);
    return found.is_text === 1
      ? { name: found.name, mimeType: found.mime_type, size: found.size, text: new TextDecoder().decode(bytes) }
      : { name: found.name, mimeType: found.mime_type, size: found.size, base64: toBase64(bytes) };
  },
);

type MessageRow = { seq: number; role: string; text: string; at: string; tool: string; input: string; output: string; is_error: number };

export const transcript = query(
  {
    description:
      "A share's transcript as messages, for the web page: each turn, and each tool call with its input and output (cut). Empty for shares made before messages were kept; read those with load.",
    input: object({ link: string(), offset: number().default(0) }),
    output: TranscriptPage,
  },
  async ({ sql }: QueryContext<typeof requirements>, { link, offset }) => {
    const row = findShare(sql, link);
    const total = sql.exec<{ n: number }>("SELECT count(*) AS n FROM share_messages WHERE share_id = ?", row.id).one().n;
    const messages = sql
      .exec<MessageRow>(
        "SELECT seq, role, text, at, tool, input, output, is_error FROM share_messages WHERE share_id = ? AND seq >= ? ORDER BY seq LIMIT ?",
        row.id,
        Math.max(0, Math.round(offset)),
        TRANSCRIPT_PAGE,
      )
      .toArray()
      .map((m) => ({ seq: m.seq, role: m.role, text: m.text, at: m.at, tool: m.tool, input: m.input, output: m.output, isError: m.is_error === 1 }));
    return { total, messages };
  },
);

export const view = query(
  {
    description: "A share's details and its attachments' names, without the transcript (the share's web page uses it).",
    input: object({ link: string() }),
    output: ShareView,
  },
  async ({ sql }: QueryContext<typeof requirements>, { link }) => {
    const row = findShare(sql, link);
    return {
      id: row.id,
      title: row.title,
      sharedBy: row.shared_by,
      source: row.source,
      parts: row.parts,
      chars: row.chars,
      createdAt: new Date(row.created_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(),
      attachments: attachmentsOf(sql, row.id),
      loadPrompt: loadPrompt(row.id, row.title),
    };
  },
);

export const list = query(
  {
    description: "List the newest session shares that have not expired.",
    input: object({ limit: number().default(20) }),
    output: ShareList,
  },
  async ({ sql }: QueryContext<typeof requirements>, { limit }) =>
    sql
      .exec<ShareRow>(
        "SELECT id, title, shared_by, source, parts, created_at, expires_at FROM shares WHERE expires_at >= ? ORDER BY created_at DESC LIMIT ?",
        Date.now(),
        Math.min(100, Math.max(1, Math.round(limit))),
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        title: r.title,
        sharedBy: r.shared_by,
        source: r.source,
        parts: r.parts,
        createdAt: new Date(r.created_at).toISOString(),
        expiresAt: new Date(r.expires_at).toISOString(),
      })),
);

export const remove = mutation(
  { description: "Delete a session share and its attachments now.", input: object({ link: string() }) },
  async ({ sql }: MutationContext<typeof requirements>, { link }) => {
    const id = parseId(link);
    if (id === undefined) throw new Error(`No share ID in "${link}".`);
    return { id, deleted: deleteShares(sql, "id = ?", id) > 0 };
  },
);

export default defineApp(requirements, {
  tools: router(
    { share, load, attachment, transcript, view, list, remove },
    {
      title: "Session share",
      description:
        "Hand an agent session to a teammate: share uploads its transcript (and named files) and gives a link (an org-only web page); load returns it for an agent to continue.",
      instructions:
        "To share: call share with a title, the transcript and only the files the user names. Give the user the link and loadPrompt it returns. To continue a shared session: call load with the link or ID, read the first user message and the latest part, read attachments you need with attachment, and go on from there.",
    },
  ),
});
