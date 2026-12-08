import { error, json } from '@sveltejs/kit';
import { importAll } from '#lib/server/db/queries.js';
import { broadcast } from '#lib/server/events.js';
import { clientId, readJson } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

/** Zastępuje wszystkie dane zawartością eksportu JSON. */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	try {
		const result = importAll(body);
		broadcast({ type: 'items-cleared', listId: 0, source: clientId(request) });
		return json(result);
	} catch (err) {
		error(400, err instanceof Error ? err.message : 'Nie udało się zaimportować danych');
	}
};
