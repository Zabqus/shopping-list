CREATE TABLE purchases (
	id            INTEGER PRIMARY KEY AUTOINCREMENT,
	list_id       INTEGER REFERENCES lists (id) ON DELETE SET NULL,
	name          TEXT    NOT NULL,
	quantity      REAL,
	unit          TEXT,
	category_id   INTEGER REFERENCES categories (id) ON DELETE SET NULL,
	purchased_at  TEXT    NOT NULL
);

CREATE INDEX idx_purchases_name_time ON purchases (name COLLATE NOCASE, purchased_at DESC);
CREATE INDEX idx_purchases_time ON purchases (purchased_at DESC);
