<!-- src/lib/components/Toaster.svelte
     What the page says for a moment, at its foot: drawn from the one list
     in toasts.js, to which any part of the site may add. Three stand at
     most. Nothing here takes a touch, and nothing blocks the page. -->
<script>
    import { toasts } from '#lib/toasts.js';
</script>

<div class="toaster" aria-live="polite">
    {#each $toasts as one (one.id)}
        <div class="toast {one.kind}" class:leaving={one.leaving} role="status">{one.text}</div>
    {/each}
</div>

<style>
    /* At the foot of the page, under the clock's veil and over everything else; on a phone, above the chat's tab. */
    .toaster {
        position: fixed;
        left: 0;
        right: 0;
        bottom: calc(1rem + env(safe-area-inset-bottom, 0px));
        z-index: 60;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.5rem;
        padding: 0 1rem;
        pointer-events: none;
    }
    .toast {
        max-width: min(34rem, 100%);
        padding: 0.6rem 1.15rem 0.65rem;
        border-radius: 999px;
        background: var(--contrast-bg);
        color: var(--contrast-text);
        font-size: 0.95rem;
        font-weight: 600;
        line-height: 1.3;
        text-align: center;
        box-shadow: 0 0.35rem 1.1rem rgba(0, 0, 0, 0.16);
        animation: toast-in 0.26s ease-out;
    }
    .toast.good {
        background: #b5e0d5;
        color: #121212;
    }
    .toast.bad {
        background: #f0a198;
        color: #121212;
    }
    .toast.gold {
        background: #f7da21;
        color: #121212;
    }
    /* It leaves in the time toasts.js gives it (LEAVE_MS, 240 ms). */
    .toast.leaving {
        animation: toast-out 0.24s ease-in forwards;
    }
    @keyframes toast-in {
        from {
            opacity: 0;
            transform: translateY(0.9rem);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }
    @keyframes toast-out {
        to {
            opacity: 0;
            transform: translateY(0.4rem);
        }
    }
    @media (max-width: 600px) {
        .toaster {
            bottom: calc(5.25rem + env(safe-area-inset-bottom, 0px));
        }
    }
    /* While the chat of a room is open, its panel stands at the foot of the page: a toast goes above it. */
    @media (max-width: 1200px) {
        :global(html.chat-open) .toaster {
            bottom: calc(min(58vh, 30rem) + 5.6rem + env(safe-area-inset-bottom, 0px));
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .toast,
        .toast.leaving {
            animation-duration: 0.01s;
        }
    }
</style>
