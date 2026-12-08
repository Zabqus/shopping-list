import { formatQuantity } from '#lib/format.js';
import type { Category, Item, ShoppingList } from '#lib/types.js';

/** Lista jako zwykły tekst — do WhatsAppa, SMS-a, Notatek. */
export function formatListText(list: ShoppingList, items: Item[], categories: Category[]): string {
	const open = items.filter((i) => !i.checked);
	const lines: string[] = [`${list.icon ?? '🛒'} ${list.name}`, ''];

	if (open.length === 0) {
		lines.push('(pusta lista)');
		return lines.join('\n');
	}

	const byCategory = new Map<number | null, Item[]>();
	for (const item of open) {
		const key = categories.some((c) => c.id === item.category_id) ? item.category_id : null;
		byCategory.set(key, [...(byCategory.get(key) ?? []), item]);
	}

	for (const category of categories) {
		const group = byCategory.get(category.id);
		if (!group?.length) continue;
		lines.push(`${category.icon ?? ''} ${category.name}`.trim());
		for (const item of group.sort((a, b) => a.position - b.position || a.id - b.id)) {
			const qty = formatQuantity(item.quantity, item.unit);
			lines.push(qty ? `• ${item.name} — ${qty}` : `• ${item.name}`);
			if (item.note) lines.push(`  (${item.note})`);
		}
		lines.push('');
	}

	const orphan = byCategory.get(null);
	if (orphan?.length) {
		lines.push('Inne');
		for (const item of orphan.sort((a, b) => a.position - b.position || a.id - b.id)) {
			const qty = formatQuantity(item.quantity, item.unit);
			lines.push(qty ? `• ${item.name} — ${qty}` : `• ${item.name}`);
		}
		lines.push('');
	}

	while (lines.at(-1) === '') lines.pop();
	return lines.join('\n');
}

export async function shareListText(title: string, text: string): Promise<'shared' | 'copied' | 'cancelled'> {
	if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
		try {
			await navigator.share({ title, text });
			return 'shared';
		} catch (err) {
			// Użytkownik anulował systemowy sheet — nie traktujemy jako błąd.
			if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
		}
	}

	await navigator.clipboard.writeText(text);
	return 'copied';
}
