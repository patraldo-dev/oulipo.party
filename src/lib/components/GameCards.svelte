<!-- src/lib/components/GameCards.svelte
     The games as a row of cards, across the top of every page, in one standing
     order that never changes: Smuggle, the Sneakle it is practice for, Vanish,
     then the three still being worked on, Duel, Siege and Basta. The page's own
     game stays where it stands in that order, a little larger than the others and
     breathing a soft light of its colour, as the card a carousel has stopped
     at. A game still being worked on sits quieter in the row and is marked
     Beta, and can be played all the same.

     A row too long to show all its cards at once (on a phone, and wherever
     more games than fit join) scrolls sideways, and keeps the page's own game
     in the middle of what is seen.

     A card's second line says what is going on in that game when something
     is, and what the game is when nothing is. A phone shows only the first:
     there a card is its icon and its name, and a line only when it has news. -->
<script>
    import { t } from '#lib/i18n/index.js';
    import GameIcon from './GameIcon.svelte';

    /** @typedef {'smuggle' | 'sneak' | 'vanish' | 'duel' | 'siege' | 'basta'} Game */

    /**
     * `active` is the game whose page this is. `status` holds, for each game,
     * the line that says what is going on there (the front page works these
     * out); a game with no entry shows what it is. `landing` is the moment
     * something arrives in the page's own card: it blooms once before
     * settling to its breathing.
     * @type {{
     *   active: Game,
     *   status?: Partial<Record<Game, string>>,
     *   landing?: boolean
     * }}
     */
    let { active, status = {}, landing = false } = $props();

    /** The games in one standing order, the same on every page. (A member's own order may come later.) */
    const GAMES = /** @type {{ id: Game, href: string, title: string, short: string }[]} */ ([
        { id: 'smuggle', href: '/', title: 'smuggle.title', short: 'hub.smuggle_short' },
        { id: 'sneak', href: '/sneakle', title: 'hub.sneak_title', short: 'hub.sneak_short' },
        { id: 'vanish', href: '/vanish', title: 'hub.vanish_title', short: 'hub.vanish_short' },
        { id: 'duel', href: '/duel', title: 'duel.title', short: 'hub.duel_short' },
        { id: 'siege', href: '/siege', title: 'hub.siege_title', short: 'hub.siege_short' },
        { id: 'basta', href: '/basta', title: 'hub.basta_title', short: 'hub.basta_short' }
    ]);

    /** The games still being worked on: quieter in the row, marked so, and playable. */
    const BETA = new Set(/** @type {Game[]} */ (['duel', 'siege', 'basta']));

    /**
     * Put a row too long to show all its cards at once in the place it rests:
     * the page's own game in the middle of what is seen, with room before the
     * first card and after the last so that they can be in the middle as
     * well. A row that fits is left as it is.
     *
     * It stands on its own, with nothing from this file, because the page
     * carries it as a script of its own (below): it runs while the browser is
     * still reading the page, so that a phone shows the row where it rests
     * from the first paint, instead of showing its beginning and jumping.
     * @param {HTMLElement} row
     */
    function placeRow(row) {
        // Shown from the moment it is placed: the stylesheet keeps a row that
        // has not been placed yet unseen, and this holds whether it is placed
        // here the first time or again by the page's script.
        row.classList.add('placed');
        const mine = /** @type {HTMLElement | null} */ (row.querySelector('.quiet-game.active'));
        if (!mine) return;

        row.classList.remove('carries');
        row.style.removeProperty('--lead');
        row.scrollLeft = 0;
        if (row.scrollWidth <= row.clientWidth + 1) return;

        row.classList.add('carries');
        const style = getComputedStyle(row);
        const side = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        const half = mine.offsetWidth / 2 + (parseFloat(style.columnGap) || 0);
        row.style.setProperty('--lead', `${Math.max(0, (row.clientWidth - side) / 2 - half)}px`);
        const port = row.getBoundingClientRect();
        const card = mine.getBoundingClientRect();
        // The card's middle, counted from the edge the row scrolls from.
        const middle = card.left - port.left + row.scrollLeft + card.width / 2;
        row.scrollLeft = middle - port.width / 2;
    }

    /**
     * The row is placed again when the active game changes, when the row's
     * width changes, or when fonts settle (the first placing was measured
     * before they had).
     * @param {HTMLElement} node
     * @param {Game} current
     */
    function carousel(node, current) {
        /** True for as long as the row is in the page. */
        let alive = true;
        let lastKey = '';
        let activeId = current;

        const place = (force = false) => {
            const mine = /** @type {HTMLElement | null} */ (node.querySelector('.quiet-game.active'));
            if (!mine) return;
            const key = `${activeId}:${node.clientWidth}:${mine.offsetWidth}`;
            if (!force && key === lastKey) return;
            lastKey = key;
            placeRow(node);
        };

        place(true);
        const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place(false));
        watcher?.observe(node);
        for (const card of node.querySelectorAll('.quiet-game')) watcher?.observe(card);
        document.fonts?.ready.then(() => {
            if (alive) place(true);
        });
        return {
            /** @param {Game} next */
            update(next) {
                activeId = next;
                window.requestAnimationFrame(() => {
                    if (alive) place(true);
                });
            },
            destroy() {
                alive = false;
                watcher?.disconnect();
            }
        };
    }
</script>

<!-- No heading over the row: everything on the site is a game, so the cards
     simply stand there. The nav keeps its name for those who hear the page. -->
<div class="other-games">
    <nav class="other-row" style="--cards: {GAMES.length}" use:carousel={active} aria-label={$t('hub.title')}>
        {#each GAMES as game (game.id)}
            {@const mine = game.id === active}
            {@const beta = BETA.has(game.id)}
            <a
                class="quiet-game {game.id}"
                class:active={mine}
                class:beta
                class:landing={mine && landing}
                href={game.href}
                aria-current={mine ? 'page' : undefined}
            >
                <GameIcon icon={game.id} size={24} />
                <span class="quiet-meta">
                    <strong>
                        <span class="name">{$t(game.title)}</span>
                        {#if beta}<i class="tag-beta">{$t('hub.beta')}</i>{/if}
                    </strong>
                    <small class:idle={!status[game.id]}>{status[game.id] || $t(game.short)}</small>
                </span>
            </a>
        {/each}
    </nav>
    <!-- The same placing, as a script the page carries right after the row: it
         runs while the page is being read, before anything is painted. (It runs
         once; the page's script places the row again and leaves it where it
         is.) Until it has, the stylesheet keeps the row unseen; without
         scripts, the row is shown as it is. -->
    {@html `<script>(${placeRow.toString()})(document.currentScript.parentElement.querySelector('.other-row'));</script><noscript><style>.other-row:not(.placed) { visibility: visible; }</style></noscript>`}
</div>
