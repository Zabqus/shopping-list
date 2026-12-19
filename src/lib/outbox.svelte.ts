import { api, ApiError } from '#lib/api.js';
import { member } from '#lib/member.svelte.js';
import { parseItem } from '#lib/parse.js';
import type { Item, ItemPatch } from '#lib/types.js';

/**
 * Kolejka zmian offline w IndexedDB.
 * Po powrocie sieci wysyła się FIFO; UI nakłada oczekujące operacje na dane z serwera.
 */

export type OutboxOp =
	| { id: number; type: 'update'; itemId: number; checked: boolean; enqueuedAt: number }
	| { id: number; type: 'delete'; itemId: number; enqueuedAt: number }
	| { id: number; type: 'add'; listId: number; text: string; tempId: number; enqueuedAt: number }
	| { id: number; type: 'patch'; itemId: number; patch: ItemPatch; enqueuedAt: number };

const DB_NAME = 'zakupy-offline';
const STORE = 'outbox';
const DB_VERSION = 1;

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('pl') + text.slice(1);

/** Reaktywny stan kolejki — `pending` do wskaźnika w UI. */
export const outbox = $state({
	ready: false,
	syncing: false,
	pending: 0,
	ops: [] as OutboxOp[]
});

let dbPromise: Promise<IDBDatabase> | null = null;
let flushPromise: Promise<void> | null = null;
let initPromise: Promise<void> | null = null;
let nextId = 1;
let nextTempId = -1;

function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(STORE)) {
				db.createObjectStore(STORE, { keyPath: 'id' });
			}
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error ?? new Error('IndexedDB niedostępne'));
	});
	return dbPromise;
}

function idbAll(db: IDBDatabase): Promise<OutboxOp[]> {
	return new Promise((resolve, reject) => {
		const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
		req.onsuccess = () => resolve(req.result as OutboxOp[]);
		req.onerror = () => reject(req.error);
	});
}

