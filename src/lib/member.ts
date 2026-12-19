export const MEMBER_NAME_MAX = 24;

/** Normalizuje imię domownika: trim, zbicie spacji, limit długości. */
export function normalizeMemberName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = value.trim().replace(/\s+/g, ' ').slice(0, MEMBER_NAME_MAX);
	return name || null;
}
