// The share's web page: / lists the shares, /s/<ID> shows one as a chat transcript. The design is
// Juice's (style.css), ported as it is; this file wires it to the app's data. Executor signs the
// reader in with their Executor session, so only people who may use the app see it.
// Markdown becomes React elements (marked's lexer, no raw HTML); images show from their bytes.
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Lexer, type Token } from "marked";
import { string, type Infer } from "apps";
import { createAppClient, queryReference } from "apps/client";
import type { attachment, list, load, transcript, view } from "../index.js";
import { AttachmentContent, ShareList, ShareView, TranscriptPage } from "../schema.js";
import "./style.css";

const client = createAppClient();
const listRef = queryReference<typeof list>("list");
const viewRef = queryReference<typeof view>("view");
const loadRef = queryReference<typeof load>("load");
const transcriptRef = queryReference<typeof transcript>("transcript");
const attachmentRef = queryReference<typeof attachment>("attachment");

type View = Infer<typeof ShareView>;
type Message = Infer<typeof TranscriptPage>["messages"][number];
type FileInfo = View["attachments"][number];

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---------------------------------------------------------------------------------------------
// Icons (Juice's).

const svg = { fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const BrandMark = () => (
  <svg width="25" height="20" viewBox="0 0 25 20" fill="none" aria-hidden="true">
    <line x1="1.5" y1="4.5" x2="17.5" y2="4.5" stroke="#dc4d2f" strokeWidth="2.6" strokeLinecap="round" />
    <line x1="1.5" y1="10.5" x2="12.5" y2="10.5" stroke="#dc4d2f" strokeWidth="2.6" strokeLinecap="round" />
    <line x1="1.5" y1="16.5" x2="12.5" y2="16.5" stroke="#dc4d2f" strokeWidth="2.6" strokeLinecap="round" />
    <path d="M20.5 1.5L21.6 4.4L24.5 5.5L21.6 6.6L20.5 9.5L19.4 6.6L16.5 5.5L19.4 4.4L20.5 1.5Z" fill="#f3b32b" />
  </svg>
);
const ArrowIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" {...svg} aria-hidden="true">
    <line x1="7" y1="17" x2="17" y2="7" />
    <polyline points="7 7 17 7 17 17" />
  </svg>
);
const LinkIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" {...svg} aria-hidden="true">
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
);
const ChevronRight = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" {...svg}>
    <polyline points="9 6 15 12 9 18" />
  </svg>
);
const FileIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...svg}>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="8" y1="13" x2="16" y2="13" />
    <line x1="8" y1="17" x2="13" y2="17" />
  </svg>
);
const DownloadIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" {...svg} aria-hidden="true">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);
const CopyIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" {...svg} aria-hidden="true">
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);
const ToolIcon = ({ tool }: { tool: string }) => {
  if (tool === "search")
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" {...svg}>
        <circle cx="11" cy="11" r="7" />
        <line x1="20" y1="20" x2="16.65" y2="16.65" />
      </svg>
    );
  if (tool === "bash")
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" {...svg}>
        <polyline points="4 17 10 11 4 5" />
        <line x1="12" y1="19" x2="20" y2="19" />
      </svg>
    );
  if (tool === "read" || tool === "write" || tool === "edit") return <FileIcon />;
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" {...svg}>
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
};

// ---------------------------------------------------------------------------------------------
// Formatting.

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const time = (iso: string) =>
  iso === "" ? "" : new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
const size = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
const appName = (source: string) =>
  ({ reins: "Reins", "claude-code": "Claude Code", cursor: "Cursor", codex: "Codex" })[source] ?? source;

/** One line for a collapsed tool call: the first string argument, as Reins' getToolSummary picks it. */
const toolSummary = (input: string) => {
  try {
    const args: unknown = JSON.parse(input);
    if (args && typeof args === "object")
      for (const v of Object.values(args)) if (typeof v === "string" && v.length > 0) return v.split("\n")[0] ?? "";
  } catch {
    // Not JSON: the input is the argument itself.
  }
  return input.split("\n")[0] ?? "";
};

/** JSON with its keys and strings in syn-key and its numbers in syn-num, as the design shows it. */
function Highlighted({ text }: { text: string }) {
  try {
    JSON.parse(text);
  } catch {
    return <>{text}</>;
  }
  const out: ReactNode[] = [];
  const re = /("(?:[^"\\]|\\.)*")|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\btrue\b|\bfalse\b|\bnull\b)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <span key={m.index} className={m[1] ? "syn-key" : "syn-num"}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

