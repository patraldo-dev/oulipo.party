<!-- src/lib/components/GameCards.svelte
     The games as a row of cards, across the top of every page, in one standing
     order that never changes: Smuggle, the Sneakle it is practice for, Vanish,
     then the six still being worked on, Duel, Siege, Basta, Snowball, Miroir and Ruleta. The
     row is a
     carousel (Carousel.svelte): too long to show all its cards at once, it
     rests at its start — with nothing left blank before the first card — and
     moves one card at a time by its arrows or by a hand, unless the page's own
     game would be cut at the start: then it rests just far enough along for
     that game to be seen whole.

     The page's own game stays where it stands in that order, a little larger
     than the others and breathing a soft light of its colour, as the card a
     carousel has stopped at. A game still being worked on sits quieter in the
     row and is marked Beta, and can be played all the same.

     A card's second line says what is going on in that game when something
     is, and what the game is when nothing is. A phone shows only the first:
     there a card is its icon and its name, and a line only when it has news. -->
<script>
    import { t } from '#lib/i18n/index.js';
    import { restTrack } from '#lib/carousel.js';
    import Carousel from './Carousel.svelte';
    import GameIcon from './GameIcon.svelte';

    /** @typedef {'smuggle' | 'sneak' | 'vanish' | 'duel' | 'siege' | 'basta' | 'snowball' | 'miroir' | 'ruleta'} Game */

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
        { id: 'basta', href: '/basta', title: 'hub.basta_title', short: 'hub.basta_short' },
        { id: 'snowball', href: '/snowball', title: 'hub.snowball_title', short: 'hub.snowball_short' },
        { id: 'miroir', href: '/miroir', title: 'hub.miroir_title', short: 'hub.miroir_short' },
        { id: 'ruleta', href: '/ruleta', title: 'hub.ruleta_title', short: 'hub.ruleta_short' }
    ]);

    /** The games still being worked on: quieter in the row, marked so, and playable. */
    const BETA = new Set(/** @type {Game[]} */ (['duel', 'siege', 'basta', 'snowball', 'miroir', 'ruleta']));

    /** The cards whose name and Beta mark ask for more room than a column holds. */
    const WIDE = new Set(/** @type {Game[]} */ (['snowball', 'miroir', 'ruleta']));

    /** One column per card, each as wide as a card can be read in — and wider where its name asks for it. */
    const COLUMNS = GAMES.map((game) => (WIDE.has(game.id) ? '10rem' : '8.25rem')).join(' ');
</script>

<!-- No heading over the row: everything on the site is a game, so the cards
     simply stand there. The nav keeps its name for those who hear the page. -->
<div class="other-games">
    <Carousel active=".quiet-game.active" item=".quiet-game">
        <nav class="other-row" style="--columns: {COLUMNS}" aria-label={$t('hub.title')}>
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
             once; the carousel places the row again and leaves it where it is.)
             Until it has, the stylesheet keeps the row unseen; without scripts, the
             row is shown as it is. -->
        {@html `<script>(${restTrack.toString()})(document.currentScript.parentElement, '.quiet-game.active');</script><noscript><style>.carousel-track:not(.placed) { visibility: visible; }</style></noscript>`}
    </Carousel>
</div>
