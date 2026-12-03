CREATE TABLE verification_runs (
  workspace_id TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  issue_url TEXT NOT NULL,
  execution_id TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('pass', 'fail')),
  finished_at TEXT NOT NULL,
  evidence_url TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, task_id, issue_url, execution_id)
);
CREATE INDEX verification_latest ON verification_runs (workspace_id, task_id, issue_url, finished_at DESC, execution_id DESC);
