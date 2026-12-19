import type { SQLInputValue } from 'node:sqlite';
import type {
	Category,
	DataExport,
	Item,
	ItemPatch,
	Member,
	Product,
	Purchase,
	PurchaseStat,
	SavedTemplate,
	ShoppingList,
	Suggestion
} from '#lib/types.js';
import { parseItem } from '#lib/parse.js';
import { normalizeMemberName } from '#lib/member.js';
import { guessCategoryName } from '../categories.js';
import { getDb } from './index.js';

type Row = Record<string, SQLInputValue>;

const toItem = (row: Row): Item => ({
	id: row.id as number,
	list_id: row.list_id as number,
	name: row.name as string,
	quantity: (row.quantity as number | null) ?? null,
	unit: (row.unit as string | null) ?? null,
	note: (row.note as string | null) ?? null,
	category_id: (row.category_id as number | null) ?? null,
	checked: Boolean(row.checked),
	checked_at: (row.checked_at as string | null) ?? null,
	added_by: (row.added_by as string | null) ?? null,
	checked_by: (row.checked_by as string | null) ?? null,
	position: row.position as number,
	created_at: row.created_at as string,
	updated_at: row.updated_at as string
});

const toPurchase = (row: Row): Purchase => ({
	id: row.id as number,
	list_id: (row.list_id as number | null) ?? null,
	name: row.name as string,
	quantity: (row.quantity as number | null) ?? null,
	unit: (row.unit as string | null) ?? null,
	category_id: (row.category_id as number | null) ?? null,
	purchased_at: row.purchased_at as string,
	purchased_by: (row.purchased_by as string | null) ?? null
});

/** Zapamiętuje imię domownika (do wyboru na innych urządzeniach). */
export function rememberMember(name: string | null): void {
	const n = normalizeMemberName(name);
	if (!n) return;
	getDb()
		.prepare(
			`INSERT INTO members (name) VALUES (?)
			 ON CONFLICT (name) DO UPDATE SET last_seen_at = datetime('now')`
		)
		.run(n);
}

export function getMembers(): Member[] {
	return getDb()
		.prepare('SELECT name, last_seen_at FROM members ORDER BY last_seen_at DESC, name COLLATE NOCASE')
		.all() as unknown as Member[];
}

/** Zapisuje zakupy dla odhaczonych produktów (wywołane przy czyszczeniu koszyka). */
function recordPurchases(items: Item[]): void {
	const stmt = getDb().prepare(
		`INSERT INTO purchases (list_id, name, quantity, unit, category_id, purchased_at, purchased_by)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`
	);
	for (const item of items) {
		if (!item.checked) continue;
		stmt.run(
			item.list_id,
			item.name,
			item.quantity,
			item.unit,
			item.category_id,
			item.checked_at ?? new Date().toISOString(),
			item.checked_by
		);
	}
}

/** Cofa ostatni zakup po „Cofnij” przywracającym odhaczone produkty. */
function undoPurchases(items: Item[]): void {
	const find = getDb().prepare(
		`SELECT id FROM purchases
		 WHERE list_id = ? AND name = ? COLLATE NOCASE
		 ORDER BY purchased_at DESC, id DESC LIMIT 1`
	);
	const del = getDb().prepare('DELETE FROM purchases WHERE id = ?');
	for (const item of items) {
		if (!item.checked) continue;
		const row = find.get(item.list_id, item.name) as { id: number } | undefined;
		if (row) del.run(row.id);
	}
}

