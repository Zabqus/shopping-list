ALTER TABLE items ADD COLUMN added_by TEXT;
ALTER TABLE items ADD COLUMN checked_by TEXT;

CREATE TABLE members (
	name         TEXT PRIMARY KEY COLLATE NOCASE,
	last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE purchases ADD COLUMN purchased_by TEXT;
