<!-- src/lib/components/GameBar.svelte
     The line at the top of a game's page, where a row of small cards stood
     until 2026-12-23: the way back to the page of games; the page's own game
     as a small mark, which says where one is on the game's own page and leads
     to it from one of its rooms; and a touch that opens the games in a menu
     without leaving the page.

     The menu closes by a touch outside it, on the veil that lies over the page
     while it is open; by Escape — which gives the focus back to the touch that
     opened it —; and by choosing a game. -->
<script>
    import { tick } from 'svelte';
    import { t } from '#lib/i18n/index.js';
    import { page } from '$app/state';
    import GameIcon from './GameIcon.svelte';
    import GameList from './GameList.svelte';
    import { BETA, GAMES } from '#lib/games.js';

    /**
     * `game` is the page's own game. `landing` is the moment the ink lands in
     * its mark, on Smuggle's page.
     * @type {{ game: import('#lib/games.js').Game, landing?: boolean }}
     */
    let { game, landing = false } = $props();

    const own = $derived(GAMES.find((one) => one.id === game) ?? GAMES[0]);
    /** True on the game's own page: the mark says where one is and leads nowhere. From one of its rooms it leads to the game. */
    const here = $derived(page.url.pathname === own.href);

    let open = $state(false);
    /** The line itself, and in it the touch that opens the menu. @type {HTMLElement | null} */
    let bar = $state(null);
    /** @type {HTMLButtonElement | null} */
    let switcher = $state(null);
    /** @type {HTMLElement | null} */
    let menu = $state(null);

    /** Open the menu, and carry the focus to the game of this page, where the eye already is. */
    async function show() {
        open = true;
        await tick();
        /** @type {HTMLElement | null | undefined} */
        const first = menu?.querySelector('a');
        first?.focus();
    }

    /** Close the menu; the touch that opened it takes the focus back unless one went elsewhere. @param {boolean} [giveBack] */
    function hide(giveBack = true) {
        open = false;
        if (giveBack) switcher?.focus();
    }

    /** A touch outside the line closes the menu, and is not held back from what it touched. @param {PointerEvent} event */
    function outside(event) {
        if (open && bar && event.target instanceof Node && !bar.contains(event.target)) hide(false);
    }

    /** @param {KeyboardEvent} event */
    function key(event) {
        if (!open || event.key !== 'Escape') return;
        event.preventDefault();
        hide();
    }
</script>

<svelte:window onpointerdown={outside} onkeydown={key} />

