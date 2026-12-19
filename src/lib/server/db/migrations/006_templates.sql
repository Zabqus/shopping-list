CREATE TABLE templates (
	id         INTEGER PRIMARY KEY AUTOINCREMENT,
	name       TEXT    NOT NULL UNIQUE COLLATE NOCASE,
	icon       TEXT,
	created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE template_items (
	id          INTEGER PRIMARY KEY AUTOINCREMENT,
	template_id INTEGER NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
	text        TEXT    NOT NULL,
	position    INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_template_items ON template_items (template_id, position, id);
