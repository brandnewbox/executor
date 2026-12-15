-- Transcript only: the first user message is kept for load's default view. shares.summary stays
-- (older shares have one) but new shares leave it empty.
ALTER TABLE shares ADD COLUMN opening TEXT NOT NULL DEFAULT '';
ALTER TABLE shares ADD COLUMN attachments INTEGER NOT NULL DEFAULT 0;
CREATE TABLE share_attachments (
  share_id TEXT NOT NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  is_text INTEGER NOT NULL,
  body BLOB NOT NULL,
  PRIMARY KEY (share_id, name)
);
