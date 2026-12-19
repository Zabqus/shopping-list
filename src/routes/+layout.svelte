<script lang="ts">
	import { onMount } from 'svelte';
	import { initMember } from '#lib/member.svelte.js';
	import { initTheme } from '#lib/theme.svelte.js';
	import '../app.css';

	let { children } = $props();

	onMount(() => {
		initTheme();
		initMember();
	});
</script>

{@render children()}

