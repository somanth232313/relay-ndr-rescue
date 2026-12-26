CREATE TABLE workspace (
  scope TEXT PRIMARY KEY,
  payload BLOB,
  due INTEGER,
  owner TEXT,
  until_ms INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX workspace_due ON workspace(due) WHERE due IS NOT NULL;
--> statement-breakpoint
CREATE TABLE route (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL
);