function transaction<T>(fn: () => T): T {
	const db = getDb();
	db.exec('BEGIN');
	try {
		const result = fn();
		db.exec('COMMIT');
		return result;
	} catch (err) {
		db.exec('ROLLBACK');
		throw err;
	}
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('pl') + text.slice(1);

// ───────────────────────── Listy ─────────────────────────

export function getLists(): ShoppingList[] {
	return getDb()
		.prepare(
			`SELECT l.*, (SELECT COUNT(*) FROM items i WHERE i.list_id = l.id AND i.checked = 0) AS open_count
			 FROM lists l ORDER BY l.position, l.id`
		)
		.all() as unknown as ShoppingList[];
}

export function getList(id: number): ShoppingList | undefined {
	return getDb().prepare('SELECT * FROM lists WHERE id = ?').get(id) as unknown as ShoppingList | undefined;
}

export function createList(name: string, icon: string | null): ShoppingList {
	const db = getDb();
	const { next } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM lists').get() as { next: number };
	const { lastInsertRowid } = db
		.prepare('INSERT INTO lists (name, icon, position) VALUES (?, ?, ?)')
		.run(name, icon, next);
	return getList(Number(lastInsertRowid))!;
}

export function updateList(id: number, patch: { name?: string; icon?: string | null }): ShoppingList | undefined {
	const list = getList(id);
	if (!list) return undefined;
	getDb()
		.prepare('UPDATE lists SET name = ?, icon = ? WHERE id = ?')
		.run(patch.name ?? list.name, patch.icon !== undefined ? patch.icon : list.icon, id);
	return getList(id);
}

export function deleteList(id: number): boolean {
	return getDb().prepare('DELETE FROM lists WHERE id = ?').run(id).changes > 0;
}

export function countLists(): number {
	return (getDb().prepare('SELECT COUNT(*) AS n FROM lists').get() as { n: number }).n;
}

// ───────────────────────── Kategorie ─────────────────────────

export function getCategories(): Category[] {
	return getDb().prepare('SELECT * FROM categories ORDER BY position, id').all() as unknown as Category[];
}

/** Ustawia kolejność alejek wg podanej listy id (musi zawierać wszystkie kategorie). */
export function reorderCategories(ids: number[]): Category[] | null {
	const existing = getCategories();
	if (ids.length !== existing.length) return null;
	const known = new Set(existing.map((c) => c.id));
	if (ids.some((id) => !known.has(id)) || new Set(ids).size !== ids.length) return null;

	return transaction(() => {
		const stmt = getDb().prepare('UPDATE categories SET position = ? WHERE id = ?');
		ids.forEach((id, i) => stmt.run((i + 1) * 10, id));
		return getCategories();
	});
}

function categoryIdByName(name: string): number | null {
	const row = getDb().prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number } | undefined;
	return row?.id ?? null;
}

/** Kategoria dla produktu: najpierw wcześniejszy wybór użytkownika, potem słownik, na końcu „Inne”. */
export function resolveCategory(productName: string): number | null {
	const learned = getDb()
		.prepare('SELECT category_id FROM products WHERE name = ? AND category_id IS NOT NULL')
		.get(productName) as { category_id: number } | undefined;
	if (learned) return learned.category_id;

	const guessed = guessCategoryName(productName);
	return categoryIdByName(guessed ?? 'Inne');
}

// ───────────────────────── Produkty (historia) ─────────────────────────

function rememberProduct(name: string, categoryId: number | null): void {
	getDb()
		.prepare(
			`INSERT INTO products (name, category_id) VALUES (?, ?)
			 ON CONFLICT (name) DO UPDATE SET
				use_count    = use_count + 1,
				last_used_at = datetime('now'),
				category_id  = COALESCE(products.category_id, excluded.category_id)`
		)
		.run(name, categoryId);
}

function learnCategory(name: string, categoryId: number | null): void {
	getDb()
		.prepare(
			`INSERT INTO products (name, category_id, use_count) VALUES (?, ?, 0)
			 ON CONFLICT (name) DO UPDATE SET category_id = excluded.category_id`
		)
		.run(name, categoryId);
}

