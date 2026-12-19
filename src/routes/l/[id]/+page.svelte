<script lang="ts">
	import { onMount } from 'svelte';
	import { flip } from 'svelte/animate';
	import { fade, slide } from 'svelte/transition';
	import { goto, invalidateAll } from '$app/navigation';
	import { untrack } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import { updateAppBadge } from '#lib/badge.js';
	import { categoryHue } from '#lib/categoryStyle.js';
	import { initMember, member } from '#lib/member.svelte.js';
	import { connectLive } from '#lib/live.svelte.js';
	import {
		allocTempId,
		applyOutbox,
		cancelDelete,
		dropLocalItem,
		enqueueAdd,
		enqueueDelete,
		enqueuePatch,
		enqueueUpdate,
		flushOutbox,
		initOutbox,
		isNetworkError,
		listenOutboxFlush,
		outbox,
		previewAdd
	} from '#lib/outbox.svelte.js';
	import { formatParsedItem } from '#lib/parse.js';
	import { formatListText, shareListText } from '#lib/share.js';
	import type { Category, Item, ItemPatch, ShoppingList } from '#lib/types.js';
	import AddItem from '#lib/components/AddItem.svelte';
	import EditItemSheet from '#lib/components/EditItemSheet.svelte';
	import ItemRow from '#lib/components/ItemRow.svelte';
	import ListDialog from '#lib/components/ListDialog.svelte';
	import DataSheet from '#lib/components/DataSheet.svelte';
	import ListsSheet from '#lib/components/ListsSheet.svelte';
	import MemberSheet from '#lib/components/MemberSheet.svelte';
	import ShareButton from '#lib/components/ShareButton.svelte';
	import TemplatesButton from '#lib/components/TemplatesButton.svelte';
	import TemplatesSheet from '#lib/components/TemplatesSheet.svelte';
	import Toast, { type ToastData } from '#lib/components/Toast.svelte';
	import ThemeButton from '#lib/components/ThemeButton.svelte';
	import WakeLockButton from '#lib/components/WakeLockButton.svelte';


	let { data } = $props();

	// Lokalna kopia — optymistyczne zmiany + nakładka kolejki offline po odświeżeniu z serwera.
	let items = $state<Item[]>([]);
	const list = $derived(data.list);

	$effect.pre(() => {
		const serverItems = data.items;
		items = untrack(() => applyOutbox(serverItems, data.list.id));
	});

	// ───────────── Grupowanie + kolejność alejek (przeciąganie na liście) ─────────────

	const NO_CATEGORY: Category = { id: -1, name: 'Bez kategorii', icon: '📦', position: Infinity };

	/** Tymczasowa kolejność widocznych kategorii podczas / po przeciągnięciu. */
	let visibleOrder = $state<number[] | null>(null);
	let draggingCat = $state<number | null>(null);

	/** Tymczasowa kolejność produktów w jednej kategorii podczas przeciągania. */
	let itemOrder = $state<{ categoryId: number; ids: number[] } | null>(null);
	let draggingItem = $state<number | null>(null);

	const categories = $derived.by(() => {
		const all = data.categories;
		if (!visibleOrder) return all;
		const visible = new Set(visibleOrder);
		const queue = [...visibleOrder];
		return all.map((c) => {
			if (!visible.has(c.id)) return c;
			const id = queue.shift()!;
			return all.find((x) => x.id === id)!;
		});
	});

	const groups = $derived.by(() => {
		const byCategory = new Map<number, Item[]>();
		for (const item of items) {
			if (item.checked) continue;
			const key = categories.some((c) => c.id === item.category_id) ? item.category_id! : -1;
			byCategory.set(key, [...(byCategory.get(key) ?? []), item]);
		}
		return [...categories, NO_CATEGORY]
			.filter((c) => byCategory.has(c.id))
			.map((category) => {
				const raw = byCategory.get(category.id)!;
				const sorted = raw.sort((a, b) => a.position - b.position || a.id - b.id);
				const override =
					itemOrder && itemOrder.categoryId === category.id
						? itemOrder.ids
								.map((id) => sorted.find((item) => item.id === id))
								.filter((item): item is Item => Boolean(item))
						: sorted;
				return {
					category,
					hue: categoryHue(category),
					items: override
				};
			});
	});

	type DragMode = 'idle' | 'pending' | 'drag' | 'scroll';
	let dragMode: DragMode = 'idle';
	let dragPointer = -1;
	let dragFrom = -1;
	let dragStartY = 0;
	/** Punkt odniesienia: co ~STEP px ruchu palca = jedna zamiana z sąsiadem (góra = dół). */
	let stepAnchorY = 0;
	let dragTimer: ReturnType<typeof setTimeout> | undefined;
	let dragDirty = false;
	const SWAP_STEP = 52;

	function movableIds() {
		return groups.filter((g) => g.category.id > 0).map((g) => g.category.id);
	}

	function moveVisible(from: number, to: number) {
		if (from === to || from < 0 || to < 0) return;
		const ids = [...(visibleOrder ?? movableIds())];
		if (to >= ids.length) return;
		const [id] = ids.splice(from, 1);
		ids.splice(to, 0, id);
		visibleOrder = ids;
		dragFrom = to;
		dragDirty = true;
		navigator.vibrate?.(8);
	}

	/**
	 * Zamiana wg dystansu palca, nie wysokości sekcji.
	 * Wcześniej „w dół” wymagało przejechania całej wysokiej kategorii — stąd asymetria.
	 */
	function trySwapByDelta(clientY: number) {
		const ids = visibleOrder ?? movableIds();
		if (dragFrom < 0 || dragFrom >= ids.length) return;

		let dy = clientY - stepAnchorY;
		while (dy >= SWAP_STEP && dragFrom < ids.length - 1) {
			moveVisible(dragFrom, dragFrom + 1);
			stepAnchorY += SWAP_STEP;
			dy = clientY - stepAnchorY;
		}
		while (dy <= -SWAP_STEP && dragFrom > 0) {
			moveVisible(dragFrom, dragFrom - 1);
			stepAnchorY -= SWAP_STEP;
			dy = clientY - stepAnchorY;
		}
	}

	/** Listeners na window — przy flip/reorder DOM nie gubi pointermove/up. */
	function trackPointer(
		pointerId: number,
		handlers: {
			onmove: (e: PointerEvent) => void;
			onup: (e: PointerEvent) => void;
		}
	) {
		const onmove = (e: PointerEvent) => {
			if (e.pointerId !== pointerId) return;
			handlers.onmove(e);
		};
		const onup = (e: PointerEvent) => {
			if (e.pointerId !== pointerId) return;
			window.removeEventListener('pointermove', onmove);
			window.removeEventListener('pointerup', onup);
			window.removeEventListener('pointercancel', onup);
			handlers.onup(e);
		};
		window.addEventListener('pointermove', onmove);
		window.addEventListener('pointerup', onup);
		window.addEventListener('pointercancel', onup);
		return () => {
			window.removeEventListener('pointermove', onmove);
			window.removeEventListener('pointerup', onup);
			window.removeEventListener('pointercancel', onup);
		};
	}

	function onCatPointerDown(e: PointerEvent, categoryId: number) {
		if (categoryId < 0 || draggingItem !== null) return;
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		if (movableIds().length < 2) return;

		dragPointer = e.pointerId;
		dragStartY = e.clientY;
		stepAnchorY = e.clientY;
		dragMode = 'pending';
		dragDirty = false;
		dragFrom = movableIds().indexOf(categoryId);
		clearTimeout(dragTimer);

		trackPointer(e.pointerId, {
			onmove: (ev) => {
				if (dragMode === 'idle' || dragMode === 'scroll') return;
				const dy = ev.clientY - dragStartY;
				if (dragMode === 'pending') {
					if (Math.abs(dy) > 12) {
						clearTimeout(dragTimer);
						dragMode = 'scroll';
					}
					return;
				}
				if (dragMode === 'drag') trySwapByDelta(ev.clientY);
			},
			onup: () => {
				clearTimeout(dragTimer);
				void finishCatDrag();
			}
		});

		dragTimer = setTimeout(() => {
			if (dragMode !== 'pending') return;
			dragMode = 'drag';
			draggingCat = categoryId;
			visibleOrder = movableIds();
			stepAnchorY = dragStartY;
			navigator.vibrate?.(12);
		}, 320);
	}

	async function finishCatDrag() {
		const wasDrag = dragMode === 'drag';
		const dirty = dragDirty;
		const order = visibleOrder;
		dragMode = 'idle';
		dragPointer = -1;
		draggingCat = null;
		dragDirty = false;

		if (!wasDrag) {
			visibleOrder = null;
			return;
		}
		if (!dirty || !order) return;

		// Zostaw visibleOrder do invalidate — inaczej mignie stara kolejność.
		try {
			const visible = new Set(order);
			const queue = [...order];
			const ids = data.categories.map((c) => {
				if (!visible.has(c.id)) return c.id;
				return queue.shift()!;
			});
			await api.reorderCategories(ids);
			await invalidateAll();
			visibleOrder = null;
		} catch (err) {
			visibleOrder = null;
			fail(err);
		}
	}

	// ───────────── Przeciąganie produktów w kategorii ─────────────

	let itemDragFrom = -1;
	let itemStepAnchorY = 0;
	let itemDragDirty = false;
	let itemDragCategory = -1;
	const ITEM_SWAP_STEP = 44;

	function itemIdsInCategory(categoryId: number) {
		return groups.find((g) => g.category.id === categoryId)?.items.map((i) => i.id) ?? [];
	}

	function moveItemVisible(from: number, to: number) {
		if (from === to || from < 0 || to < 0 || !itemOrder) return;
		if (to >= itemOrder.ids.length) return;
		const ids = [...itemOrder.ids];
		const [id] = ids.splice(from, 1);
		ids.splice(to, 0, id);
		itemOrder = { categoryId: itemOrder.categoryId, ids };
		itemDragFrom = to;
		itemDragDirty = true;
		draggingItem = id;
		navigator.vibrate?.(8);
	}

	function trySwapItemByDelta(clientY: number) {
		if (!itemOrder) return;
		const ids = itemOrder.ids;
		if (itemDragFrom < 0 || itemDragFrom >= ids.length) return;

		let dy = clientY - itemStepAnchorY;
		while (dy >= ITEM_SWAP_STEP && itemDragFrom < ids.length - 1) {
			moveItemVisible(itemDragFrom, itemDragFrom + 1);
			itemStepAnchorY += ITEM_SWAP_STEP;
			dy = clientY - itemStepAnchorY;
		}
		while (dy <= -ITEM_SWAP_STEP && itemDragFrom > 0) {
			moveItemVisible(itemDragFrom, itemDragFrom - 1);
			itemStepAnchorY -= ITEM_SWAP_STEP;
			dy = clientY - itemStepAnchorY;
		}
	}

	function onItemPointerDown(e: PointerEvent, categoryId: number, itemId: number) {
		if (draggingCat !== null || dragMode === 'drag' || dragMode === 'pending') return;
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		const ids = itemIdsInCategory(categoryId);
		if (ids.length < 2) return;

		e.preventDefault();
		e.stopPropagation();

		itemStepAnchorY = e.clientY;
		itemDragDirty = false;
		itemDragCategory = categoryId;
		itemDragFrom = ids.indexOf(itemId);
		draggingItem = itemId;
		itemOrder = { categoryId, ids: [...ids] };
		navigator.vibrate?.(12);

		trackPointer(e.pointerId, {
			onmove: (ev) => trySwapItemByDelta(ev.clientY),
			onup: () => void finishItemDrag()
		});
	}

	async function finishItemDrag() {
		const dirty = itemDragDirty;
		const order = itemOrder;
		const categoryId = itemDragCategory;
		draggingItem = null;
		itemDragDirty = false;

		if (!dirty || !order) {
			itemOrder = null;
			return;
		}

		try {
			const apiCategoryId = categoryId > 0 ? categoryId : null;
			const next = await api.reorderItems(list.id, apiCategoryId, order.ids);
			const byId = new Map(next.map((item) => [item.id, item]));
			items = items.map((item) => byId.get(item.id) ?? item);
			itemOrder = null;
		} catch (err) {
			itemOrder = null;
			fail(err);
		}
	}

	const checked = $derived(
		items.filter((i) => i.checked).sort((a, b) => (b.checked_at ?? '').localeCompare(a.checked_at ?? ''))
	);
	const total = $derived(items.length);
	const done = $derived(checked.length);
	const allDone = $derived(total > 0 && done === total);
	const openOnCurrent = $derived(total - done);

	/** Suma do kupienia na wszystkich listach — bieżąca z lokalnego stanu (odhaczanie od razu na ikonie). */
	const badgeCount = $derived(
		data.lists.reduce((sum, l) => sum + (l.id === list.id ? openOnCurrent : (l.open_count ?? 0)), 0)
	);

	$effect(() => {
		updateAppBadge(badgeCount);
	});

	let showChecked = $state(true);

	// ───────────── Podpowiedź o gestach (raz) ─────────────

	const TIP_KEY = 'zakupy:tip-gestures';
	let showTip = $state(false);

	onMount(() => {
		try {
			showTip = localStorage.getItem(TIP_KEY) !== 'seen';
		} catch {
			showTip = false;
		}
	});

	function hideTip() {
		showTip = false;
		try {
			localStorage.setItem(TIP_KEY, 'seen');
		} catch {
			// bez localStorage podpowiedź wróci po odświeżeniu — nic groźnego
		}
	}

	// ───────────── Toast ─────────────

	let toast = $state<ToastData | null>(null);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;

	function showToast(data: Omit<ToastData, 'id'>, duration = 5000) {
		clearTimeout(toastTimer);
		toast = { ...data, id: Date.now() };
		toastTimer = setTimeout(() => (toast = null), duration);
	}

	function fail(err: unknown) {
		showToast({ message: err instanceof ApiError ? err.message : 'Coś poszło nie tak', kind: 'error' });
		invalidateAll();
	}

	// ───────────── Operacje na produktach ─────────────

	const upsert = (item: Item) => {
		items = items.some((i) => i.id === item.id) ? items.map((i) => (i.id === item.id ? item : i)) : [...items, item];
	};

	async function queueAdd(text: string) {
		await initOutbox();
		const tempId = allocTempId();
		items = previewAdd(items, list.id, text, tempId);
		await enqueueAdd(list.id, text, tempId);
		syncOutbox();
	}

	async function addItem(text: string) {
		try {
			upsert(await api.addItem(list.id, text));
		} catch (err) {
			if (isNetworkError(err)) {
				await queueAdd(text);
				return;
			}
			fail(err);
		}
	}

	function countLabel(n: number) {
		if (n === 1) return '1 produkt';
		const mod10 = n % 10;
		const mod100 = n % 100;
		const few = mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14);
		return `${n} ${few ? 'produkty' : 'produktów'}`;
	}

	async function applyTemplate(template: { name: string; items: string[] }) {
		try {
			for (const name of template.items) {
				upsert(await api.addItem(list.id, name));
			}
			showToast({
				message: `Dodano szablon „${template.name}” (${countLabel(template.items.length)})`
			});
		} catch (err) {
			if (isNetworkError(err)) {
				for (const name of template.items) await queueAdd(name);
				showToast({
					message: `Dodano szablon „${template.name}” (${countLabel(template.items.length)})`
				});
				return;
			}
			fail(err);
		}
	}

	async function shareList() {
		const body = formatListText(list, items, data.categories);
		try {
			const result = await shareListText(list.name, body);
			if (result === 'copied') showToast({ message: 'Skopiowano listę do schowka' });
		} catch {
			showToast({ message: 'Nie udało się udostępnić listy', kind: 'error' });
		}
	}

	let templatesOpen = $state(false);
	let templatesRev = $state(0);
	const templateItems = $derived(items.map((item) => formatParsedItem(item)));

	async function toggle(item: Item) {
		const next = !item.checked;
		upsert({
			...item,
			checked: next,
			checked_at: next ? new Date().toISOString() : null,
			checked_by: next ? member.name : null
		});
		if (item.id < 0) {
			await enqueueUpdate(item.id, next);
			syncOutbox();
			return;
		}
		try {
			upsert(await api.updateItem(item.id, { checked: next }));
		} catch (err) {
			if (isNetworkError(err)) {
				await enqueueUpdate(item.id, next);
				syncOutbox();
				return;
			}
			fail(err);
		}
	}

	async function saveItem(item: Item, patch: ItemPatch) {
		upsert({ ...item, ...patch });
		if (item.id < 0) {
			await enqueuePatch(item.id, patch);
			syncOutbox();
			return;
		}
		try {
			upsert(await api.updateItem(item.id, patch));
		} catch (err) {
			if (isNetworkError(err)) {
				await enqueuePatch(item.id, patch);
				syncOutbox();
				return;
			}
			fail(err);
		}
	}

	async function restore(removed: Item[], listId: number) {
		try {
			const restored = await api.restoreItems(listId, removed);
			if (listId === list.id) restored.forEach(upsert);
		} catch (err) {
			fail(err);
		}
	}

	async function queueDeletes(removed: Item[]) {
		for (const item of removed) {
			if (item.id < 0) await dropLocalItem(item.id);
			else await enqueueDelete(item.id);
		}
		syncOutbox();
	}

	async function undoQueued(removed: Item[], listId: number) {
		const flushed: Item[] = [];
		for (const item of removed) {
			if (item.id < 0) {
				upsert(item);
				await enqueueAdd(
					item.list_id,
					formatParsedItem({ name: item.name, quantity: item.quantity, unit: item.unit }),
					item.id
				);
				continue;
			}
			if (await cancelDelete(item.id)) upsert(item);
			else flushed.push(item);
		}
		if (flushed.length) await restore(flushed, listId);
	}

	async function remove(item: Item) {
		items = items.filter((i) => i.id !== item.id);
		if (item.id < 0) {
			await dropLocalItem(item.id);
			showToast({
				message: `Usunięto „${item.name}”`,
				actionLabel: 'Cofnij',
				onaction: () => undoQueued([item], item.list_id)
			});
			return;
		}
		try {
			const removed = await api.deleteItem(item.id);
			showToast({
				message: `Usunięto „${removed.name}”`,
				actionLabel: 'Cofnij',
				onaction: () => restore([removed], removed.list_id)
			});
		} catch (err) {
			if (isNetworkError(err)) {
				await enqueueDelete(item.id);
				showToast({
					message: `Usunięto „${item.name}”`,
					actionLabel: 'Cofnij',
					onaction: () => undoQueued([item], item.list_id)
				});
				syncOutbox();
				return;
			}
			fail(err);
		}
	}

	async function clearChecked() {
		const listId = list.id;
		const removed = items.filter((i) => i.checked);
		items = items.filter((i) => !i.checked);
		try {
			const gone = await api.clearChecked(listId);
			if (gone.length === 0) return;
			showToast({
				message: `Usunięto ${gone.length} ${plural(gone.length, 'produkt', 'produkty', 'produktów')}`,
				actionLabel: 'Cofnij',
				onaction: () => restore(gone, listId)
			});
		} catch (err) {
			if (isNetworkError(err)) {
				await queueDeletes(removed);
				showToast({
					message: `Usunięto ${removed.length} ${plural(removed.length, 'produkt', 'produkty', 'produktów')}`,
					actionLabel: 'Cofnij',
					onaction: () => undoQueued(removed, listId)
				});
				return;
			}
			fail(err);
		}
	}

	async function clearEntireList() {
		if (total === 0) return;
		if (!confirm(`Wyczyścić całą listę „${list.name}”? (${total} ${plural(total, 'produkt', 'produkty', 'produktów')})`)) {
			return;
		}
		const listId = list.id;
		const snapshot = [...items];
		items = [];
		try {
			const removed = await api.clearList(listId);
			if (removed.length === 0) return;
			showToast({
				message: `Wyczyszczono listę (${removed.length})`,
				actionLabel: 'Cofnij',
				onaction: () => restore(removed, listId)
			});
		} catch (err) {
			if (isNetworkError(err)) {
				await queueDeletes(snapshot);
				showToast({
					message: `Wyczyszczono listę (${snapshot.length})`,
					actionLabel: 'Cofnij',
					onaction: () => undoQueued(snapshot, listId)
				});
				return;
			}
			items = snapshot;
			fail(err);
		}
	}

	function plural(n: number, one: string, few: string, many: string) {
		if (n === 1) return one;
		const mod10 = n % 10;
		const mod100 = n % 100;
		return mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many;
	}

	let editing = $state<Item | null>(null);

	// ───────────── Listy ─────────────

	let listsOpen = $state(false);
	let dataOpen = $state(false);
	let memberOpen = $state(false);
	let listDialog: ListDialog;

	async function saveList({ id, name, icon }: { id: number | null; name: string; icon: string }) {
		try {
			if (id === null) {
				const created = await api.createList(name, icon);
				await goto(`/l/${created.id}`);
			} else {
				await api.updateList(id, { name, icon });
				await invalidateAll();
			}
		} catch (err) {
			fail(err);
		}
	}

	async function deleteList(target: ShoppingList) {
		try {
			await api.deleteList(target.id);
			await goto('/', { replaceState: true, invalidateAll: true });
		} catch (err) {
			fail(err);
		}
	}

	// ───────────── Live sync + kolejka offline ─────────────

	let connected = $state(true);
	let live = $state<ReturnType<typeof connectLive> | null>(null);
	let refreshTimer: ReturnType<typeof setTimeout> | undefined;
	const refresh = () => {
		clearTimeout(refreshTimer);
		refreshTimer = setTimeout(() => invalidateAll(), 100);
	};

	function syncOutbox() {
		void flushOutbox({
			onSynced: upsert,
			onAdded: (tempId, item) => {
				items = items.filter((i) => i.id !== tempId);
				upsert(item);
			},
			onDeleted: (itemId) => {
				items = items.filter((i) => i.id !== itemId);
			}
		}).then(() => {
			if (outbox.pending === 0) refresh();
		});
	}

	// Baner „brak połączenia” dopiero po chwili — krótkie mrugnięcia sieci nie są warte uwagi.
	$effect(() => {
		if (!live) return;
		if (live.state.connected) {
			connected = true;
			return;
		}
		const timer = setTimeout(() => (connected = false), 2500);
		return () => clearTimeout(timer);
	});

	const pendingLabel = $derived(
		outbox.pending === 1
			? '1 zmiana czeka na wysłanie'
			: `${outbox.pending} ${plural(outbox.pending, 'zmiana czeka', 'zmiany czekają', 'zmian czeka')} na wysłanie`
	);

	onMount(() => {
		initMember();
		if (!member.asked) memberOpen = true;
		if (member.name) void api.rememberMember(member.name).catch(() => {});

		void initOutbox().then(() => {
			items = applyOutbox(data.items, data.list.id);
			syncOutbox();
		});
		const stopOnline = listenOutboxFlush(syncOutbox);

		live = connectLive({
			onchange: (event) => {
				if (event.type === 'list') {
					if (event.action === 'deleted' && event.listId === list.id) {
						showToast({ message: 'Ta lista została usunięta na innym urządzeniu' });
						goto('/', { replaceState: true, invalidateAll: true });
					} else {
						refresh();
					}
				} else {
					if (event.type === 'templates') templatesRev += 1;
					// Też zmiany na innych listach — odświeżają liczniki w panelu list.
					refresh();
				}
			},
			onreconnect: () => {
				syncOutbox();
				refresh();
			}
		});

		return () => {
			clearTimeout(refreshTimer);
			stopOnline();
			live?.close();
		};
	});
