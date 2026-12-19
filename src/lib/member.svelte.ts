import { normalizeMemberName } from '#lib/member.js';

export const MEMBER_KEY = 'zakupy:member';
export const MEMBER_ASKED_KEY = 'zakupy:member-asked';

export const member = $state({
	name: null as string | null,
	/** Czy kiedykolwiek pytano o imię na tym urządzeniu (także gdy ktoś pominął). */
	asked: false
});

function persist() {
	try {
		if (member.name) localStorage.setItem(MEMBER_KEY, member.name);
		else localStorage.removeItem(MEMBER_KEY);
		if (member.asked) localStorage.setItem(MEMBER_ASKED_KEY, '1');
	} catch {
		// ustawienie nie przetrwa odświeżenia
	}
}

/** Wczytuje imię z localStorage (layout / onMount). */
export function initMember() {
	if (typeof localStorage === 'undefined') return;
	try {
		member.name = normalizeMemberName(localStorage.getItem(MEMBER_KEY));
		member.asked = localStorage.getItem(MEMBER_ASKED_KEY) === '1' || member.name !== null;
	} catch {
		member.name = null;
		member.asked = false;
	}
}

export function setMember(name: string | null) {
	member.name = normalizeMemberName(name);
	member.asked = true;
	persist();
}

export function skipMemberPrompt() {
	member.asked = true;
	persist();
}