{#if open}
    <!-- Over the page and under the games: a touch there closes them. On a telephone, where the games cover the page, it shades the page. -->
    <div class="game-menu-veil" aria-hidden="true"></div>
{/if}

<div class="game-bar {game}" class:open bind:this={bar}>
    <a class="bar-back" href="/">
        <span aria-hidden="true">‹</span>
        {$t('hub.title')}
    </a>
    {#if here}
        <span class="bar-here" class:landing aria-current="page">
            <GameIcon icon={game} size={20} />
            <span class="bar-name">{$t(own.title)}</span>
            {#if BETA.has(game)}<i class="bar-beta">{$t('hub.beta')}</i>{/if}
        </span>
    {:else}
        <a class="bar-here" class:landing href={own.href}>
            <GameIcon icon={game} size={20} />
            <span class="bar-name">{$t(own.title)}</span>
            {#if BETA.has(game)}<i class="bar-beta">{$t('hub.beta')}</i>{/if}
        </a>
    {/if}
    <button
        class="bar-switch"
        type="button"
        bind:this={switcher}
        onclick={() => (open ? hide() : show())}
        aria-expanded={open}
        aria-controls="game-menu"
        aria-label={$t('hub.switch')}
    >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="1" y="1" width="6" height="6" rx="1.4" fill="currentColor" />
            <rect x="9" y="1" width="6" height="6" rx="1.4" fill="currentColor" />
            <rect x="1" y="9" width="6" height="6" rx="1.4" fill="currentColor" />
            <rect x="9" y="9" width="6" height="6" rx="1.4" fill="currentColor" />
        </svg>
        <span class="bar-switch-word">{$t('hub.switch_short')}</span>
        <svg class="chev" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
            <path d="M2 4.2 6 8.2 10 4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" />
        </svg>
    </button>

    {#if open}
        <div class="game-menu" id="game-menu" bind:this={menu}>
            <GameList compact current={game} />
        </div>
    {/if}
</div>

<style>
    /* One line: the way back, the page's game, and the touch that opens the games, in the game's colour. */
    .game-bar {
        --tint: var(--duel);
        position: relative;
        display: flex;
        align-items: center;
        gap: 0.7rem;
        margin: 0 0 1.6rem;
        padding-bottom: 0.7rem;
        border-bottom: 1px solid var(--border);
    }
    /* Open, the line and its games stand over the veil. */
    .game-bar.open {
        z-index: 9;
    }
    .game-bar.smuggle {
        --tint: var(--smuggle);
    }
    .game-bar.sneak {
        --tint: var(--sneak);
    }
    .game-bar.vanish {
        --tint: var(--vanish);
    }
    .game-bar.siege {
        --tint: var(--siege);
    }
    .game-bar.basta {
        --tint: var(--basta);
    }
    .game-bar.snowball {
        --tint: var(--snowball);
    }
    .game-bar.miroir {
        --tint: var(--miroir);
    }
    .game-bar.ruleta {
        --tint: var(--ruleta);
    }
    .game-bar.customs {
        --tint: var(--customs);
    }
    .bar-back {
        flex: none;
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        padding: 0.35rem 0.65rem 0.35rem 0.4rem;
        border-radius: 999px;
        font-family: var(--font-body);
        font-weight: 700;
        font-size: 0.9rem;
        color: var(--text);
        text-decoration: none;
        transition: background 0.15s;
    }
    .bar-back:hover,
    .bar-back:focus-visible {
        background: var(--surface-raised);
    }
    .bar-back:focus-visible,
    .bar-here:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 2px;
    }
    /* The page's game: its tile, its name, the mark of a game still being worked on. Never wider than the line allows: a name is cut short rather than the line. */
    .bar-here {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        min-width: 0;
        max-width: 56%;
        padding: 0.2rem 0.6rem 0.2rem 0.3rem;
        border-radius: 999px;
        border: 1px solid color-mix(in srgb, var(--tint) 45%, transparent);
        background: color-mix(in srgb, var(--tint) 12%, var(--surface));
        color: var(--text);
        font-family: var(--font-heading);
        font-weight: 800;
        font-size: 0.93rem;
        text-decoration: none;
    }
    a.bar-here:hover {
        background: color-mix(in srgb, var(--tint) 22%, var(--surface));
    }
    .bar-name {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .bar-beta {
        flex: none;
        font-style: normal;
        font-size: 0.54rem;
        font-weight: 800;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        line-height: 1;
        padding: 0.16rem 0.3rem;
        border-radius: 999px;
        border: 1px solid var(--border);
        background: var(--surface);
        color: var(--text-muted);
    }
    /* The moment the ink lands in the mark: one bright bloom, and then it stands quiet. (The shape of the bloom is the site's own, in app.css.) */
    .bar-here.landing {
        animation: card-land 0.9s ease-out;
    }
    .bar-switch {
        flex: none;
        margin-left: auto;
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.4rem 0.75rem;
        border-radius: 999px;
        border: 1px solid var(--border);
        background: var(--surface-raised);
        color: var(--text);
        font-family: var(--font-body);
        font-weight: 700;
        font-size: 0.88rem;
        cursor: pointer;
        transition:
            border-color 0.15s,
            background 0.15s;
    }
    .bar-switch:hover {
        border-color: var(--text-muted);
    }
    .bar-switch[aria-expanded='true'] {
        border-color: var(--accent);
        background: var(--accent-bg);
    }
    .bar-switch:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 2px;
    }
    .chev {
        transition: transform 0.15s;
    }
    .bar-switch[aria-expanded='true'] .chev {
        transform: rotate(180deg);
    }
    /* The games, opened under the line and over the page. */
    .game-menu {
        position: absolute;
        top: calc(100% + 0.5rem);
        left: 0;
        right: 0;
        z-index: 9;
        padding: 0.6rem;
        border: 1px solid var(--border);
        border-radius: 16px;
        background: var(--surface);
        box-shadow: 0 16px 40px rgba(20, 20, 18, 0.18);
    }
    /* The veil: the whole window, under the games. On a telephone the games stand one under another and cover the page: there the page is shaded behind them, and a touch on the shade closes them. */
    .game-menu-veil {
        position: fixed;
        inset: 0;
        z-index: 8;
        background: transparent;
    }
    @media (max-width: 620px) {
        .game-menu-veil {
            background: rgba(18, 18, 18, 0.28);
        }
    }
    /* On a telephone the line is narrow: the touch keeps its mark and its arrow, and says its word to those who hear. */
    @media (max-width: 480px) {
        .bar-switch-word {
            display: none;
        }
        .bar-switch {
            padding: 0.45rem 0.55rem;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .bar-back,
        .bar-switch,
        .chev {
            transition: none;
        }
    }
</style>