export function suggest(query: string, listId: number | null, limit = 8): Suggestion[] {
	const q = query.trim();
	if (!q) return [];
	const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);

	// Produkty już (nieodhaczone) na liście pomijamy — nie ma sensu ich podpowiadać.
	return getDb()
		.prepare(
			`SELECT p.name, p.category_id, p.use_count
			 FROM products p
			 WHERE (p.name LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')
			   AND NOT EXISTS (
				SELECT 1 FROM items i
				WHERE i.list_id = ? AND i.checked = 0 AND i.name = p.name COLLATE NOCASE
			   )
			 ORDER BY (p.name LIKE ? ESCAPE '\\') DESC, p.use_count DESC, p.last_used_at DESC
			 LIMIT ?`
		)
		.all(`${escaped}%`, `% ${escaped}%`, listId ?? -1, `${escaped}%`, limit) as unknown as Suggestion[];
}

/** Często kupowane — „Kup znowu”: bez produktów, które już są na liście (także odhaczone). */
export function frequentProducts(listId: number | null, limit = 12): Suggestion[] {
	return getDb()
		.prepare(
			`SELECT p.name, p.category_id, p.use_count
			 FROM products p
			 WHERE p.use_count > 0
			   AND NOT EXISTS (
				SELECT 1 FROM items i
				WHERE i.list_id = ? AND i.name = p.name COLLATE NOCASE
			   )
			 ORDER BY p.use_count DESC, p.last_used_at DESC
			 LIMIT ?`
		)
		.all(listId ?? -1, limit) as unknown as Suggestion[];
}

// ───────────────────────── Produkty na liście ─────────────────────────

export function getItems(listId: number): Item[] {
	return (
		getDb().prepare('SELECT * FROM items WHERE list_id = ? ORDER BY position, id').all(listId) as Row[]
	).map(toItem);
}

export function getItem(id: number): Item | undefined {
	const row = getDb().prepare('SELECT * FROM items WHERE id = ?').get(id) as Row | undefined;
	return row ? toItem(row) : undefined;
}

/**
 * Dodaje produkt z tekstu („2 mleko”). Jeśli taki produkt już jest na liście:
 * - odhaczony → wraca na listę z nową ilością,
 * - nieodhaczony → ilości się sumują (gdy jednostki pasują), bez duplikatu.
 */
export function addItemFromText(
	listId: number,
	text: string,
	who: string | null = null
): { item: Item; created: boolean } | null {
	const parsed = parseItem(text);
	const name = capitalize(parsed.name.trim());
	if (!name) return null;
	const member = normalizeMemberName(who);

	return transaction(() => {
		const db = getDb();
		const categoryId = resolveCategory(name);
		rememberProduct(name, categoryId);
		rememberMember(member);

		const existing = db
			.prepare('SELECT * FROM items WHERE list_id = ? AND name = ? COLLATE NOCASE ORDER BY checked LIMIT 1')
			.get(listId, name) as Row | undefined;

		if (existing) {
			const item = toItem(existing);
			let quantity = parsed.quantity;
			let unit = parsed.unit;
			if (!item.checked && parsed.quantity !== null && item.quantity !== null && item.unit === parsed.unit) {
				quantity = item.quantity + parsed.quantity;
			} else if (!item.checked && parsed.quantity === null) {
				quantity = item.quantity;
				unit = item.unit;
			}
			// Przywrócenie z koszyka = ktoś znowu dopisuje produkt na listę.
			const addedBy = item.checked && member ? member : item.added_by;
			db.prepare(
				`UPDATE items SET quantity = ?, unit = ?, checked = 0, checked_at = NULL, checked_by = NULL,
					added_by = ?, updated_at = datetime('now')
				 WHERE id = ?`
			).run(quantity, unit, addedBy, item.id);
			return { item: getItem(item.id)!, created: false };
		}

		const { next } = db
			.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM items WHERE list_id = ?')
			.get(listId) as { next: number };
		const { lastInsertRowid } = db
			.prepare(
				'INSERT INTO items (list_id, name, quantity, unit, category_id, position, added_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
			)
			.run(listId, name, parsed.quantity, parsed.unit, categoryId, next, member);
		return { item: getItem(Number(lastInsertRowid))!, created: true };
	});
}

