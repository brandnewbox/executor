-- The page shows the transcript as messages: each turn, and each tool call with its input and
-- output (redacted, cut). Shares made before this have no rows here; the page shows their parts.
CREATE TABLE share_messages (
  share_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  at TEXT NOT NULL,
  tool TEXT NOT NULL,
  input TEXT NOT NULL,
  output TEXT NOT NULL,
  is_error INTEGER NOT NULL,
  PRIMARY KEY (share_id, seq)
);
-- Where an attachment appears: after the message with this seq; -1 for after the last one.
ALTER TABLE share_attachments ADD COLUMN after_seq INTEGER NOT NULL DEFAULT -1;
