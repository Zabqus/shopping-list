import type { ParsedItem } from '#lib/types.js';

const UNITS = ['kg', 'dag', 'g', 'l', 'ml', 'szt', 'op', 'opak', 'butelki', 'puszki'];
const unitPattern = UNITS.join('|');

// „2 mleko”, „1kg ziemniaki”, „1,5 l mleka”
const leading = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${unitPattern})?\\.?\\s+(.+)$`, 'i');
// „mleko x2”, „mleko 2x”, „ziemniaki 1kg”, „banany 6”
const trailing = new RegExp(
	`^(.+?)\\s+(?:x\\s*(\\d+(?:[.,]\\d+)?)|(\\d+(?:[.,]\\d+)?)\\s*(x|${unitPattern})?\\.?)$`,
	'i'
);

/** Polskie liczebniki na początku frazy z głosu: „dwa mleka”, „pół kilo ziemniaków”. */
const WORD_QTY: Record<string, number> = {
	pół: 0.5,
	pol: 0.5,
	jeden: 1,
	jedna: 1,
	jedno: 1,
	dwa: 2,
	dwie: 2,
	trzy: 3,
	cztery: 4,
	pięć: 5,
	piec: 5,
	sześć: 6,
	szesc: 6,
	siedem: 7,
	osiem: 8,
	dziewięć: 9,
	dziewiec: 9,
	dziesięć: 10,
	dziesiec: 10
};

const toNumber = (value: string) => Number(value.replace(',', '.'));

/** Zamienia „dwa mleka” → „2 mleka”, żeby działał zwykły parser ilości. */
function normalizeWordQuantity(text: string): string {
	const match = text.match(/^(\S+)\s+(.+)$/u);
	if (!match) return text;
	const qty = WORD_QTY[match[1].toLocaleLowerCase('pl')];
	if (qty === undefined) return text;
	return `${String(qty).replace('.', ',')} ${match[2]}`;
}

export function parseItem(input: string): ParsedItem {
	const text = normalizeWordQuantity(input.trim().replace(/\s+/g, ' '));

	const lead = text.match(leading);
	if (lead) {
		return { name: lead[3], quantity: toNumber(lead[1]), unit: lead[2]?.toLowerCase() ?? null };
	}

	const trail = text.match(trailing);
	if (trail) {
		const quantity = toNumber(trail[2] ?? trail[3]);
		const unit = trail[4] && trail[4].toLowerCase() !== 'x' ? trail[4].toLowerCase() : null;
		return { name: trail[1], quantity, unit };
	}

	return { name: text, quantity: null, unit: null };
}

/**
 * Dzieli wypowiedź / tekst na osobne produkty.
 * „dwa mleka, chleb i masło” → 3 pozycje.
 */
export function parseItems(input: string): ParsedItem[] {
	const normalized = input
		.trim()
		.replace(/\s+/g, ' ')
		// przecinki / średniki / „oraz” jako separatór
		.replace(/\s*(?:,|;| oraz )\s*/gi, '|')
		// „ i ” między produktami — nie ruszamy „z …” w środku nazwy poza tym
		.replace(/\s+i\s+/gi, '|');

	return normalized
		.split('|')
		.map((part) => part.trim())
		.filter(Boolean)
		.map(parseItem)
		.filter((item) => item.name.trim().length > 0);
}

/** Tekst gotowy do POST /items (np. „2 mleko”). */
export function formatParsedItem(item: ParsedItem): string {
	const name = item.name.trim();
	if (item.quantity === null) return name;
	const qty = String(item.quantity).replace('.', ',');
	return item.unit ? `${qty} ${item.unit} ${name}` : `${qty} ${name}`;
}
