ALTER TABLE change_log RENAME TO change_log_v15;
DROP INDEX change_log_recent;
DROP INDEX change_log_entity;

CREATE TABLE change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL DEFAULT 'me',
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  entity TEXT NOT NULL CHECK (entity IN ('project', 'milestone', 'task')),
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  session TEXT,
  actor_kind TEXT
);

INSERT INTO change_log SELECT * FROM change_log_v15 WHERE entity <> 'setting';
UPDATE sqlite_sequence
  SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'change_log_v15'), 0))
  WHERE name = 'change_log';
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'change_log', seq FROM sqlite_sequence WHERE name = 'change_log_v15'
  AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'change_log');
DROP TABLE change_log_v15;
CREATE INDEX change_log_recent ON change_log (workspace_id, at DESC);
CREATE INDEX change_log_entity ON change_log (workspace_id, entity, entity_id, id);
