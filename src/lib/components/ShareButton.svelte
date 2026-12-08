<script lang="ts">
	let {
		onclick,
		disabled = false
	}: {
		onclick: () => void;
		disabled?: boolean;
	} = $props();
</script>

<button type="button" aria-label="Udostępnij listę" title="Udostępnij listę" {disabled} {onclick}>
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" />
		<path d="M12 3v12" />
		<path d="M7.5 7.5L12 3l4.5 4.5" />
	</svg>
</button>

<style>
	button {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: 50%;
		background: var(--chip);
		color: var(--text-muted);
		cursor: pointer;
		transition:
			background 0.2s,
			color 0.2s,
			opacity 0.15s;
	}

	button:disabled {
		opacity: 0.35;
		cursor: default;
	}

	svg {
		width: 22px;
		height: 22px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
