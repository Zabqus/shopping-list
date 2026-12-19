import { error, json } from '@sveltejs/kit';
import { addItemFromText, getItems, getList, reorderItemsInCategory } from '#lib/server/db/queries.js';
import { broadcast } from '#lib/server/events.js';
import { clientId, memberName, parseId, readJson, text } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

function requireList(value: string) {
	const id = parseId(value);
	if (!getList(id)) error(404, 'Nie ma takiej listy');
	return id;
}

export const GET: RequestHandler = ({ params }) => json(getItems(requireList(params.id)));

/** Body: { text: "2 mleko" } — ilość i jednostka są parsowane z tekstu. */
export const POST: RequestHandler = async ({ params, request }) => {
	const listId = requireList(params.id);
	const body = await readJson(request);
	const result = addItemFromText(listId, text(body.text, 'text'), memberName(request));
	if (!result) error(400, 'Pusta nazwa produktu');

	broadcast({
		type: 'item',
		action: result.created ? 'created' : 'updated',
		listId,
		itemId: result.item.id,
		source: clientId(request)
	});
	return json(result.item, { status: result.created ? 201 : 200 });
};

/**
 * Body: { category_id: number | null, ids: number[] }
 * — nowa kolejność nieodhaczonych produktów w tej kategorii.
 */
export const PUT: RequestHandler = async ({ params, request }) => {
	const listId = requireList(params.id);
	const body = await readJson(request);
	const rawIds = body.ids;
	if (
		!Array.isArray(rawIds) ||
		rawIds.length === 0 ||
		rawIds.some((id) => typeof id !== 'number' || !Number.isInteger(id))
	) {
		error(400, 'Pole „ids” musi być niepustą listą liczb całkowitych');
	}

	const categoryId = body.category_id;
	if (categoryId !== null && (typeof categoryId !== 'number' || !Number.isInteger(categoryId))) {
		error(400, 'Pole „category_id” musi być liczbą lub null');
	}

	const items = reorderItemsInCategory(listId, categoryId as number | null, rawIds as number[]);
	if (!items) error(400, 'Lista „ids” musi zawierać dokładnie produkty z tej kategorii');

	broadcast({ type: 'items-reordered', listId, source: clientId(request) });
	return json(items);
};
