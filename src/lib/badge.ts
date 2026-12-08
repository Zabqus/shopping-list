/**
 * Licznik na ikonie PWA (Badging API).
 * Działa na zainstalowanej aplikacji (Android Chrome, Safari 16.4+ na ekranie głównym).
 */
export function updateAppBadge(count: number) {
	if (typeof navigator === 'undefined') return;
	if (typeof navigator.setAppBadge !== 'function') return;

	try {
		if (count > 0) void navigator.setAppBadge(count);
		else void navigator.clearAppBadge?.();
	} catch {
		// np. kontekst bez uprawnień / nie-PWA — nic nie robimy
	}
}