</script>

<svelte:head>
	<title>{list.name} · Zakupy</title>
</svelte:head>

<header class="top">
	<button type="button" class="switch" onclick={() => (listsOpen = true)} aria-label="Zmień listę: {list.name}">
		<span class="list-icon" aria-hidden="true">{list.icon ?? '📝'}</span>
		<span class="list-name">{list.name}</span>
		<svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5" /></svg>
	</button>
	<TemplatesButton onclick={() => (templatesOpen = true)} />
	<ShareButton disabled={total === 0} onclick={shareList} />
	<ThemeButton />
	<WakeLockButton />
</header>


<div class="page">
	{#if total > 0}
		<div class="progress" class:complete={allDone}>
			<div class="progress-text">
				<span>
					<b>{done}</b> z {total} w koszyku
					{#if allDone}<span class="hooray"> · Wszystko kupione 🎉</span>{/if}
				</span>
				<button type="button" class="clear-all" onclick={clearEntireList}>Wyczyść listę</button>
			</div>
			<div
				class="track"
				role="progressbar"
				aria-label="Postęp zakupów"
				aria-valuemin={0}
				aria-valuemax={total}
				aria-valuenow={done}
			>
				<div class="fill" style:width="{(done / total) * 100}%"></div>
			</div>
		</div>
	{/if}

	{#if !connected}
		<p class="banner offline" transition:slide={{ duration: 150 }}>
			Brak połączenia — zmiany zapiszą się na telefonie.
		</p>
	{/if}

	{#if outbox.pending > 0}
		<p class="banner pending" transition:slide={{ duration: 150 }} aria-live="polite">
			<span>{pendingLabel}{outbox.syncing ? '…' : ''}</span>
			{#if !outbox.syncing}
				<button type="button" onclick={syncOutbox}>Wyślij</button>
			{/if}
		</p>
	{/if}

	{#if showTip && total > 0}
		<div class="banner tip" transition:slide={{ duration: 180 }}>
			<span>
				👉 Przesuń w prawo — <b>kupione</b>, w lewo — <b>usuń</b>. Przytrzymaj produkt — <b>edycja</b>.
				Uchwyt przy produkcie — <b>kolejność</b>, przytrzymaj kategorię — <b>kolejność alejek</b>.
			</span>
			<button type="button" onclick={hideTip} aria-label="Zamknij podpowiedź">OK</button>
		</div>
	{/if}

	{#key list.id}
		<main class:reordering={draggingCat !== null || draggingItem !== null}>
			{#if total === 0}
				<div class="empty" in:fade={{ duration: 200 }}>
					<div class="empty-art" aria-hidden="true">🧺</div>
					<h2>Pusto tutaj</h2>
					<p>Wpisz produkt, dodaj głosem albo wybierz szablon.</p>
					<p class="examples"><span>2 mleko</span><span>chleb</span><span>1kg ziemniaki</span></p>
					<button type="button" class="templates-cta" onclick={() => (templatesOpen = true)}>
						Szablony: Grill, Wyjazd…
					</button>
				</div>
			{/if}

			{#each groups as group (group.category.id)}
				<section
					class="group"
					class:dragging={draggingCat === group.category.id}
					data-cat={group.category.id}
					style:--hue={group.hue}
					animate:flip={{ duration: draggingCat !== null ? 0 : 200 }}
					transition:slide={{ duration: draggingCat !== null ? 0 : 200 }}
				>
					<h2>
						<button
							type="button"
							class="cat-head"
							class:draggable={group.category.id > 0}
							aria-label={group.category.id > 0
								? `Przeciągnij kategorię ${group.category.name}`
								: group.category.name}
							onpointerdown={(e) => onCatPointerDown(e, group.category.id)}
						>
							{#if group.category.id > 0}
								<span class="grip" aria-hidden="true">
									<svg viewBox="0 0 24 24"><path d="M8 7h8M8 12h8M8 17h8" /></svg>
								</span>
							{/if}
							<span class="cat-icon" aria-hidden="true">{group.category.icon}</span>
							<span class="cat-name">{group.category.name}</span>
							<span class="cat-count">{group.items.length}</span>
						</button>
					</h2>
					<ul>
						{#each group.items as item (item.id)}
							<li
								class="item-line"
								class:dragging={draggingItem === item.id}
								animate:flip={{ duration: draggingItem !== null ? 0 : 200 }}
								transition:slide={{ duration: draggingItem !== null ? 0 : 200 }}
							>
								<button
									type="button"
									class="item-grip"
									aria-label="Przeciągnij {item.name}"
									onpointerdown={(e) => onItemPointerDown(e, group.category.id, item.id)}
								>
									<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7h8M8 12h8M8 17h8" /></svg>
								</button>
								<div class="item-main">
									<ItemRow {item} ontoggle={toggle} ondelete={remove} onedit={(i) => (editing = i)} />
								</div>
							</li>
						{/each}
					</ul>
				</section>
			{/each}

			{#if checked.length > 0}
				<section class="group basket" style:--hue="140" transition:slide={{ duration: 200 }}>
					<div class="basket-header">
						<button
							type="button"
							class="basket-toggle"
							aria-expanded={showChecked}
							onclick={() => (showChecked = !showChecked)}
						>
							<svg class="chevron" class:collapsed={!showChecked} viewBox="0 0 24 24" aria-hidden="true">
								<path d="M7 10l5 5 5-5" />
							</svg>
							W koszyku
							<span class="cat-count">{checked.length}</span>
						</button>
						<button type="button" class="clear" onclick={clearChecked}>Wyczyść</button>
					</div>
					{#if showChecked}
						<ul transition:slide={{ duration: 200 }}>
							{#each checked as item (item.id)}
								<li animate:flip={{ duration: 200 }} transition:slide={{ duration: 200 }}>
									<ItemRow {item} ontoggle={toggle} ondelete={remove} onedit={(i) => (editing = i)} />
								</li>
							{/each}
						</ul>
					{/if}
				</section>
			{/if}
		</main>
	{/key}
</div>

<AddItem
	listId={list.id}
	categories={categories}
	onadd={addItem}
	onnotice={(message, kind) => showToast({ message, kind })}
/>

<ListsSheet
	bind:open={listsOpen}
	lists={data.lists}
	currentId={list.id}
	onselect={(l) => {
		listsOpen = false;
		if (l.id !== list.id) goto(`/l/${l.id}`, { replaceState: true });
	}}
	oncreate={() => {
		listsOpen = false;
		listDialog.show();
	}}
	onedit={(l) => {
		listsOpen = false;
		listDialog.show(l, data.lists.length > 1);
	}}
	ondata={() => {
		dataOpen = true;
	}}
	onmember={() => {
		memberOpen = true;
	}}
	memberName={member.name}
/>
<MemberSheet bind:open={memberOpen} />
<DataSheet
	bind:open={dataOpen}
	onimported={() => goto('/', { replaceState: true, invalidateAll: true })}
	onnotice={(message, kind) => showToast({ message, kind })}
/>
<ListDialog bind:this={listDialog} onsave={saveList} ondelete={deleteList} />
<EditItemSheet
	item={editing}
	categories={categories}
	onsave={saveItem}
	ondelete={remove}
	onclose={() => (editing = null)}
/>
<TemplatesSheet
	bind:open={templatesOpen}
	onapply={applyTemplate}
	currentItems={templateItems}
	defaultName={list.name}
	revision={templatesRev}
	onnotice={(message, kind) => showToast({ message, kind })}
/>
<Toast {toast} ondismiss={() => (toast = null)} />

<style>
	/* ───── Nagłówek ───── */
	.top {
		position: sticky;
		top: 0;
		z-index: 10;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		max-width: 640px;
		margin: 0 auto;
		padding: calc(0.5rem + env(safe-area-inset-top)) 0.75rem 0.5rem;
		background: var(--header-bg);
		backdrop-filter: saturate(1.6) blur(16px);
		-webkit-backdrop-filter: saturate(1.6) blur(16px);
	}

	.switch {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 52px;
		padding: 0.25rem 0.5rem 0.25rem 0.25rem;
		border: 0;
		border-radius: 16px;
		background: none;
		cursor: pointer;
		text-align: left;
	}

	.switch:active {
		background: var(--chip);
	}

	.list-icon {
		display: grid;
		place-items: center;
		flex: none;
		width: 44px;
		height: 44px;
		border-radius: 14px;
		background: var(--surface);
		box-shadow: var(--shadow-sm);
		font-size: 1.4rem;
	}

	.list-name {
		min-width: 0;
		font-size: 1.55rem;
		font-weight: 800;
		letter-spacing: -0.025em;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.chevron {
		flex: none;
		width: 22px;
		height: 22px;
		fill: none;
		stroke: var(--text-muted);
		stroke-width: 2.4;
		stroke-linecap: round;
		stroke-linejoin: round;
		transition: transform 0.2s;
	}

	.chevron.collapsed {
		transform: rotate(-90deg);
	}

	/* ───── Treść ───── */
	.page {
		max-width: 640px;
		margin: 0 auto;
		padding: 0.25rem 0.75rem calc(var(--bar-h) + 5rem + env(safe-area-inset-bottom));
	}

	.progress {
		padding: 0.25rem 0.35rem 0.85rem;
	}

	.progress-text {
		display: flex;
		justify-content: space-between;
		margin-bottom: 0.4rem;
		font-size: 0.9rem;
		color: var(--text-muted);
	}

	.progress-text b {
		color: var(--text);
	}

	.hooray {
		font-weight: 700;
		color: var(--accent);
	}

	.clear-all {
		flex: none;
		border: 0;
		background: none;
		padding: 0.15rem 0;
		color: var(--danger);
		font: inherit;
		font-size: 0.88rem;
		font-weight: 700;
		cursor: pointer;
	}

	.track {
		height: 8px;
		border-radius: 99px;
		background: var(--chip);
		overflow: hidden;
	}

	.fill {
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, #22c55e, #16a34a);
		transition: width 0.4s cubic-bezier(0.2, 0.9, 0.3, 1);
	}

	.banner {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin: 0 0 0.85rem;
		padding: 0.7rem 0.9rem;
		border-radius: 16px;
		font-size: 0.9rem;
	}

	.offline {
		background: var(--warning-bg);
		color: var(--warning-text);
	}

	.pending {
		background: var(--accent-soft);
		justify-content: space-between;
	}

	.pending span {
		flex: 1;
	}

	.pending button,
	.tip button {
		flex: none;
		min-height: 36px;
		padding: 0 0.9rem;
		border: 0;
		border-radius: 99px;
		background: var(--accent);
		color: var(--accent-contrast);
		font-weight: 700;
		cursor: pointer;
	}

	.tip {
		background: var(--accent-soft);
	}

	.tip span {
		flex: 1;
	}

	main {
		display: grid;
		gap: 0.85rem;
	}

	main.reordering {
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}

	.group {
		overflow: hidden;
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--shadow-sm);
		transition:
			box-shadow 0.15s,
			transform 0.15s;
	}

	.group.dragging {
		z-index: 5;
		box-shadow: var(--shadow);
		transform: scale(1.015);
	}

	.group h2,
	.basket-header {
		margin: 0;
		padding: 0.35rem 0.35rem 0.1rem;
	}

	.cat-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		margin: 0;
		padding: 0.4rem 0.65rem;
		border: 0;
		border-radius: 12px;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: default;
		touch-action: pan-y;
	}

	.cat-head.draggable {
		cursor: grab;
		touch-action: none;
	}

	.cat-head.draggable:active {
		cursor: grabbing;
		background: var(--chip);
	}

	.grip {
		display: grid;
		place-items: center;
		flex: none;
		width: 22px;
		height: 30px;
		color: var(--text-muted);
		opacity: 0.55;
	}

	.grip svg {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
	}

	.basket-header {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.75rem 1rem 0.35rem;
	}

	.cat-icon {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 10px;
		background: hsl(var(--hue) 70% var(--tint-l));
		font-size: 1rem;
	}

	.cat-name {
		flex: 1;
		font-size: 0.82rem;
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: hsl(var(--hue) 40% var(--tint-text-l));
	}

	.cat-count {
		min-width: 24px;
		padding: 0.05rem 0.45rem;
		border-radius: 99px;
		background: var(--chip);
		color: var(--text-muted);
		font-size: 0.78rem;
		font-weight: 700;
		text-align: center;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0 0 0.35rem;
	}

	.item-line {
		display: flex;
		align-items: stretch;
		border-top: 1px solid var(--border);
	}

	.item-line:first-child {
		border-top: 0;
	}

	.item-line.dragging {
		z-index: 4;
		background: var(--surface);
		box-shadow: var(--shadow);
		position: relative;
	}

	.item-grip {
		flex: none;
		display: grid;
		place-items: center;
		align-self: stretch;
		width: 40px;
		border: 0;
		border-right: 1px solid var(--border);
		background: var(--chip);
		color: var(--text-muted);
		cursor: grab;
		touch-action: none;
		-webkit-user-select: none;
		user-select: none;
	}

	.item-grip:active {
		cursor: grabbing;
		color: var(--text);
		background: var(--surface-pressed);
	}

	.item-grip svg {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
	}

	.item-main {
		flex: 1;
		min-width: 0;
	}

	/* ───── Koszyk ───── */
	.basket {
		background: transparent;
		box-shadow: none;
		border: 1.5px dashed var(--border-strong);
	}

	.basket :global(.row) {
		background: transparent;
	}

	.basket li + li {
		border-top: 1px solid var(--border);
	}

	.basket-header {
		padding: 0.35rem 0.5rem 0.35rem 0.6rem;
	}

	.basket-toggle {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-height: var(--tap);
		border: 0;
		background: none;
		font-size: 0.82rem;
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
		cursor: pointer;
	}

	.clear {
		min-height: 38px;
		padding: 0 0.9rem;
		border: 0;
		border-radius: 99px;
		background: var(--danger-soft);
		color: var(--danger);
		font-size: 0.88rem;
		font-weight: 700;
		cursor: pointer;
	}

	/* ───── Pusty stan ───── */
	.empty {
		padding: 3.5rem 1rem 2rem;
		text-align: center;
	}

	.empty-art {
		display: grid;
		place-items: center;
		width: 96px;
		height: 96px;
		margin: 0 auto 1rem;
		border-radius: 32px;
		background: var(--surface);
		box-shadow: var(--shadow-sm);
		font-size: 3rem;
	}

	.empty h2 {
		margin: 0 0 0.35rem;
		font-size: 1.3rem;
		font-weight: 800;
	}

	.empty p {
		margin: 0;
		color: var(--text-muted);
	}

	.examples {
		display: flex;
		justify-content: center;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-top: 0.75rem !important;
	}

	.examples span {
		padding: 0.3rem 0.75rem;
		border-radius: 99px;
		background: var(--surface);
		box-shadow: var(--shadow-sm);
		color: var(--text);
		font-size: 0.9rem;
		font-weight: 600;
	}

	.templates-cta {
		margin-top: 1.1rem;
		min-height: 44px;
		padding: 0 1.1rem;
		border: 0;
		border-radius: 99px;
		background: var(--accent);
		color: var(--accent-contrast);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	@media (prefers-reduced-motion: reduce) {
		.fill,
		.chevron {
			transition: none;
		}
	}
</style>
