import { json } from '@sveltejs/kit';
import { getPurchaseStats, getPurchases } from '#lib/server/db/queries.js';
import type { RequestHandler } from './$types';

/** Historia zakupów + statystyki częstotliwości. */
export const GET: RequestHandler = () =>
	json({
		purchases: getPurchases(),
		stats: getPurchaseStats()
	});