// ---------------------------------------------------------------------------------------------
// Markdown: marked's lexer only; its tokens become React elements here, so a message's raw HTML
// stays text. Fenced code is the design's code block; everything else takes the .prose styles.

type Tok = Token & { tokens?: Token[]; items?: Tok[]; text?: string; href?: string; depth?: number; ordered?: boolean; start?: number | ""; lang?: string; header?: { tokens: Token[] }[]; rows?: { tokens: Token[] }[][] };

const inlineTokens = (tokens: readonly Token[] | undefined, key = ""): ReactNode[] =>
  (tokens ?? []).map((raw, i) => {
    const t = raw as Tok;
    const k = `${key}${i}`;
    switch (t.type) {
      case "strong":
        return <strong key={k}>{inlineTokens(t.tokens, k)}</strong>;
      case "em":
        return <em key={k}>{inlineTokens(t.tokens, k)}</em>;
      case "del":
        return <del key={k}>{inlineTokens(t.tokens, k)}</del>;
      case "codespan":
        return <code key={k}>{decode(t.text ?? "")}</code>;
      case "br":
        return <br key={k} />;
      case "link":
        return (
          <a key={k} href={/^(https?:|mailto:|\/|#)/i.test(t.href ?? "") ? t.href : undefined} target="_blank" rel="noreferrer noopener">
            {inlineTokens(t.tokens, k)}
          </a>
        );
      case "image":
        return <span key={k}>[{t.text || "image"}]</span>;
      case "text":
        return t.tokens ? <span key={k}>{inlineTokens(t.tokens, k)}</span> : <span key={k}>{decode(t.text ?? "")}</span>;
      default:
        return <span key={k}>{decode(t.raw)}</span>;
    }
  });

/** marked escapes &, <, >, " and ' in text; React escapes again, so undo marked's. */
const decode = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e] ?? _);

