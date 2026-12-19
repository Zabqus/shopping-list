export interface ShoppingList {
	id: number;
	name: string;
	icon: string | null;
	position: number;
	created_at: string;
	/** Liczba nieodhaczonych produktów (tylko w GET /api/lists i w danych strony). */
	open_count?: number;
}

export interface Category {
	id: number;
	name: string;
	icon: string | null;
	position: number;
}

export interface Item {
	id: number;
	list_id: number;
	name: string;
	quantity: number | null;
	unit: string | null;
	note: string | null;
	category_id: number | null;
	checked: boolean;
	checked_at: string | null;
	/** Imię osoby, która dodała produkt (null = nie wybrano / stare dane). */
	added_by: string | null;
	/** Imię osoby, która odhaczyła produkt. */
	checked_by: string | null;
	position: number;
	created_at: string;
	updated_at: string;
}

export interface Product {
	name: string;
	category_id: number | null;
	use_count: number;
	last_used_at: string;
}

export interface ParsedItem {
	name: string;
	quantity: number | null;
	unit: string | null;
}

/** Pola, które można zmienić przez PATCH /api/items/:id */
export interface ItemPatch {
	name?: string;
	quantity?: number | null;
	unit?: string | null;
	note?: string | null;
	category_id?: number | null;
	checked?: boolean;
}

/** Podpowiedź z historii zakupów (GET /api/suggest) */
export interface Suggestion {
	name: string;
	category_id: number | null;
	use_count: number;
}

/** Wpis w historii zakupów (po „Wyczyść” koszyka). */
export interface Purchase {
	id: number;
	list_id: number | null;
	name: string;
	quantity: number | null;
	unit: string | null;
	category_id: number | null;
	purchased_at: string;
	/** Imię osoby, która odhaczyła produkt przed wyczyszczeniem koszyka. */
	purchased_by: string | null;
}

/** Domownik znany serwerowi (do wyboru imienia na urządzeniu). */
export interface Member {
	name: string;
	last_seen_at: string;
}

/** Własny szablon zapisany z bieżącej listy. */
export interface SavedTemplate {
	id: number;
	name: string;
	icon: string | null;
	created_at: string;
	/** Wpisy w formacie pola dodawania, np. „2 l mleko”. */
	items: string[];
}

/** Statystyka częstotliwości zakupów jednego produktu. */
export interface PurchaseStat {
	name: string;
	buy_count: number;
	last_purchased_at: string;
	/** Średni odstęp między zakupami w dniach; null gdy mniej niż 2 zakupy. */
	avg_days: number | null;
}

/** Pełny zrzut danych do eksportu / importu JSON. */
export interface DataExport {
	version: 1;
	exported_at: string;
	lists: ShoppingList[];
	categories: Category[];
	items: Item[];
	products: Product[];
	purchases: Purchase[];
	members?: Member[];
	templates?: SavedTemplate[];
}

/**
 * Zdarzenie live sync. `source` to identyfikator klienta, który wywołał zmianę
 * (nagłówek X-Client-Id) — klient ignoruje własne zdarzenia.
 */
export type ChangeEvent = (
	| { type: 'list'; action: 'created' | 'updated' | 'deleted'; listId: number }
	| { type: 'item'; action: 'created' | 'updated' | 'deleted'; listId: number; itemId: number }
	| { type: 'items-cleared'; listId: number }
	| { type: 'items-restored'; listId: number }
	| { type: 'items-reordered'; listId: number }
	| { type: 'categories'; action: 'reordered' }
	| { type: 'templates' }
) & { source?: string };
