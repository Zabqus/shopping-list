import { error, json } from '@sveltejs/kit';
import { normalizeMemberName } from '#lib/member.js';
import { getMembers, rememberMember } from '#lib/server/db/queries.js';
import { readJson } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(getMembers());

/** Body: { name } — rejestruje imię wybrane na urządzeniu. */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	const name = normalizeMemberName(body.name);
	if (!name) error(400, 'Pole „name” jest wymagane');
	rememberMember(name);
	return json(getMembers());
};
