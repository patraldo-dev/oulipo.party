<!-- src/lib/components/GameCards.svelte
     The four games as a row of cards, across the top of every page: Smuggle,
     Duel, Siege and Sneakle. The page's own game stands first, at the
     left margin, and breathes a soft light of its colour; the others follow
     in a fixed order. On a phone the row scrolls sideways instead of wrapping.

     A card's second line says what is going on in that game when something
     is, and what the game is when nothing is. A phone shows only the first:
     there a card is its icon and its name, and a line only when it has news. -->
<script>
    import { t } from '#lib/i18n/index.js';
    import GameIcon from './GameIcon.svelte';

    /** @typedef {'smuggle' | 'duel' | 'siege' | 'sneak'} Game */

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

    /** The games in their standing order: each page starts the row at its own. */
    const GAMES = /** @type {{ id: Game, href: string, title: string, short: string }[]} */ ([
        { id: 'smuggle', href: '/', title: 'smuggle.title', short: 'hub.smuggle_short' },
        { id: 'duel', href: '/duel', title: 'duel.title', short: 'hub.duel_short' },
        { id: 'siege', href: '/siege', title: 'hub.siege_title', short: 'hub.siege_short' },
        { id: 'sneak', href: '/sneakle', title: 'hub.sneak_title', short: 'hub.sneak_short' }
    ]);

    /** The page's own game first, then the others in their standing order. */
    const ordered = $derived.by(() => {
        const at = GAMES.findIndex((one) => one.id === active);
        return [...GAMES.slice(at), ...GAMES.slice(0, at)];
    });
</script>

<!-- No heading over the row: everything on the site is a game, so the cards
     simply stand there. The nav keeps its name for those who hear the page. -->
<div class="other-games">
    <nav class="other-row" aria-label={$t('hub.title')}>
        {#each ordered as game (game.id)}
            {@const mine = game.id === active}
            <a
                class="quiet-game {game.id}"
                class:active={mine}
                class:landing={mine && landing}
                href={game.href}
                aria-current={mine ? 'page' : undefined}
            >
                <GameIcon icon={game.id} size={26} />
                <span class="quiet-meta">
                    <strong>{$t(game.title)}</strong>
                    <small class:idle={!status[game.id]}>{status[game.id] || $t(game.short)}</small>
                </span>
            </a>
        {/each}
    </nav>
</div>
