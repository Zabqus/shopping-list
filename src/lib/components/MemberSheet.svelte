<script lang="ts">
	import { api } from '#lib/api.js';
	import { MEMBER_NAME_MAX, normalizeMemberName } from '#lib/member.js';
	import { member, setMember, skipMemberPrompt } from '#lib/member.svelte.js';
	import type { Member } from '#lib/types.js';
	import BottomSheet from './BottomSheet.svelte';

	let {
		open = $bindable(false),
		onpicked
	}: {
		open?: boolean;
		onpicked?: (name: string | null) => void;
	} = $props();

	let known = $state<Member[]>([]);
	let custom = $state('');
	let loading = $state(false);

	$effect(() => {
		if (!open) return;
		custom = member.name ?? '';
		loading = true;
		void api
			.members()
			.then((list) => {
				known = list;
			})
			.catch(() => {
				known = [];
			})
			.finally(() => {
				loading = false;
			});
	});

	async function pick(name: string) {
		const n = normalizeMemberName(name);
		if (!n) return;
		setMember(n);
		try {
			known = await api.rememberMember(n);
		} catch {
			// Imię i tak jest na urządzeniu; serwer dowie się przy następnej zmianie.
		}
		open = false;
		onpicked?.(n);
	}

	function skip() {
		skipMemberPrompt();
		open = false;
		onpicked?.(member.name);
	}

	function clear() {
		setMember(null);
		open = false;
		onpicked?.(null);
	}
</script>

<BottomSheet bind:open title="Kim jesteś?">
	<p class="hint">Imię zostaje na tym telefonie. Przy produktach będzie widać, kto je dodał i odhaczył.</p>

	{#if loading}
		<p class="hint">Ładowanie…</p>
	{:else if known.length > 0}
		<div class="chips" role="listbox" aria-label="Znani domownicy">
			{#each known as person (person.name)}
				<button
					type="button"
					class:selected={member.name === person.name}
					onclick={() => pick(person.name)}>{person.name}</button
				>
			{/each}
		</div>
	{/if}

	<form
		class="custom"
		onsubmit={(e) => {
			e.preventDefault();
			void pick(custom);
		}}
	>
		<input
			bind:value={custom}
			maxlength={MEMBER_NAME_MAX}
			placeholder="Twoje imię"
			aria-label="Twoje imię"
			autocomplete="nickname"
		/>
		<button type="submit" class="save" disabled={!normalizeMemberName(custom)}>To ja</button>
	</form>

	<div class="foot">
		{#if member.name}
			<button type="button" class="ghost" onclick={clear}>Wyczyść imię</button>
		{:else}
			<button type="button" class="ghost" onclick={skip}>Później</button>
		{/if}
	</div>
</BottomSheet>

<style>
	.hint {
		margin: -0.25rem 0 0.85rem;
		font-size: 0.9rem;
		color: var(--text-muted);
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.45rem;
		margin-bottom: 0.9rem;
	}

	.chips button {
		min-height: 44px;
		padding: 0.4rem 0.9rem;
		border: 0;
		border-radius: 99px;
		background: var(--chip);
		color: inherit;
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.chips button.selected {
		background: var(--accent-soft);
		color: var(--accent);
		box-shadow: inset 0 0 0 2px var(--accent);
	}

	.custom {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.5rem;
	}

	input {
		min-height: 50px;
		padding: 0 0.9rem;
		border: 2px solid var(--border);
		border-radius: 14px;
		background: var(--bg);
		color: inherit;
		font: inherit;
	}

	.save {
		min-width: 88px;
		border: 0;
		border-radius: 14px;
		background: var(--accent);
		color: var(--accent-contrast);
		font: inherit;
		font-weight: 750;
		cursor: pointer;
	}

	.save:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.foot {
		margin-top: 0.85rem;
	}

	.ghost {
		width: 100%;
		height: 44px;
		border: 0;
		border-radius: 14px;
		background: none;
		color: var(--text-muted);
		font: inherit;
		font-weight: 650;
		cursor: pointer;
	}
</style>
