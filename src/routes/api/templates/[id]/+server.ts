import { error, json } from '@sveltejs/kit';
import { deleteTemplate, getTemplate } from '#lib/server/db/queries.js';
import { broadcast } from '#lib/server/events.js';
import { clientId, parseId } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const template = getTemplate(parseId(params.id));
	if (!template) error(404, 'Nie ma takiego szablonu');
	return json(template);
};

export const DELETE: RequestHandler = ({ params, request }) => {
	if (!deleteTemplate(parseId(params.id))) error(404, 'Nie ma takiego szablonu');
	broadcast({ type: 'templates', source: clientId(request) });
	return new Response(null, { status: 204 });
};