export function updateItem(id: number, patch: ItemPatch, who: string | null = null): Item | undefined {
	const item = getItem(id);
	if (!item) return undefined;

	const member = normalizeMemberName(who);
	const next = { ...item, ...patch };
	if (patch.name !== undefined) next.name = capitalize(patch.name.trim()) || item.name;
	if (patch.checked !== undefined && patch.checked !== item.checked) {
		next.checked_at = patch.checked ? new Date().toISOString() : null;
		next.checked_by = patch.checked ? member : null;
	}

	return transaction(() => {
		rememberMember(member);
		getDb()
			.prepare(
				`UPDATE items SET name = ?, quantity = ?, unit = ?, note = ?, category_id = ?,
					checked = ?, checked_at = ?, checked_by = ?, updated_at = datetime('now')
				 WHERE id = ?`
			)
			.run(
				next.name,
				next.quantity,
				next.unit,
				next.note,
				next.category_id,
				next.checked ? 1 : 0,
				next.checked_at,
				next.checked_by,
				id
			);

		// Ręczna zmiana kategorii = nauka na przyszłość.
		if (patch.category_id !== undefined && patch.category_id !== item.category_id) {
			learnCategory(next.name, next.category_id);
		}
		return getItem(id);
	});
}

export function deleteItem(id: number): Item | undefined {
	const item = getItem(id);
	if (!item) return undefined;
	getDb().prepare('DELETE FROM items WHERE id = ?').run(id);
	return item;
}

/**
 * Ustawia kolejność produktów w jednej kategorii (tylko nieodhaczone).
 * `categoryId` = null oznacza „Bez kategorii” / nieznaną kategorię.
 * Zwraca null, gdy ids nie pokrywają dokładnie tej grupy.
 */
export function reorderItemsInCategory(
	listId: number,
	categoryId: number | null,
	ids: number[]
): Item[] | null {
	const open = getItems(listId).filter((i) => !i.checked);
	const knownCategories = new Set(getCategories().map((c) => c.id));
	const groupKey = (item: Item) =>
		item.category_id !== null && knownCategories.has(item.category_id) ? item.category_id : null;

	const inGroup = open
		.filter((i) => groupKey(i) === categoryId)
		.sort((a, b) => a.position - b.position || a.id - b.id);

	if (ids.length !== inGroup.length) return null;
	const expected = new Set(inGroup.map((i) => i.id));
	if (ids.some((id) => !expected.has(id)) || new Set(ids).size !== ids.length) return null;

	return transaction(() => {
		const positions = inGroup.map((i) => i.position).sort((a, b) => a - b);
		const stmt = getDb().prepare(
			`UPDATE items SET position = ?, updated_at = datetime('now') WHERE id = ? AND list_id = ?`
		);
		ids.forEach((id, i) => stmt.run(positions[i] ?? (i + 1) * 10, id, listId));
		return getItems(listId);
	});
}

export function clearChecked(listId: number): Item[] {
	return transaction(() => {
		const removed = (
			getDb().prepare('SELECT * FROM items WHERE list_id = ? AND checked = 1').all(listId) as Row[]
		).map(toItem);
		recordPurchases(removed);
		getDb().prepare('DELETE FROM items WHERE list_id = ? AND checked = 1').run(listId);
		return removed;
	});
}

/** Usuwa wszystkie produkty z listy (do kupienia i w koszyku). */
export function clearList(listId: number): Item[] {
	return transaction(() => {
		const removed = (
			getDb().prepare('SELECT * FROM items WHERE list_id = ?').all(listId) as Row[]
		).map(toItem);
		recordPurchases(removed);
		getDb().prepare('DELETE FROM items WHERE list_id = ?').run(listId);
		return removed;
	});
}