function idbPut(db: IDBDatabase, op: OutboxOp): Promise<void> {
	return new Promise((resolve, reject) => {
		const req = db.transaction(STORE, 'readwrite').objectStore(STORE).put(op);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
}

function idbDelete(db: IDBDatabase, id: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const req = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
}

function setOps(ops: OutboxOp[]) {
	ops.sort((a, b) => a.id - b.id);
	outbox.ops = ops;
	outbox.pending = ops.length;
	nextId = ops.reduce((max, op) => Math.max(max, op.id), 0) + 1;
	const temps = ops.filter((op): op is Extract<OutboxOp, { type: 'add' }> => op.type === 'add');
	nextTempId = temps.reduce((min, op) => Math.min(min, op.tempId), 0) - 1;
}

export function allocTempId(): number {
	return nextTempId--;
}

/** Czy błąd to brak sieci (albo serwer nieosiągalny). */
export function isNetworkError(err: unknown): boolean {
	return err instanceof ApiError && err.message === 'Brak połączenia z serwerem';
}

function sameName(a: string, b: string) {
	return a.localeCompare(b, 'pl', { sensitivity: 'base' }) === 0;
}

function mergeAdd(
	items: Item[],
	listId: number,
	text: string,
	tempId: number
): { items: Item[]; itemId: number } {
	const parsed = parseItem(text);
	const name = capitalize(parsed.name.trim());
	if (!name) return { items, itemId: tempId };

	const existing = items.find((i) => i.list_id === listId && sameName(i.name, name));
	const now = new Date().toISOString();

	if (existing) {
		let quantity = parsed.quantity;
		let unit = parsed.unit;
		if (!existing.checked && parsed.quantity !== null && existing.quantity !== null && existing.unit === parsed.unit) {
			quantity = existing.quantity + parsed.quantity;
		} else if (!existing.checked && parsed.quantity === null) {
			quantity = existing.quantity;
			unit = existing.unit;
		}
		return {
			itemId: existing.id,
			items: items.map((i) =>
				i.id === existing.id
					? {
							...i,
							quantity,
							unit,
							checked: false,
							checked_at: null,
							checked_by: null,
							added_by: existing.checked && member.name ? member.name : i.added_by,
							updated_at: now
						}
					: i
			)
		};
	}

	const position = items.reduce((max, i) => Math.max(max, i.position), 0) + 1;
	const created: Item = {
		id: tempId,
		list_id: listId,
		name,
		quantity: parsed.quantity,
		unit: parsed.unit,
		note: null,
		category_id: null,
		checked: false,
		checked_at: null,
		added_by: member.name,
		checked_by: null,
		position,
		created_at: now,
		updated_at: now
	};
	return { items: [...items, created], itemId: tempId };
}

function applyPatch(item: Item, patch: ItemPatch): Item {
	const next = { ...item, ...patch, updated_at: new Date().toISOString() };
	if (patch.name !== undefined) next.name = capitalize(patch.name.trim()) || item.name;
	if (patch.checked !== undefined && patch.checked !== item.checked) {
		next.checked_at = patch.checked ? new Date().toISOString() : null;
		next.checked_by = patch.checked ? member.name : null;
	}
	return next;
}

/** Lokalny podgląd dodania — ten sam merge co przy nakładaniu kolejki. */
export function previewAdd(items: Item[], listId: number, text: string, tempId: number): Item[] {
	return mergeAdd(items, listId, text, tempId).items;
}

/** Nałóż oczekujące zmiany na listę z serwera (bez mutacji wejścia). */
export function applyOutbox(items: Item[], listId?: number): Item[] {
	let result = items;
	const idMap = new Map<number, number>();

	const resolve = (id: number) => idMap.get(id) ?? id;

	for (const op of outbox.ops) {
		if (op.type === 'add') {
			if (listId !== undefined && op.listId !== listId) continue;
			const merged = mergeAdd(result, op.listId, op.text, op.tempId);
			result = merged.items;
			if (merged.itemId !== op.tempId) idMap.set(op.tempId, merged.itemId);
			continue;
		}

		if (op.type === 'delete') {
			const id = resolve(op.itemId);
			result = result.filter((i) => i.id !== id);
			continue;
		}

		if (op.type === 'update') {
			const id = resolve(op.itemId);
			result = result.map((i) =>
				i.id === id
					? {
							...i,
							checked: op.checked,
							checked_at: op.checked ? (i.checked_at ?? new Date().toISOString()) : null,
							checked_by: op.checked ? (member.name ?? i.checked_by) : null
						}
					: i
			);
			continue;
		}

		const id = resolve(op.itemId);
		result = result.map((i) => (i.id === id ? applyPatch(i, op.patch) : i));
	}
	return result;
}

function itemIdOf(op: OutboxOp): number | null {
	if (op.type === 'add') return op.tempId;
	if (op.type === 'update' || op.type === 'delete' || op.type === 'patch') return op.itemId;
	return null;
}

/**
 * Zwieź operacje:
 * - kolejny update/patch scala się z poprzednim dla tego samego produktu,
 * - delete kasuje wcześniejsze update/patch/delete,
 * - delete produktu dodanego offline (ujemne id) po prostu zdejmuje tamtejsze ops.
 */
function coalesce(ops: OutboxOp[], incoming: OutboxOp): OutboxOp[] {
	if (incoming.type === 'add') return [...ops, incoming];

	const target = itemIdOf(incoming);
	if (target === null) return [...ops, incoming];

	if (incoming.type === 'delete') {
		const without = ops.filter((o) => itemIdOf(o) !== target);
		const hadLocalAdd = ops.some((o) => o.type === 'add' && o.tempId === target);
		return hadLocalAdd ? without : [...without, incoming];
	}

	if (ops.some((o) => o.type === 'delete' && o.itemId === target)) return ops;

	if (incoming.type === 'update') {
		const without = ops.filter((o) => !(o.type === 'update' && o.itemId === target));
		return [...without, incoming];
	}

	const prevPatch = ops.find((o): o is Extract<OutboxOp, { type: 'patch' }> => o.type === 'patch' && o.itemId === target);
	const without = ops.filter((o) => !(o.type === 'patch' && o.itemId === target));
	return [...without, { ...incoming, patch: { ...prevPatch?.patch, ...incoming.patch } }];
}

export async function initOutbox() {
	if (outbox.ready) return;
	if (initPromise) return initPromise;

	initPromise = (async () => {
		if (typeof indexedDB === 'undefined') {
			outbox.ready = true;
			return;
		}
		try {
			const db = await openDb();
			setOps(await idbAll(db));
		} catch {
			setOps([]);
		}
		outbox.ready = true;
	})();

	return initPromise;
}

async function ensureReady() {
	if (!outbox.ready) await initOutbox();
}

async function persist(ops: OutboxOp[], removedIds: number[] = []) {
	setOps(ops);
	try {
		const db = await openDb();
		for (const id of removedIds) await idbDelete(db, id);
		for (const op of ops) await idbPut(db, op);
	} catch {
		// Pamięć i tak trzyma kolejkę do końca sesji.
	}
}

async function enqueue(op: OutboxOp) {
	await ensureReady();
	const prev = outbox.ops;
	const next = coalesce(prev, op);
	const removed = prev.filter((o) => !next.some((n) => n.id === o.id)).map((o) => o.id);
	await persist(next, removed);
}

export async function enqueueUpdate(itemId: number, checked: boolean) {
	await enqueue({ id: nextId++, type: 'update', itemId, checked, enqueuedAt: Date.now() });
}

export async function enqueueDelete(itemId: number) {
	await enqueue({ id: nextId++, type: 'delete', itemId, enqueuedAt: Date.now() });
}

export async function enqueueAdd(listId: number, text: string, tempId: number) {
	await enqueue({ id: nextId++, type: 'add', listId, text, tempId, enqueuedAt: Date.now() });
}

export async function enqueuePatch(itemId: number, patch: ItemPatch) {
	await enqueue({ id: nextId++, type: 'patch', itemId, patch, enqueuedAt: Date.now() });
}

/** Cofa jeszcze niewysłane usunięcie (przycisk „Cofnij” w toaście). */
export async function cancelDelete(itemId: number) {
	await ensureReady();
	const prev = outbox.ops;
	const doomed = prev.filter((o) => o.type === 'delete' && o.itemId === itemId);
	if (doomed.length === 0) return false;
	const next = prev.filter((o) => !(o.type === 'delete' && o.itemId === itemId));
	await persist(next, doomed.map((o) => o.id));
	return true;
}

/** Zdejmuje lokalne operacje produktu dodanego offline (usuniecie przed synchronizacją). */
export async function dropLocalItem(itemId: number) {
	await ensureReady();
	const prev = outbox.ops;
	const doomed = prev.filter((o) => itemIdOf(o) === itemId);
	if (doomed.length === 0) return;
	await persist(
		prev.filter((o) => itemIdOf(o) !== itemId),
		doomed.map((o) => o.id)
	);
}

async function dropOp(op: OutboxOp) {
	await persist(
		outbox.ops.filter((o) => o.id !== op.id),
		[op.id]
	);
}

async function remapTempId(tempId: number, realId: number) {
	if (tempId === realId) return;
	const next = outbox.ops.map((op) => {
		if ((op.type === 'update' || op.type === 'delete' || op.type === 'patch') && op.itemId === tempId) {
			return { ...op, itemId: realId };
		}
		return op;
	});
	await persist(next);
}

function isGone(err: unknown): boolean {
	return err instanceof ApiError && err.status === 404;
}

/**
 * Wyślij kolejkę po kolei. Bezpieczne przy równoległych wywołaniach (jedna pętla naraz).
 */
export function flushOutbox(handlers?: {
	onSynced?: (item: Item) => void;
	onAdded?: (tempId: number, item: Item) => void;
	onDeleted?: (itemId: number) => void;
}) {
	if (flushPromise) return flushPromise;

	flushPromise = (async () => {
		if (!outbox.ops.length) return;
		outbox.syncing = true;
		try {
			while (outbox.ops.length > 0) {
				const op = outbox.ops[0]!;
				try {
					if (op.type === 'add') {
						const item = await api.addItem(op.listId, op.text);
						await remapTempId(op.tempId, item.id);
						handlers?.onAdded?.(op.tempId, item);
					} else if (op.type === 'update') {
						const item = await api.updateItem(op.itemId, { checked: op.checked });
						handlers?.onSynced?.(item);
					} else if (op.type === 'patch') {
						const item = await api.updateItem(op.itemId, op.patch);
						handlers?.onSynced?.(item);
					} else {
						await api.deleteItem(op.itemId);
						handlers?.onDeleted?.(op.itemId);
					}
					await dropOp(op);
				} catch (err) {
					if (isNetworkError(err)) break;
					if (isGone(err)) {
						await dropOp(op);
						continue;
					}
					break;
				}
			}
		} finally {
			outbox.syncing = false;
			flushPromise = null;
		}
	})();

	return flushPromise;
}

/** Nasłuch online / widoczność — wywołaj raz z onMount. Zwraca cleanup. */
export function listenOutboxFlush(flush: () => void) {
	const onOnline = () => flush();
	window.addEventListener('online', onOnline);
	return () => window.removeEventListener('online', onOnline);
}
