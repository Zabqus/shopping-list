import type {
	Category,
	DataExport,
	Item,
	ItemPatch,
	Purchase,
	PurchaseStat,
	ShoppingList,
	Suggestion,
	Member,
	SavedTemplate
} from '#lib/types.js';
import { member } from '#lib/member.svelte.js';

/**
 * Id tej karty przeglądarki — wysyłany w X-Client-Id, wraca w zdarzeniach SSE,
 * dzięki czemu klient pomija własne zmiany (już widoczne lokalnie).
 * crypto.randomUUID wymaga HTTPS, a w sieci lokalnej bywa zwykły HTTP — stąd fallback.
 */
export const CLIENT_ID =
	typeof crypto !== 'undefined' && 'randomUUID' in crypto
		? crypto.randomUUID()
		: Math.random().toString(36).slice(2) + Date.now().toString(36);

export class ApiError extends Error {
	status: number | null;
	constructor(message: string, status: number | null = null) {
		super(message);
		this.status = status;
	}
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
	let response: Response;
	try {
		response = await fetch(url, {
			method,
			headers: {
				'x-client-id': CLIENT_ID,
				// Zawsze JSON — także dla DELETE i POST bez treści. SvelteKit blokuje (403) żądania
				// bez Content-Type, gdy Origin nie zgadza się z ORIGIN serwera (np. za nginx).
				// JSON jest bezpieczny: obca strona nie wyśle go bez zgody CORS.
				'content-type': 'application/json',
				accept: 'application/json',
				...(member.name ? { 'x-member-name': encodeURIComponent(member.name) } : {})
			},
			body: body !== undefined ? JSON.stringify(body) : undefined
		});
	} catch {
		throw new ApiError('Brak połączenia z serwerem');
	}

	if (!response.ok) {
		const data = await response.json().catch(() => null);
		throw new ApiError(data?.message ?? `Błąd serwera (${response.status})`, response.status);
	}
	return response.status === 204 ? (undefined as T) : response.json();
}

export const api = {
	createList: (name: string, icon: string | null) => request<ShoppingList>('POST', '/api/lists', { name, icon }),
	updateList: (id: number, patch: { name?: string; icon?: string | null }) =>
		request<ShoppingList>('PATCH', `/api/lists/${id}`, patch),
	deleteList: (id: number) => request<void>('DELETE', `/api/lists/${id}`),

	getItems: (listId: number) => request<Item[]>('GET', `/api/lists/${listId}/items`),
	addItem: (listId: number, text: string) => request<Item>('POST', `/api/lists/${listId}/items`, { text }),
	updateItem: (id: number, patch: ItemPatch) => request<Item>('PATCH', `/api/items/${id}`, patch),
	deleteItem: (id: number) => request<Item>('DELETE', `/api/items/${id}`),
	clearChecked: (listId: number) => request<Item[]>('POST', `/api/lists/${listId}/clear-checked`),
	clearList: (listId: number) => request<Item[]>('POST', `/api/lists/${listId}/clear`),
	restoreItems: (listId: number, items: Item[]) =>
		request<Item[]>('POST', `/api/lists/${listId}/restore`, { items }),

	suggest: (q: string, listId: number, signal?: AbortSignal) =>
		fetch(`/api/suggest?q=${encodeURIComponent(q)}&list=${listId}`, { signal }).then(
			(r) => (r.ok ? (r.json() as Promise<Suggestion[]>) : [])
		),

	/** Często kupowane produkty (pole puste) — GET /api/suggest?list=… */
	frequent: (listId: number, signal?: AbortSignal) =>
		fetch(`/api/suggest?list=${listId}`, { signal }).then(
			(r) => (r.ok ? (r.json() as Promise<Suggestion[]>) : [])
		),

	reorderCategories: (ids: number[]) => request<Category[]>('PUT', '/api/categories', { ids }),

	/** Kolejność produktów w kategorii: categoryId = null → „Bez kategorii”. */
	reorderItems: (listId: number, categoryId: number | null, ids: number[]) =>
		request<Item[]>('PUT', `/api/lists/${listId}/items`, { category_id: categoryId, ids }),

	exportData: () => request<DataExport>('GET', '/api/export'),
	importData: (data: DataExport) =>
		request<{ lists: number; items: number; purchases: number }>('POST', '/api/import', data),
	history: () => request<{ purchases: Purchase[]; stats: PurchaseStat[] }>('GET', '/api/history'),

	members: () => request<Member[]>('GET', '/api/members'),
	rememberMember: (name: string) => request<Member[]>('POST', '/api/members', { name }),

	templates: () => request<SavedTemplate[]>('GET', '/api/templates'),
	saveTemplate: (name: string, items: string[], icon: string | null = '📝') =>
		request<SavedTemplate>('POST', '/api/templates', { name, items, icon }),
	deleteTemplate: (id: number) => request<void>('DELETE', `/api/templates/${id}`)
};
