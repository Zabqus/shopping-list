<script lang="ts">
	import { LIST_TEMPLATES, type ListTemplate } from '#lib/templates.js';
	import BottomSheet from './BottomSheet.svelte';

	let {
		open = $bindable(false),
		onapply
	}: {
		open?: boolean;
		onapply: (template: ListTemplate) => void;
	} = $props();

	function pick(template: ListTemplate) {
		onapply(template);
		open = false;
	}
</script>

<BottomSheet bind:open title="Szablony">
	<p class="hint">Dodaj zestaw produktów do tej listy jednym tapnięciem.</p>
	<ul>
		{#each LIST_TEMPLATES as template (template.id)}
			<li>
				<button type="button" onclick={() => pick(template)}>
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

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.45rem;
	}

	button {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		width: 100%;
		min-height: 68px;
		padding: 0.65rem 0.85rem;
		border: 0;
		border-radius: 16px;
		background: var(--bg);
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	button:active {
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

	.chevron {
		flex: none;
		width: 20px;
		height: 20px;
		fill: none;
		stroke: var(--text-muted);
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
