CREATE TABLE shares (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  shared_by TEXT NOT NULL,
  source TEXT NOT NULL,
  parts INTEGER NOT NULL,
  chars INTEGER NOT NULL,
  redactions INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX shares_created ON shares (created_at);
CREATE INDEX shares_expires ON shares (expires_at);
CREATE TABLE share_parts (
  share_id TEXT NOT NULL,
  part INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (share_id, part)
);
