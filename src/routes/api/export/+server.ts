import { json } from '@sveltejs/kit';
import { exportAll } from '#lib/server/db/queries.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(exportAll());
