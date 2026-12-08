<script lang="ts">
	let { onclick }: { onclick: () => void } = $props();
</script>

<button type="button" aria-label="Szablony list" title="Szablony" {onclick}>
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M8 6h12M8 12h12M8 18h12" />
		<path d="M4 6h.01M4 12h.01M4 18h.01" />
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
	}

	svg {
		width: 22px;
		height: 22px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
