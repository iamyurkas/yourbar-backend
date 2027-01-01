CREATE TABLE IF NOT EXISTS community_ai_moderation (
  submission_id TEXT PRIMARY KEY NOT NULL REFERENCES community_submissions(id) ON DELETE CASCADE,
  recipe_checksum TEXT NOT NULL,
  policy TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  dry_run INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('processing','clear','flagged','incomplete','error')),
  attempt INTEGER NOT NULL,
  lease TEXT NOT NULL,
  results_json TEXT NOT NULL DEFAULT '[]',
  findings_json TEXT NOT NULL DEFAULT '{}',
  images_expected INTEGER NOT NULL,
  images_checked INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  retry_after TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_community_ai_status_updated
  ON community_ai_moderation(status, updated_at);
