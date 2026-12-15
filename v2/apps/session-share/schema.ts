/** Shapes the page and the server share; safe to import from browser and server code. */
import { array, boolean, number, object, string } from "apps";

export const ShareSummary = object({
  id: string(),
  title: string(),
  sharedBy: string(),
  source: string(),
  parts: number(),
  createdAt: string(),
  expiresAt: string(),
});

export const ShareList = array(ShareSummary);

export const AttachmentInfo = object({
  name: string(),
  mimeType: string(),
  size: number(),
  isText: boolean(),
  /** It shows after the message with this seq; -1 after the last. */
  afterSeq: number(),
});

export const TranscriptMessage = object({
  seq: number(),
  role: string(),
  text: string(),
  at: string(),
  tool: string(),
  input: string(),
  output: string(),
  isError: boolean(),
});

export const TranscriptPage = object({ total: number(), messages: array(TranscriptMessage) });

export const ShareView = object({
  id: string(),
  title: string(),
  sharedBy: string(),
  source: string(),
  parts: number(),
  chars: number(),
  createdAt: string(),
  expiresAt: string(),
  attachments: array(AttachmentInfo),
  loadPrompt: string(),
});

/** One attachment: a text file as text, an image as base64. */
export const AttachmentContent = object({
  name: string(),
  mimeType: string(),
  size: number(),
  text: string().optional(),
  base64: string().optional(),
});

/** Where the page lives: Executor serves it at <app-slug>.<organization-slug>.<EXECUTOR_APP_UI_BASE_URL>. */
export const PAGE_BASE = "https://session-share.executor.apps.brandnewops.com";
export const pageUrl = (id: string) => `${PAGE_BASE}/s/${id}`;
