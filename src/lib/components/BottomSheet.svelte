<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		open = $bindable(false),
		title,
		children
	}: { open?: boolean; title?: string; children: Snippet } = $props();

	let dialog: HTMLDialogElement;
	let dragY = $state(0);
	let dragging = $state(false);

	let mode: 'idle' | 'pending' | 'drag' = 'idle';
	let startY = 0;
	let pointerId = -1;

	const DISMISS = 110;

	$effect(() => {
		if (open && !dialog.open) {
			dragY = 0;
			dialog.showModal();
		} else if (!open && dialog.open) dialog.close();
	});

	function close() {
		open = false;
		dragY = 0;
		dragging = false;
		mode = 'idle';
	}

	function onpointerdown(e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		// Tylko od góry panelu / uchwytu — scroll treści nie zamyka.
		const target = e.target as HTMLElement;
		if (!target.closest('.handle') && !target.closest('.sheet-head')) return;
		startY = e.clientY;
		pointerId = e.pointerId;
		mode = 'pending';
	}

	function onpointermove(e: PointerEvent) {
		if (e.pointerId !== pointerId || mode === 'idle') return;
		const dy = e.clientY - startY;

		if (mode === 'pending') {
			if (dy > 8) {
				mode = 'drag';
				dragging = true;
				(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
			} else if (dy < -8) {
				mode = 'idle';
			}
			return;
		}

		dragY = Math.max(0, dy);
	}

	function onpointerup(e: PointerEvent) {
		if (e.pointerId !== pointerId) return;
		const shouldClose = mode === 'drag' && dragY >= DISMISS;
		mode = 'idle';
		pointerId = -1;
		dragging = false;
		if (shouldClose) {
			navigator.vibrate?.(10);
			close();
			return;
		}
		dragY = 0;
	}

	function onpointercancel() {
		mode = 'idle';
		pointerId = -1;
		dragging = false;
		dragY = 0;
	}
</script>

<dialog
	bind:this={dialog}
	class="sheet"
	aria-label={title}
	onclose={() => (open = false)}
	onclick={(e) => e.target === dialog && close()}
>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="panel"
		class:dragging
		style:transform={dragY ? `translateY(${dragY}px)` : undefined}
		{onpointerdown}
		{onpointermove}
		{onpointerup}
		{onpointercancel}
	>
		<!-- Fokus na uchwycie, nie na pierwszym polu — inaczej na telefonie od razu wyskakuje klawiatura. -->
		<!-- svelte-ignore a11y_autofocus -->
		<div class="handle" tabindex="-1" autofocus aria-hidden="true"></div>
		{#if title}
			<div class="sheet-head">
				<h2>{title}</h2>
			</div>
		{/if}
		{@render children()}
	</div>
</dialog>

<style>
	.sheet {
		width: 100%;
		max-width: 560px;
		max-height: calc(100dvh - 2rem);
		margin: auto auto 0;
		padding: 0;
		border: 0;
		border-radius: 24px 24px 0 0;
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-lg);
		overscroll-behavior: contain;
	}

	.sheet[open] {
		animation: up 0.28s cubic-bezier(0.2, 0.9, 0.3, 1);
	}

	.sheet::backdrop {
		background: rgb(10 12 16 / 0.5);
		backdrop-filter: blur(2px);
	}

	.sheet[open]::backdrop {
		animation: fade 0.2s ease-out;
	}

	.panel {
		padding: 0.5rem 1.25rem calc(1.25rem + env(safe-area-inset-bottom));
		touch-action: pan-y;
		transition: transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
	}

	.panel.dragging {
		transition: none;
	}

	.handle {
		width: 40px;
		height: 5px;
		margin: 0 auto 0.75rem;
		border-radius: 99px;
		background: var(--border-strong);
		outline: none;
		touch-action: none;
	}

	.sheet-head {
		touch-action: none;
	}

	h2 {
		margin: 0 0 1rem;
		font-size: 1.25rem;
		font-weight: 750;
		letter-spacing: -0.01em;
	}

	@keyframes up {
		from {
			transform: translateY(100%);
		}
	}

	@keyframes fade {
		from {
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sheet[open],
		.sheet[open]::backdrop,
		.panel {
			animation: none;
			transition: none;
		}
	}
</style>