const blockTokens = (tokens: readonly Token[], key = ""): ReactNode[] =>
  tokens.map((raw, i) => {
    const t = raw as Tok;
    const k = `${key}${i}`;
    switch (t.type) {
      case "space":
      case "hr":
        return null;
      case "heading": {
        const H = (["h1", "h2", "h3", "h4", "h4", "h4"] as const)[(t.depth ?? 3) - 1] ?? "h4";
        return <H key={k}>{inlineTokens(t.tokens, k)}</H>;
      }
      case "paragraph":
        return <p key={k}>{inlineTokens(t.tokens, k)}</p>;
      case "code":
        return (
          <div key={k} className="code-block">
            {t.lang ? (
              <div className="code-block-bar">
                <span>{t.lang}</span>
              </div>
            ) : null}
            <pre>
              <code>{t.text}</code>
            </pre>
          </div>
        );
      case "blockquote":
        return <blockquote key={k}>{blockTokens(t.tokens ?? [], k)}</blockquote>;
      case "list": {
        const items = (t.items ?? []).map((item, j) => <li key={`${k}-${j}`}>{blockTokens(item.tokens ?? [], `${k}-${j}`)}</li>);
        return t.ordered ? (
          <ol key={k} start={t.start === "" ? undefined : t.start}>
            {items}
          </ol>
        ) : (
          <ul key={k}>{items}</ul>
        );
      }
      case "table":
        return (
          <table key={k}>
            <thead>
              <tr>
                {(t.header ?? []).map((c, j) => (
                  <th key={j}>{inlineTokens(c.tokens, `${k}h${j}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(t.rows ?? []).map((row, r) => (
                <tr key={r}>
                  {row.map((c, j) => (
                    <td key={j}>{inlineTokens(c.tokens, `${k}r${r}c${j}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
      case "text":
        // A tight list item's text: inline tokens, no paragraph margin.
        return <span key={k}>{t.tokens ? inlineTokens(t.tokens, k) : decode(t.text ?? "")}</span>;
      default:
        return <p key={k}>{t.raw}</p>;
    }
  });

function Markdown({ text }: { text: string }) {
  const nodes = useMemo(() => blockTokens(new Lexer({ gfm: true }).lex(text)), [text]);
  return <>{nodes}</>;
}

// ---------------------------------------------------------------------------------------------
// Attachments.

const fetchAttachment = (id: string, name: string) => client.query(attachmentRef, { link: id, name }, AttachmentContent);

function ImageAttachment({ id, file }: { id: string; file: FileInfo }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let made: string | undefined;
    fetchAttachment(id, file.name).then(
      (a) => {
        const raw = atob(a.base64 ?? "");
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        made = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
        setUrl(made);
      },
      (e: unknown) => setError(errorText(e)),
    );
    return () => {
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, file.name]);
  return (
    <figure className="image-attachment" style={{ margin: 0 }}>
      {url ? (
        <a href={url} download={file.name} title={`Download ${file.name}`}>
          <img src={url} alt={file.name} />
        </a>
      ) : (
        <div className="gradient-preview" style={{ background: "var(--ctrl-tile)" }} role="img" aria-label={error ?? `Loading ${file.name}`} />
      )}
      <figcaption className="attachment-meta">
        <span className="attachment-name">{file.name}</span>
        <span className="attachment-size">{error ? "not loaded" : size(file.size)}</span>
      </figcaption>
    </figure>
  );
}

function FileAttachment({ id, file }: { id: string; file: FileInfo }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="file-attachment">
      <span className="file-icon-tile" aria-hidden="true">
        <FileIcon />
      </span>
      <div className="file-info">
        <span className="attachment-name">{file.name}</span>
        <span className="attachment-size">{size(file.size)}</span>
      </div>
      <button
        type="button"
        className="btn-small"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          fetchAttachment(id, file.name)
            .then((a) => {
              const url = URL.createObjectURL(new Blob([a.text ?? ""], { type: `${file.mimeType};charset=utf-8` }));
              const link = document.createElement("a");
              link.href = url;
              link.download = file.name;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              setTimeout(() => URL.revokeObjectURL(url), 10_000);
            })
            .finally(() => setBusy(false));
        }}
      >
        <DownloadIcon />
        <span>{busy ? "…" : "Download"}</span>
      </button>
    </div>
  );
}

function Attachments({ id, files }: { id: string; files: readonly FileInfo[] }) {
  if (files.length === 0) return null;
  return (
    <div className="attachments-row">
      {files.map((f) => (f.isText ? <FileAttachment key={f.name} id={id} file={f} /> : <ImageAttachment key={f.name} id={id} file={f} />))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Turns: a user message, then the assistant's text and tool calls until the next user message.

type Block = { kind: "text"; message: Message } | { kind: "tools"; messages: Message[] };
type Turn = { kind: "user" | "summary"; message: Message } | { kind: "assistant"; blocks: Block[]; at: string };

const toTurns = (messages: readonly Message[]) => {
  const turns: Turn[] = [];
  for (const m of messages) {
    if (m.role === "user" || m.role === "summary") {
      turns.push({ kind: m.role, message: m });
      continue;
    }
    let turn = turns.at(-1);
    if (turn?.kind !== "assistant") {
      turn = { kind: "assistant", blocks: [], at: m.at };
      turns.push(turn);
    }
    const last = turn.blocks.at(-1);
    if (m.role === "tool") {
      if (last?.kind === "tools") last.messages.push(m);
      else turn.blocks.push({ kind: "tools", messages: [m] });
    } else turn.blocks.push({ kind: "text", message: m });
  }
  return turns;
};

function ToolItem({ message }: { message: Message }) {
  const [open, setOpen] = useState(false);
  const panel = `tool-panel-${message.seq}`;
  return (
    <div className="tool-item">
      <button type="button" className="tool-trigger" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        <span className="tool-icon" aria-hidden="true">
          <ToolIcon tool={message.tool} />
        </span>
        <span className="tool-name">{message.tool || "tool"}</span>
        <span className="tool-arg">{toolSummary(message.input)}</span>
        <span className="tool-chevron" aria-hidden="true">
          <ChevronRight />
        </span>
      </button>
      <div className={`tool-panel${open ? " open" : ""}`} id={panel}>
        {open && (
          <div className="tool-io-grid">
            <div className="tool-io-box">
              <div className="tool-io-label">Input</div>
              <pre className="tool-io-pre">
                <Highlighted text={message.input} />
              </pre>
            </div>
            <div className="tool-io-box">
              <div className="tool-io-label">{message.isError ? "Output (error)" : "Output"}</div>
              <pre className={`tool-io-pre${message.isError ? " tool-io-pre--error" : ""}`}>
                {message.output === "" ? "(no output)" : <Highlighted text={message.output} />}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TurnView({ turn, first, id, source, placed }: { turn: Turn; first: boolean; id: string; source: string; placed: Map<number, FileInfo[]> }) {
  const after = (seqs: readonly number[]) => <Attachments id={id} files={seqs.flatMap((s) => placed.get(s) ?? [])} />;
  if (turn.kind !== "assistant")
    return (
      <article className={`message-block${first ? " message-block--first" : ""}`} id={`m-${turn.message.seq}`}>
        <div className="message-header">
          <h2 className="role-heading">{turn.kind === "user" ? "User" : "Earlier conversation"}</h2>
          <span className="message-time">{time(turn.message.at)}</span>
        </div>
        <div className="prose">
          <Markdown text={turn.message.text} />
        </div>
        {after([turn.message.seq])}
      </article>
    );
  return (
    <article className={`message-block message-block--assistant${first ? " message-block--first" : ""}`}>
      <div className="message-header">
        <h2 className="role-heading">
          Assistant
          <span className="role-badge">{source}</span>
        </h2>
        <span className="message-time">{time(turn.at)}</span>
      </div>
      {turn.blocks.map((b) =>
        b.kind === "text" ? (
          <div key={b.message.seq} id={`m-${b.message.seq}`}>
            <div className="prose">
              <Markdown text={b.message.text} />
            </div>
            {after([b.message.seq])}
          </div>
        ) : (
          <div key={b.messages[0]!.seq}>
            <section className="tool-group" id={`m-${b.messages[0]!.seq}`} aria-label="Tool calls">
              <div className="tool-rail" aria-hidden="true"></div>
              <div className="tool-group-label">
                Ran {b.messages.length} {b.messages.length === 1 ? "step" : "steps"}
              </div>
              {b.messages.map((m) => (
                <ToolItem key={m.seq} message={m} />
              ))}
            </section>
            {after(b.messages.map((m) => m.seq))}
          </div>
        ),
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------------------------
// Frame: header, hero, continue band, footer.

function SiteHeader({ title }: { title?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <header className="site-header">
      <a href="/" className="brand" aria-label="Session share">
        <BrandMark />
        <span className="brand-wordmark">session share</span>
      </a>
      <div className="header-right">
        {title !== undefined && (
          <a href="#top" className="header-link">
            <span className="header-link-text">{title}</span>
            <ArrowIcon />
          </a>
        )}
        <button
          type="button"
          className="icon-btn"
          title={copied ? "Link copied" : "Copy session link"}
          aria-label="Copy session link"
          onClick={() => {
            void navigator.clipboard?.writeText(window.location.href).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          <LinkIcon />
        </button>
      </div>
    </header>
  );
}

function ContinueBand({ prompt }: { prompt: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="continue-band" id="continue-box">
      <div className="continue-inner">
        <h2 className="continue-heading">Continue this in your agent</h2>
        <p className="continue-copy">Paste this into Reins or Claude Code to continue the work from this transcript.</p>
        <button
          type="button"
          className="continue-copy-btn"
          onClick={() => {
            void navigator.clipboard?.writeText(prompt).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          <CopyIcon />
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
        <div className="continue-panel">{prompt}</div>
      </div>
    </section>
  );
}

const Footer = () => (
  <footer className="session-footer">
    <a href="/" className="footer-link">
      All shared sessions
    </a>
    <span className="footer-muted">Session share · Brand New Box only</span>
  </footer>
);

// ---------------------------------------------------------------------------------------------
// Scroll rail: the conversation's shape beside the transcript, on one axis: user prompts, answers,
// each tool call, attachments and the continue box, where they sit on the page. A box shows what
// is on screen; click or drag to move, hover for a label. Hidden under 900 px.

type RailKind = "user" | "summary" | "text" | "tools" | "files" | "continue";
type RailSource = { kind: RailKind; target: string; label: string; note: string; count?: number; paras: number[]; chars: number };
type RailMark = RailSource & { top: number; height: number };

const firstWords = (text: string, words = 8) => {
  const all = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*_`>[\]()|~-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  return all.slice(0, words).join(" ") + (all.length > words ? "…" : "");
};

const paragraphs = (text: string) => text.split(/\n\s*\n/).map((p) => p.trim().length).filter((n) => n > 0);

const railSources = (turns: readonly Turn[]): RailSource[] => {
  const out: RailSource[] = [];
  for (const t of turns) {
    if (t.kind !== "assistant") {
      const label = firstWords(t.message.text) || (t.kind === "user" ? "User" : "Earlier conversation");
      out.push({ kind: t.kind, target: `m-${t.message.seq}`, label, note: `${t.kind === "user" ? "User" : "Summary"} · ${time(t.message.at)}`, paras: paragraphs(t.message.text), chars: t.message.text.length });
      continue;
    }
    for (const b of t.blocks)
      if (b.kind === "text") {
        out.push({ kind: "text", target: `m-${b.message.seq}`, label: firstWords(b.message.text) || "Answer", note: `Assistant · ${time(b.message.at)}`, paras: paragraphs(b.message.text), chars: b.message.text.length });
      } else {
        const names = [...new Set(b.messages.map((m) => m.tool || "tool"))].slice(0, 3).join(", ");
        const n = b.messages.length;
        out.push({ kind: "tools", target: `m-${b.messages[0]!.seq}`, label: `Ran ${n} ${n === 1 ? "step" : "steps"}: ${names}`, note: time(b.messages[0]!.at), count: n, paras: [], chars: 0 });
      }
  }
  out.push({ kind: "continue", target: "continue-box", label: "Continue in your agent", note: "prompt", paras: [], chars: 0 });
  return out;
};

const pageTop = (el: Element) => el.getBoundingClientRect().top + window.scrollY;

// Marks sit where their part of the transcript sits (as a share of the rail's height), as
// horizontal bars: a prompt is a red bar across the rail (then its text as lines), an answer grey
// lines that fill the space the answer takes (a minimap of its paragraphs), each tool call a short
// light stripe, indented,
// an attachment a square, the end a cap. GAP keeps marks apart.
const GAP = 3;
const MAX_STRIPES = 40;
const RAIL_W = 41;
const L = 7; // the bars' left edge

type Bar = { x: number; y: number; w: number; h: number; tone: "accent" | "text" | "tool" | "file" | "cap" };
type Placed = RailMark & { y: number; size: number; bars: Bar[] };
type Layout = { placed: Placed[]; points: [number, number][] };

// A steady pseudo-random 0..1 from a number, so line widths vary like text but do not jump.
const wobble = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

/** An answer as lines of text filling `space` px: each paragraph gets lines by its length (at
 * least one), the last line of each shorter, a small break between paragraphs. */
const textLines = (paras: readonly number[], space: number, pitch: number, maxLines: number, seed: number): Bar[] => {
  const brk = pitch > 3 ? 2 : 1;
  const lens = paras.length > 0 ? paras : [1];
  const fit = Math.floor((space - brk * (lens.length - 1)) / pitch);
  const total = Math.min(Math.max(fit, lens.length), maxLines);
  const sum = lens.reduce((a, b) => a + b, 0);
  const bars: Bar[] = [];
  let y = 0;
  lens.forEach((len, i) => {
    if (bars.length >= total) return;
    const lines = Math.min(Math.max(Math.round((len / sum) * total), 1), total - bars.length);
    for (let l = 0; l < lines; l++) {
      const r = wobble(seed * 31 + i * 7 + l);
      const w = l === lines - 1 && lines > 1 ? 5 + Math.round(13 * r) : lines === 1 ? 10 + Math.round(12 * r) : 19 + Math.round(3 * r);
      bars.push({ x: L, y, w, h: 2, tone: "text" });
      y += pitch;
    }
    y += brk;
  });
  return bars;
};

const sizeOf = (bars: readonly Bar[]) => Math.max(...bars.map((b) => b.y + b.h), 1);

/** A mark's bars in `space` px of rail; `tight` packs them for dense pages. */
const barsOf = (m: RailMark, space: number, tight: number): Bar[] => {
  const pitch = tight > 0 ? 3 : 4;
  const seed = Number(m.target.replace(/\D/g, "")) || 1;
  if (m.kind === "user" || m.kind === "summary") {
    // A red bar starts the section; the prompt's own text follows as lines when there is room.
    const head: Bar = { x: L, y: 0, w: RAIL_W - 2 * L, h: 3, tone: m.kind === "user" ? "accent" : "cap" };
    const room = space - 3 - pitch;
    if (tight > 1 || room < 2 * pitch) return [head];
    return [head, ...textLines(m.paras, room, pitch, 200, seed).map((b) => ({ ...b, y: b.y + 3 + pitch }))];
  }
  if (m.kind === "text") return textLines(m.paras, space, pitch, tight > 1 ? 3 : 200, seed);
  if (m.kind === "tools") {
    // Stripes spread out (up to 6 px apart) to fill the space the calls take on the page.
    const n = Math.min(m.count ?? 1, MAX_STRIPES);
    const step = tight > 0 ? pitch : Math.min(Math.max(Math.floor(space / n), pitch), 6);
    return Array.from({ length: n }, (_, i) => ({ x: L + 6, y: i * step, w: 9, h: Math.min(pitch - 1, 2), tone: "tool" as const }));
  }
  if (m.kind === "files") return [{ x: L, y: 0, w: 6, h: 6, tone: "file" }];
  return [{ x: L, y: 0, w: RAIL_W - 2 * L, h: 2, tone: "cap" }];
};

/** When the marks do not fit, bars pack closer, then answers shorten, then answers drop out. */
const layout = (marks: readonly RailMark[], from: number, to: number, height: number): Layout => {
  const span = Math.max(to - from, 1);
  const tries: [number, (m: RailMark) => boolean][] = [
    [0, () => true],
    [1, () => true],
    [2, () => true],
    [2, (m) => m.kind !== "text"],
  ];
  let placed: Placed[] = [];
  for (const [tight, keep] of tries) {
    const shown = marks.filter(keep);
    placed = shown.map((m, i) => {
      // An answer may fill the rail down to where the next mark starts.
      const next = shown[i + 1];
      const space = ((next ? next.top - m.top : m.height) / span) * height - GAP - 2;
      const bars = barsOf(m, space, tight);
      return { ...m, y: ((m.top - from) / span) * height, size: sizeOf(bars), bars };
    });
    if (placed.reduce((n, p) => n + p.size + GAP, 0) <= height) break;
  }
  for (let i = 0; i < placed.length; i++) {
    const p = placed[i]!;
    const prev = placed[i - 1];
    p.y = Math.max(p.y, prev ? prev.y + prev.size + GAP : 0);
  }
  for (let i = placed.length - 1; i >= 0; i--) {
    const p = placed[i]!;
    const next = placed[i + 1];
    p.y = Math.round(Math.min(p.y, next ? next.y - GAP - p.size : height - p.size));
  }
  // Page position ↔ rail position, through the marks, so the box and a click agree with them.
  const points: [number, number][] = [[from, 0], ...placed.map((p): [number, number] => [p.top, p.y]), [to, height]];
  return { placed, points };
};

const through = (points: readonly [number, number][], x: number, a: 0 | 1) => {
  const b = a === 0 ? 1 : 0;
  if (x <= points[0]![a]) return points[0]![b];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    if (x <= q[a]) return q[a] === p[a] ? q[b] : p[b] + ((x - p[a]) / (q[a] - p[a])) * (q[b] - p[b]);
  }
  return points.at(-1)![b];
};

const EDGE = 24;
// The rail starts this far below the transcript's top edge, level with the first message.
const START = 36;

function ScrollRail({ turns, ready }: { turns: readonly Turn[]; ready: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const [marks, setMarks] = useState<RailMark[]>([]);
  const [range, setRange] = useState({ from: 0, to: 1 });
  const [scroll, setScroll] = useState({ y: 0, view: 1 });
  const [hover, setHover] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const sources = useMemo(() => railSources(turns), [turns]);

  const measure = useCallback(() => {
    const found: RailMark[] = [];
    for (const s of sources) {
      const el = document.getElementById(s.target);
      if (el) found.push({ ...s, top: pageTop(el), height: el.getBoundingClientRect().height });
    }
    document.querySelectorAll(".transcript-col .attachments-row").forEach((row, i) => {
      const names = [...row.querySelectorAll(".attachment-name")].map((n) => n.textContent ?? "");
      found.push({ kind: "files", target: (row.id ||= `files-${i}`), label: names.join(", "), note: `${names.length} ${names.length === 1 ? "file" : "files"}`, paras: [], chars: 0, top: pageTop(row), height: row.getBoundingClientRect().height });
    });
    found.sort((a, b) => a.top - b.top);
    const col = document.querySelector(".transcript-col");
    const band = document.getElementById("continue-box");
    setMarks(found);
    if (col && band) setRange({ from: pageTop(col), to: pageTop(band) + band.getBoundingClientRect().height });
    setScroll({ y: window.scrollY, view: window.innerHeight });
  }, [sources]);

  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setScroll({ y: window.scrollY, view: window.innerHeight }));
    };
    later();
    const observer = new ResizeObserver(later);
    observer.observe(document.body);
    window.addEventListener("resize", later);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", later);
      window.removeEventListener("scroll", onScroll);
    };
  }, [ready, measure]);

  // The rail runs from where the transcript starts (or the window's top edge) to the continue
  // box's end (or the window's bottom edge).
  const top = Math.max(EDGE, range.from + START - scroll.y);
  const height = Math.max(Math.min(scroll.view - EDGE, range.to - scroll.y) - top, 40);
  const { placed, points } = useMemo(() => layout(marks, range.from, range.to, height), [marks, range, height]);

  useEffect(() => {
    document.body.classList.toggle("rail-peek", hover !== undefined && !dragging);
    return () => document.body.classList.remove("rail-peek");
  }, [hover, dragging]);

  if (!ready || placed.length === 0) return <nav className="scroll-rail" aria-hidden="true" />;

  const toRail = (y: number) => through(points, y, 0);
  const toPage = (y: number) => through(points, y, 1);
  const railY = (e: ReactPointerEvent) => e.clientY - track.current!.getBoundingClientRect().top;
  const markAt = (y: number) => {
    let best: Placed | undefined;
    const d = (p: Placed) => (y < p.y ? p.y - y : y > p.y + p.size ? y - p.y - p.size : 0);
    for (const p of placed) if (d(p) <= 4 && (!best || d(p) < d(best))) best = p;
    return best;
  };
  const center = (y: number, smooth: boolean) => window.scrollTo({ top: toPage(y) - scroll.view / 2, behavior: smooth ? "smooth" : "auto" });
  const inView = (p: Placed) => p.top < scroll.y + scroll.view && p.top + p.height > scroll.y;
  const bandTop = toRail(scroll.y);
  const bandEnd = toRail(scroll.y + scroll.view);
  const tip = dragging ? undefined : placed.find((p) => p.target === hover);

  return (
    <nav className="scroll-rail" aria-label="Conversation outline" style={{ top, height }}>
      <div
        className={`rail-track${dragging ? " dragging" : ""}`}
        ref={track}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, moved: false };
        }}
        onPointerMove={(e) => {
          const y = railY(e);
          if (drag.current) {
            if (!drag.current.moved && Math.abs(e.clientY - drag.current.y) > 3) {
              drag.current.moved = true;
              setDragging(true);
            }
            if (drag.current.moved) center(y, false);
          }
          setHover(markAt(y)?.target);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          setDragging(false);
          if (!d || d.moved) return;
          const m = markAt(railY(e));
          if (m) window.scrollTo({ top: m.top - 24, behavior: "smooth" });
          else center(railY(e), true);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerLeave={() => !drag.current && setHover(undefined)}
        onClick={(e) => e.detail !== 0 && e.preventDefault()}
      >
        <span className="rail-window" aria-hidden="true" style={{ top: Math.round(bandTop) - 4, height: Math.round(Math.max(bandEnd - bandTop, 10)) + 8 }} />
        {placed.map((p) => (
          <a
            key={p.target}
            href={`#${p.target}`}
            className={`rail-mark rail-mark--${p.kind}${inView(p) ? " in-view" : ""}${hover === p.target ? " hovered" : ""}`}
            aria-label={`${p.label}, ${p.note}`}
            style={{ top: p.y, height: p.size }}
          >
            {p.bars.map((b, i) => (
              <span key={i} className={`rail-bar rail-bar--${b.tone}`} style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />
            ))}
          </a>
        ))}
        {tip && (
          <div className="rail-tip" role="tooltip" style={{ top: Math.min(Math.max(tip.y + tip.size / 2, 18), height - 18) }}>
            <span className="rail-tip-label">{tip.label}</span>
            <span className="rail-tip-note">{tip.note}</span>
          </div>
        )}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------
// Pages.

function Share({ id }: { id: string }) {
  const [view, setView] = useState<View>();
  const [messages, setMessages] = useState<Message[]>();
  const [legacy, setLegacy] = useState<string[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    (async () => {
      const v = await client.query(viewRef, { link: id }, ShareView);
      if (!live) return;
      setView(v);
      const all: Message[] = [];
      for (;;) {
        const page = await client.query(transcriptRef, { link: id, offset: all.length }, TranscriptPage);
        all.push(...page.messages);
        if (page.messages.length === 0 || all.length >= page.total) break;
      }
      if (!live) return;
      if (all.length > 0) return setMessages(all);
      // A share made before messages were kept: show its parts.
      const parts: string[] = [];
      for (let part = 1; part <= v.parts; part++)
        parts.push((await client.query(loadRef, { link: id, part }, string())).replace(/^# .*\n\n/, ""));
      if (live) setLegacy(parts);
    })().catch((e: unknown) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [id]);

  const turns = useMemo(() => toTurns(messages ?? []), [messages]);
  const placed = useMemo(() => {
    const map = new Map<number, FileInfo[]>();
    const lastSeq = messages?.at(-1)?.seq ?? -1;
    for (const f of view?.attachments ?? []) {
      const seq = f.afterSeq === -1 ? lastSeq : f.afterSeq;
      map.set(seq, [...(map.get(seq) ?? []), f]);
    }
    return map;
  }, [view, messages]);

  if (error || !view)
    return (
      <>
        <SiteHeader />
        <main className="transcript-col">
          <p className="state-line">{error ?? "Loading…"}</p>
        </main>
      </>
    );

  return (
    <>
      <SiteHeader title={view.title} />
      <section className="session-hero session-hero--share" id="top">
        <div className="hero-inner">
          <div className="hero-title-wrap">
            <h1 className="hero-title">{view.title}</h1>
          </div>
          <div className="meta-row">
            <span className="meta-item meta-item--by">
              Shared by {view.sharedBy} from {appName(view.source)}
            </span>
            <span className="meta-item">{day(view.createdAt)}</span>
            <span className="meta-item">Expires {day(view.expiresAt)}</span>
          </div>
        </div>
      </section>
      <ScrollRail turns={turns} ready={messages !== undefined || legacy !== undefined} />
      <main className="transcript-col transcript-col--railed">
        {messages === undefined && legacy === undefined && <p className="state-line">Loading the transcript…</p>}
        {turns.map((t, i) => (
          <TurnView
            key={t.kind === "assistant" ? `a-${t.blocks[0]?.kind === "text" ? t.blocks[0].message.seq : t.blocks[0]?.messages[0]?.seq}` : `u-${t.message.seq}`}
            turn={t}
            first={i === 0}
            id={view.id}
            source={view.source}
            placed={placed}
          />
        ))}
        {legacy?.map((part, i) => (
          <article key={i} className={`message-block${i === 0 ? " message-block--first" : ""}`}>
            <div className="message-header">
              <h2 className="role-heading">
                Transcript <span className="role-badge">part {i + 1} of {legacy.length}</span>
              </h2>
            </div>
            <div className="prose">
              <Markdown text={part} />
            </div>
            {i === legacy.length - 1 && <Attachments id={view.id} files={view.attachments} />}
          </article>
        ))}
      </main>
      <ContinueBand prompt={view.loadPrompt} />
      <Footer />
    </>
  );
}

function Shares() {
  const [shares, setShares] = useState<Infer<typeof ShareList>[number][]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    client.query(listRef, { limit: 100 }, ShareList).then(
      (s) => setShares([...s]),
      (e: unknown) => setError(errorText(e)),
    );
  }, []);
  return (
    <>
      <SiteHeader />
      <section className="session-hero" id="top">
        <div className="hero-inner">
          <div className="hero-title-wrap">
            <h1 className="hero-title">Shared sessions</h1>
          </div>
          <div className="meta-row">
            <span>{shares ? `${shares.length} ${shares.length === 1 ? "share" : "shares"}, newest first` : "Loading…"}</span>
          </div>
        </div>
      </section>
      <main className="transcript-col">
        {error && <p className="state-line">{error}</p>}
        {shares?.length === 0 && <p className="state-line">Nothing shared yet.</p>}
        {shares?.map((s, i) => (
          <a key={s.id} href={`/s/${s.id}`} className={`message-block share-list-item${i === 0 ? " message-block--first" : ""}`}>
            <div className="message-header" style={{ marginBottom: 6 }}>
              <h2 className="role-heading">{s.title}</h2>
              <span className="message-time">{day(s.createdAt)}</span>
            </div>
            <div className="meta-row" style={{ marginTop: 0, animation: "none" }}>
              <span>
                Shared by <span className="meta-strong">{s.sharedBy}</span> from {appName(s.source)}
              </span>
              <span className="meta-sep" aria-hidden="true">
                ·
              </span>
              <span>Expires {day(s.expiresAt)}</span>
            </div>
          </a>
        ))}
      </main>
      <Footer />
    </>
  );
}

function App() {
  const match = window.location.pathname.match(/^\/s\/([A-Za-z0-9]{10})\/?$/);
  return match?.[1] ? <Share id={match[1].toUpperCase()} /> : <Shares />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