/** Przywraca usunięte produkty (przycisk „Cofnij”) — z tymi samymi id. */
export function restoreItems(listId: number, items: Item[]): Item[] {
	return transaction(() => {
		undoPurchases(items);
		const insert = getDb().prepare(
			`INSERT OR REPLACE INTO items
				(id, list_id, name, quantity, unit, note, category_id, checked, checked_at, added_by, checked_by,
				 position, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
		);
		for (const item of items) {
			insert.run(
				item.id,
				listId,
				item.name,
				item.quantity,
				item.unit,
				item.note,
				item.category_id,
				item.checked ? 1 : 0,
				item.checked_at,
				item.added_by ?? null,
				item.checked_by ?? null,
				item.position,
				item.created_at
			);
		}
		return items.map((item) => getItem(item.id)!).filter(Boolean);
	});
}

// ───────────────────────── Historia zakupów ─────────────────────────

export function getPurchases(limit = 80): Purchase[] {
	return (
		getDb()
			.prepare('SELECT * FROM purchases ORDER BY purchased_at DESC, id DESC LIMIT ?')
			.all(limit) as Row[]
	).map(toPurchase);
}

export function getPurchaseStats(limit = 30): PurchaseStat[] {
	const summaries = getDb()
		.prepare(
			`SELECT name, COUNT(*) AS buy_count, MAX(purchased_at) AS last_purchased_at
			 FROM purchases
			 GROUP BY name COLLATE NOCASE
			 ORDER BY buy_count DESC, last_purchased_at DESC
			 LIMIT ?`
		)
		.all(limit) as { name: string; buy_count: number; last_purchased_at: string }[];

	const datesStmt = getDb().prepare(
		`SELECT purchased_at FROM purchases
		 WHERE name = ? COLLATE NOCASE
		 ORDER BY purchased_at ASC`
	);

	return summaries.map((row) => {
		let avg_days: number | null = null;
		if (row.buy_count >= 2) {
			const dates = (datesStmt.all(row.name) as { purchased_at: string }[]).map((r) =>
				Date.parse(r.purchased_at.includes('T') ? r.purchased_at : r.purchased_at.replace(' ', 'T') + 'Z')
			);
			const gaps: number[] = [];
			for (let i = 1; i < dates.length; i++) {
				const a = dates[i - 1]!;
				const b = dates[i]!;
				if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
					gaps.push((b - a) / 86_400_000);
				}
			}
			if (gaps.length > 0) {
				avg_days = Math.round((gaps.reduce((s, n) => s + n, 0) / gaps.length) * 10) / 10;
			}
		}
		return {
			name: row.name,
			buy_count: row.buy_count,
			last_purchased_at: row.last_purchased_at,
			avg_days
		};
	});
}

// ───────────────────────── Własne szablony ─────────────────────────

function templateItems(templateId: number): string[] {
	return (
		getDb()
			.prepare('SELECT text FROM template_items WHERE template_id = ? ORDER BY position, id')
			.all(templateId) as { text: string }[]
	).map((row) => row.text);
}

function toTemplate(row: { id: number; name: string; icon: string | null; created_at: string }): SavedTemplate {
	return { ...row, items: templateItems(row.id) };
}

export function getTemplates(): SavedTemplate[] {
	return (
		getDb().prepare('SELECT id, name, icon, created_at FROM templates ORDER BY name COLLATE NOCASE').all() as {
			id: number;
			name: string;
			icon: string | null;
			created_at: string;
		}[]
	).map(toTemplate);
}

export function getTemplate(id: number): SavedTemplate | undefined {
	const row = getDb().prepare('SELECT id, name, icon, created_at FROM templates WHERE id = ?').get(id) as
		| { id: number; name: string; icon: string | null; created_at: string }
		| undefined;
	return row ? toTemplate(row) : undefined;
}

/** Zapisuje szablon. Ta sama nazwa nadpisuje poprzedni zestaw produktów. */
export function saveTemplate(name: string, icon: string | null, items: string[]): SavedTemplate {
	const cleaned = items.map((t) => t.trim()).filter(Boolean);
	if (cleaned.length === 0) throw new Error('Szablon musi zawierać przynajmniej jeden produkt');

	return transaction(() => {
		const db = getDb();
		const existing = db.prepare('SELECT id FROM templates WHERE name = ? COLLATE NOCASE').get(name) as
			| { id: number }
			| undefined;

		let id: number;
		if (existing) {
			id = existing.id;
			db.prepare('UPDATE templates SET name = ?, icon = ? WHERE id = ?').run(name, icon, id);
			db.prepare('DELETE FROM template_items WHERE template_id = ?').run(id);
		} else {
			const { lastInsertRowid } = db.prepare('INSERT INTO templates (name, icon) VALUES (?, ?)').run(name, icon);
			id = Number(lastInsertRowid);
		}

		const insert = db.prepare('INSERT INTO template_items (template_id, text, position) VALUES (?, ?, ?)');
		cleaned.forEach((text, i) => insert.run(id, text.slice(0, 200), i));
		return getTemplate(id)!;
	});
}

export function deleteTemplate(id: number): boolean {
	return getDb().prepare('DELETE FROM templates WHERE id = ?').run(id).changes > 0;
}

// ───────────────────────── Eksport / import ─────────────────────────

export function exportAll(): DataExport {
	const db = getDb();
	const lists = db.prepare('SELECT * FROM lists ORDER BY position, id').all() as unknown as ShoppingList[];
	const categories = getCategories();
	const items = (db.prepare('SELECT * FROM items ORDER BY list_id, position, id').all() as Row[]).map(toItem);
	const products = db
		.prepare('SELECT name, category_id, use_count, last_used_at FROM products ORDER BY name COLLATE NOCASE')
		.all() as unknown as Product[];
	const purchases = (db.prepare('SELECT * FROM purchases ORDER BY purchased_at, id').all() as Row[]).map(
		toPurchase
	);
	const members = getMembers();
	const templates = getTemplates();

	return {
		version: 1,
		exported_at: new Date().toISOString(),
		lists,
		categories,
		items,
		products,
		purchases,
		members,
		templates
	};
}

function asArray(value: unknown, field: string): unknown[] {
	if (!Array.isArray(value)) throw new Error(`Pole „${field}” musi być tablicą`);
	return value;
}

function asObject(value: unknown, field: string): Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error(`Pole „${field}” musi być obiektem`);
	}
	return value as Record<string, unknown>;
}

function optNumber(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Oczekiwano liczby lub null');
	return value;
}

function optInt(value: unknown): number | null {
	const n = optNumber(value);
	if (n === null) return null;
	if (!Number.isInteger(n)) throw new Error('Oczekiwano liczby całkowitej lub null');
	return n;
}

function reqInt(value: unknown, field: string): number {
	const n = optInt(value);
	if (n === null) throw new Error(`Pole „${field}” jest wymagane`);
	return n;
}

function reqText(value: unknown, field: string): string {
	if (typeof value !== 'string' || !value.trim()) throw new Error(`Pole „${field}” jest wymagane`);
	return value.trim();
}

function optText(value: unknown): string | null {
	if (value === null || value === undefined || value === '') return null;
	if (typeof value !== 'string') throw new Error('Oczekiwano tekstu lub null');
	return value;
}

/**
 * Zastępuje wszystkie dane użytkownika zawartością eksportu (w transakcji).
 * Nie rusza schema_migrations.
 */
export function importAll(raw: unknown): { lists: number; items: number; purchases: number } {
	const data = asObject(raw, 'root');
	if (data.version !== 1) throw new Error('Nieobsługiwana wersja eksportu (oczekiwano 1)');

	const lists = asArray(data.lists, 'lists').map((row, i) => {
		const o = asObject(row, `lists[${i}]`);
		return {
			id: reqInt(o.id, 'id'),
			name: reqText(o.name, 'name').slice(0, 60),
			icon: optText(o.icon)?.slice(0, 16) ?? null,
			position: reqInt(o.position, 'position'),
			created_at: optText(o.created_at) ?? new Date().toISOString()
		};
	});
	const categories = asArray(data.categories, 'categories').map((row, i) => {
		const o = asObject(row, `categories[${i}]`);
		return {
			id: reqInt(o.id, 'id'),
			name: reqText(o.name, 'name').slice(0, 60),
			icon: optText(o.icon)?.slice(0, 16) ?? null,
			position: reqInt(o.position, 'position')
		};
	});
	const items = asArray(data.items, 'items').map((row, i) => {
		const o = asObject(row, `items[${i}]`);
		return {
			id: reqInt(o.id, 'id'),
			list_id: reqInt(o.list_id, 'list_id'),
			name: reqText(o.name, 'name').slice(0, 200),
			quantity: optNumber(o.quantity),
			unit: optText(o.unit)?.slice(0, 20) ?? null,
			note: optText(o.note)?.slice(0, 500) ?? null,
			category_id: optInt(o.category_id),
			checked: Boolean(o.checked),
			checked_at: optText(o.checked_at),
			added_by: normalizeMemberName(o.added_by),
			checked_by: normalizeMemberName(o.checked_by),
			position: reqInt(o.position, 'position'),
			created_at: optText(o.created_at) ?? new Date().toISOString(),
			updated_at: optText(o.updated_at) ?? new Date().toISOString()
		};
	});
	const products = asArray(data.products, 'products').map((row, i) => {
		const o = asObject(row, `products[${i}]`);
		return {
			name: reqText(o.name, 'name').slice(0, 200),
			category_id: optInt(o.category_id),
			use_count: Math.max(0, reqInt(o.use_count ?? 0, 'use_count')),
			last_used_at: optText(o.last_used_at) ?? new Date().toISOString()
		};
	});
	const purchases = asArray(data.purchases ?? [], 'purchases').map((row, i) => {
		const o = asObject(row, `purchases[${i}]`);
		return {
			id: optInt(o.id),
			list_id: optInt(o.list_id),
			name: reqText(o.name, 'name').slice(0, 200),
			quantity: optNumber(o.quantity),
			unit: optText(o.unit)?.slice(0, 20) ?? null,
			category_id: optInt(o.category_id),
			purchased_at: reqText(o.purchased_at, 'purchased_at'),
			purchased_by: normalizeMemberName(o.purchased_by)
		};
	});
	const members = asArray(data.members ?? [], 'members').flatMap((row, i) => {
		const o = asObject(row, `members[${i}]`);
		const name = normalizeMemberName(o.name);
		if (!name) return [];
		return [{ name, last_seen_at: optText(o.last_seen_at) ?? new Date().toISOString() }];
	});
	const templates = asArray(data.templates ?? [], 'templates').map((row, i) => {
		const o = asObject(row, `templates[${i}]`);
		const items = asArray(o.items, `templates[${i}].items`).map((text, j) => {
			if (typeof text !== 'string' || !text.trim()) {
				throw new Error(`Pole „templates[${i}].items[${j}]” musi być tekstem`);
			}
			return text.trim().slice(0, 200);
		});
		return {
			id: optInt(o.id),
			name: reqText(o.name, 'name').slice(0, 60),
			icon: optText(o.icon)?.slice(0, 16) ?? null,
			created_at: optText(o.created_at) ?? new Date().toISOString(),
			items
		};
	});

	if (lists.length === 0) throw new Error('Eksport musi zawierać przynajmniej jedną listę');
	if (categories.length === 0) throw new Error('Eksport musi zawierać kategorie');

	// foreign_keys nie da się przełączać w środku transakcji — wyłączamy przed BEGIN.
	const db = getDb();
	db.exec('PRAGMA foreign_keys = OFF');
	db.exec('BEGIN');
	try {
		db.exec('DELETE FROM purchases');
		db.exec('DELETE FROM items');
		db.exec('DELETE FROM products');
		db.exec('DELETE FROM lists');
		db.exec('DELETE FROM categories');
		db.exec('DELETE FROM members');
		db.exec('DELETE FROM template_items');
		db.exec('DELETE FROM templates');

		const insCat = db.prepare('INSERT INTO categories (id, name, icon, position) VALUES (?, ?, ?, ?)');
		for (const c of categories) insCat.run(c.id, c.name, c.icon, c.position);

		const insList = db.prepare(
			'INSERT INTO lists (id, name, icon, position, created_at) VALUES (?, ?, ?, ?, ?)'
		);
		for (const l of lists) insList.run(l.id, l.name, l.icon, l.position, l.created_at);

		const insProd = db.prepare(
			'INSERT INTO products (name, category_id, use_count, last_used_at) VALUES (?, ?, ?, ?)'
		);
		for (const p of products) insProd.run(p.name, p.category_id, p.use_count, p.last_used_at);

		const insItem = db.prepare(
			`INSERT INTO items
				(id, list_id, name, quantity, unit, note, category_id, checked, checked_at, added_by, checked_by,
				 position, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		);
		for (const item of items) {
			insItem.run(
				item.id,
				item.list_id,
				item.name,
				item.quantity,
				item.unit,
				item.note,
				item.category_id,
				item.checked ? 1 : 0,
				item.checked_at,
				item.added_by,
				item.checked_by,
				item.position,
				item.created_at,
				item.updated_at
			);
		}

		const insPurchase = db.prepare(
			`INSERT INTO purchases (id, list_id, name, quantity, unit, category_id, purchased_at, purchased_by)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
		);
		for (const p of purchases) {
			insPurchase.run(
				p.id,
				p.list_id,
				p.name,
				p.quantity,
				p.unit,
				p.category_id,
				p.purchased_at,
				p.purchased_by
			);
		}

		const insMember = db.prepare('INSERT INTO members (name, last_seen_at) VALUES (?, ?)');
		const seen = new Set<string>();
		const addMember = (name: string | null, last: string) => {
			if (!name) return;
			const key = name.toLocaleLowerCase('pl');
			if (seen.has(key)) return;
			seen.add(key);
			insMember.run(name, last);
		};
		for (const m of members) addMember(m.name, m.last_seen_at);
		for (const item of items) {
			addMember(item.added_by, item.updated_at);
			addMember(item.checked_by, item.checked_at ?? item.updated_at);
		}
		for (const p of purchases) addMember(p.purchased_by, p.purchased_at);

		const insTpl = db.prepare('INSERT INTO templates (id, name, icon, created_at) VALUES (?, ?, ?, ?)');
		const insTplAuto = db.prepare('INSERT INTO templates (name, icon, created_at) VALUES (?, ?, ?)');
		const insTplItem = db.prepare(
			'INSERT INTO template_items (template_id, text, position) VALUES (?, ?, ?)'
		);
		for (const t of templates) {
			if (t.items.length === 0) continue;
			const id = t.id ?? Number(insTplAuto.run(t.name, t.icon, t.created_at).lastInsertRowid);
			if (t.id) insTpl.run(t.id, t.name, t.icon, t.created_at);
			t.items.forEach((text, i) => insTplItem.run(id, text, i));
		}

		// Przywróć sekwencje AUTOINCREMENT po ręcznym wstawianiu id.
		for (const table of ['lists', 'categories', 'items', 'purchases', 'templates', 'template_items'] as const) {
			const max = (db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`).get() as { m: number })
				.m;
			db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table);
			if (max > 0) {
				db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(table, max);
			}
		}

		db.exec('COMMIT');
		return { lists: lists.length, items: items.length, purchases: purchases.length };
	} catch (err) {
		db.exec('ROLLBACK');
		throw err;
	} finally {
		db.exec('PRAGMA foreign_keys = ON');
	}
}
