<script lang="ts">
	import { api, ApiError } from '#lib/api.js';
	import type { Purchase, PurchaseStat } from '#lib/types.js';
	import BottomSheet from './BottomSheet.svelte';

	let {
		open = $bindable(false),
		onimported,
		onnotice
	}: {
		open?: boolean;
		onimported: () => void;
		onnotice: (message: string, kind?: 'error' | 'info') => void;
	} = $props();

	let purchases = $state<Purchase[]>([]);
	let stats = $state<PurchaseStat[]>([]);
	let loading = $state(false);
	let busy = $state(false);
	let fileInput: HTMLInputElement;

	$effect(() => {
		if (!open) return;
		loading = true;
		void api
			.history()
			.then((data) => {
				purchases = data.purchases;
				stats = data.stats;
			})
			.catch(() => {
				purchases = [];
				stats = [];
			})
			.finally(() => {
				loading = false;
			});
	});

	function formatWhen(iso: string): string {
		const raw = iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
		const d = new Date(raw);
		if (!Number.isFinite(d.getTime())) return iso;
		return d.toLocaleString('pl-PL', {
			day: 'numeric',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function formatQty(p: Purchase): string {
		if (p.quantity == null) return '';
		return p.unit ? `${p.quantity} ${p.unit}` : String(p.quantity);
	}

	function formatInterval(days: number): string {
		if (days < 1.5) return 'co dzień';
		const rounded = Math.round(days);
		if (Math.abs(days - rounded) < 0.15) {
			return rounded === 1 ? 'co 1 dzień' : `co ${rounded} dni`;
		}
		return `co ~${days.toString().replace('.', ',')} dnia`;
	}

	async function doExport() {
		busy = true;
		try {
			const data = await api.exportData();
			const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			const stamp = new Date().toISOString().slice(0, 10);
			a.href = url;
			a.download = `zakupy-${stamp}.json`;
			a.click();
			URL.revokeObjectURL(url);
			onnotice('Wyeksportowano dane');
		} catch (err) {
			onnotice(err instanceof ApiError ? err.message : 'Eksport nie powiódł się', 'error');
		} finally {
			busy = false;
		}
	}

	function pickImport() {
		fileInput?.click();
	}

	async function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;

		if (
			!confirm(
				'Import zastąpi WSZYSTKIE obecne listy, produkty i historię danymi z pliku. Kontynuować?'
			)
		) {
			return;
		}

		busy = true;
		try {
			const text = await file.text();
			const data = JSON.parse(text);
			const result = await api.importData(data);
			onnotice(
				`Zaimportowano: ${result.lists} list, ${result.items} produktów, ${result.purchases} zakupów`
			);
			open = false;
			onimported();
		} catch (err) {
			const message =
				err instanceof ApiError
					? err.message
					: err instanceof SyntaxError
						? 'Plik nie jest poprawnym JSON'
						: 'Import nie powiódł się';
			onnotice(message, 'error');
		} finally {
			busy = false;
		}
	}
</script>

<BottomSheet bind:open title="Dane i historia">
	<section class="block">
		<h3>Kopia zapasowa</h3>
		<p class="hint">Eksport do pliku JSON albo przywrócenie z wcześniej zapisanego.</p>
		<div class="actions">
			<button type="button" class="btn" disabled={busy} onclick={doExport}>Eksportuj JSON</button>
			<button type="button" class="btn secondary" disabled={busy} onclick={pickImport}>
				Importuj JSON
			</button>
		</div>
		<input
			bind:this={fileInput}
			type="file"
			accept="application/json,.json"
			hidden
			onchange={onFile}
		/>
	</section>

	<section class="block">
		<h3>Statystyki</h3>
		{#if loading}
			<p class="hint">Ładowanie…</p>
		{:else if stats.length === 0}
			<p class="hint">Jeszcze brak zakupów. Pojawią się po „Wyczyść” w koszyku.</p>
		{:else}
			{#if stats.every((s) => s.avg_days == null)}
				<p class="hint">Po 2+ zakupach tego samego produktu zobaczysz odstępy („co N dni”).</p>
			{/if}
			<ul class="stats">
				{#each stats.slice(0, 10) as s (s.name)}
					<li>
						<span class="stat-name">{s.name}</span>
						<span class="stat-meta">
							{#if s.avg_days != null}
								{formatInterval(s.avg_days)} · {s.buy_count}×
							{:else}
								{s.buy_count}×
							{/if}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="block">
		<h3>Ostatnie zakupy</h3>
		{#if loading}
			<p class="hint">Ładowanie…</p>
		{:else if purchases.length === 0}
			<p class="hint">Historia jest pusta.</p>
		{:else}
			<ul class="purchases">
				{#each purchases.slice(0, 40) as p (p.id)}
					<li>
						<span class="p-name">
							{p.name}
							{#if formatQty(p)}
								<span class="qty">{formatQty(p)}</span>
							{/if}
							{#if p.purchased_by}
								<span class="qty">{p.purchased_by}</span>
							{/if}
						</span>
						<span class="when">{formatWhen(p.purchased_at)}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</BottomSheet>

<style>
	.block {
		margin-bottom: 1.25rem;
	}

	.block:last-child {
		margin-bottom: 0;
	}

	h3 {
		margin: 0 0 0.35rem;
		font-size: 1rem;
		font-weight: 750;
	}

	.hint {
		margin: 0 0 0.75rem;
		font-size: 0.88rem;
		color: var(--text-muted);
	}

	.actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}

	.btn {
		height: 48px;
		border: 0;
		border-radius: 14px;
		background: var(--accent);
		color: var(--accent-contrast);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.btn.secondary {
		background: var(--chip);
		color: var(--text);
	}

	.btn:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.stats,
	.purchases {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.35rem;
		max-height: 40dvh;
		overflow: auto;
	}

	.stats li,
	.purchases li {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.55rem 0.75rem;
		border-radius: 12px;
		background: var(--bg);
	}

	.stat-name,
	.p-name {
		font-weight: 650;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.stat-meta,
	.when {
		flex: none;
		font-size: 0.82rem;
		color: var(--text-muted);
	}

	.qty {
		margin-left: 0.35rem;
		font-weight: 500;
		color: var(--text-muted);
	}
</style>
