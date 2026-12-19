import { error, json } from '@sveltejs/kit';
import { getTemplates, saveTemplate } from '#lib/server/db/queries.js';
import { broadcast } from '#lib/server/events.js';
import { clientId, optionalIcon, readJson, text } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(getTemplates());

/** Body: { name, icon?, items: string[] } — ta sama nazwa nadpisuje szablon. */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	if (!Array.isArray(body.items) || body.items.some((item) => typeof item !== 'string')) {
		error(400, 'Pole „items” musi być listą tekstów');
	}
	try {
		const template = saveTemplate(
			text(body.name, 'name', 60),
			optionalIcon(body.icon),
			body.items as string[]
		);
		broadcast({ type: 'templates', source: clientId(request) });
		return json(template, { status: 201 });
	} catch (err) {
		error(400, err instanceof Error ? err.message : 'Nie udało się zapisać szablonu');
	}
};
