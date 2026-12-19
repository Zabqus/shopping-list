<script lang="ts">
	import { api, ApiError } from '#lib/api.js';
	import { LIST_TEMPLATES, type ListTemplate } from '#lib/templates.js';
	import type { SavedTemplate } from '#lib/types.js';
	import BottomSheet from './BottomSheet.svelte';

	let {
		open = $bindable(false),
		onapply,
		currentItems,
		defaultName,
		revision = 0,
		onnotice
	}: {
		open?: boolean;
		onapply: (template: { name: string; items: string[] }) => void;
		currentItems: string[];
		defaultName: string;
		revision?: number;
		onnotice: (message: string, kind?: 'error' | 'info') => void;
	} = $props();

	let custom = $state<SavedTemplate[]>([]);
	let name = $state('');
	let saving = $state(false);

	$effect(() => {
		if (!open) return;
		name = defaultName;
		void revision;
		void api
			.templates()
			.then((list) => {
				custom = list;
			})
			.catch(() => {
				custom = [];
			});
	});

	function pick(template: { name: string; items: string[] }) {
		onapply(template);
		open = false;
	}

	async function save() {
		const trimmed = name.trim();
		if (!trimmed || currentItems.length === 0) return;
		const exists = custom.some((t) => t.name.localeCompare(trimmed, 'pl', { sensitivity: 'base' }) === 0);
		if (exists && !confirm(`Nadpisać szablon „${trimmed}” produktami z tej listy?`)) return;

		saving = true;
		try {
			const saved = await api.saveTemplate(trimmed, currentItems);
			custom = await api.templates();
			onnotice(exists ? `Zaktualizowano szablon „${saved.name}”` : `Zapisano szablon „${saved.name}”`);
		} catch (err) {
			onnotice(err instanceof ApiError ? err.message : 'Nie udało się zapisać szablonu', 'error');
		} finally {
			saving = false;
		}
	}

	async function remove(template: SavedTemplate) {
		if (!confirm(`Usunąć szablon „${template.name}”?`)) return;
		try {
			await api.deleteTemplate(template.id);
			custom = custom.filter((t) => t.id !== template.id);
			onnotice(`Usunięto szablon „${template.name}”`);
		} catch (err) {
			onnotice(err instanceof ApiError ? err.message : 'Nie udało się usunąć szablonu', 'error');
		}
	}

	const builtin = LIST_TEMPLATES as ListTemplate[];

	function countLabel(n: number) {
		if (n === 1) return '1 produkt';
		const mod10 = n % 10;
		const mod100 = n % 100;
		const few = mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14);
		return `${n} ${few ? 'produkty' : 'produktów'}`;
	}
</script>

<BottomSheet bind:open title="Szablony">
	<p class="hint">Dodaj zestaw produktów do tej listy jednym tapnięciem.</p>

	<form
		class="save"
		onsubmit={(e) => {
			e.preventDefault();
			void save();
		}}
	>
		<input
			bind:value={name}
			maxlength="60"
			placeholder="Nazwa, np. Nasze cotygodniowe"
			aria-label="Nazwa szablonu"
			disabled={currentItems.length === 0}
		/>
		<button type="submit" disabled={saving || !name.trim() || currentItems.length === 0}>
			Zapisz tę listę
		</button>
	</form>
	{#if currentItems.length === 0}
		<p class="hint">Pusta lista — najpierw dodaj produkty, potem zapisz szablon.</p>
	{/if}

	{#if custom.length > 0}
		<h3>Twoje</h3>
		<ul>
			{#each custom as template (template.id)}
				<li>
					<button type="button" class="pick" onclick={() => pick(template)}>
						<span class="icon" aria-hidden="true">{template.icon ?? '📝'}</span>
						<span class="text">
							<span class="name">{template.name}</span>
							<span class="desc">{countLabel(template.items.length)}</span>
						</span>
					</button>
					<button
						type="button"
						class="del"
						aria-label="Usuń szablon {template.name}"
						onclick={() => remove(template)}
					>
						<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13" /></svg>
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	<h3>Gotowe</h3>
	<ul>
		{#each builtin as template (template.id)}
			<li>
				<button type="button" class="pick wide" onclick={() => pick(template)}>
					<span class="icon" aria-hidden="true">{template.icon}</span>
					<span class="text">
						<span class="name">{template.name}</span>
						<span class="desc">{template.description} · {template.items.length} produktów</span>
					</span>
					<svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
				</button>
			</li>
		{/each}
	</ul>
</BottomSheet>

<style>
	.hint {
		margin: -0.25rem 0 0.85rem;
		font-size: 0.9rem;
		color: var(--text-muted);
	}

	h3 {
		margin: 0.9rem 0 0.45rem;
		font-size: 0.82rem;
		font-weight: 750;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.save {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.45rem;
		margin-bottom: 0.35rem;
	}

	.save input {
		min-height: 48px;
		padding: 0 0.85rem;
		border: 2px solid var(--border);
		border-radius: 14px;
		background: var(--bg);
		color: inherit;
		font: inherit;
	}

	.save button {
		min-height: 48px;
		padding: 0 0.9rem;
		border: 0;
		border-radius: 14px;
		background: var(--accent);
		color: var(--accent-contrast);
		font: inherit;
		font-weight: 750;
		cursor: pointer;
		white-space: nowrap;
	}

	.save button:disabled {
		opacity: 0.45;
		cursor: default;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.45rem;
	}

	li {
		display: flex;
		align-items: stretch;
		border-radius: 16px;
		background: var(--bg);
	}

	.pick {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		flex: 1;
		min-width: 0;
		min-height: 68px;
		padding: 0.65rem 0.85rem;
		border: 0;
		border-radius: 16px;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.pick.wide {
		width: 100%;
		background: var(--bg);
	}

	.pick:active,
	.del:active {
		background: var(--surface-pressed);
	}

	.icon {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 14px;
		background: var(--surface);
		font-size: 1.4rem;
	}

	.text {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 0.1rem;
	}

	.name {
		font-weight: 750;
	}

	.desc {
		font-size: 0.85rem;
		color: var(--text-muted);
	}

	.chevron,
	.del svg {
		flex: none;
		width: 20px;
		height: 20px;
		fill: none;
		stroke: var(--text-muted);
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.del {
		width: 52px;
		border: 0;
		background: none;
		display: grid;
		place-items: center;
		cursor: pointer;
		border-radius: 0 16px 16px 0;
	}

	.del svg {
		stroke: var(--danger);
	}
</style>
