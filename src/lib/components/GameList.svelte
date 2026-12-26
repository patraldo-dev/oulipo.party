<!-- src/lib/components/GameList.svelte
     The games as cards: on the page of games (/) and in the menu a game's page
     opens (GameBar.svelte). Each card stands in its game's colour, with the
     icon, the whole name, what the game is and — in bold, as the day's line —
     what is going on in it today, or the date when nothing is. One standing
     order, the same everywhere. A game still being worked on is marked Beta,
     and can be played all the same.

     A card is as wide as the page gives it — three across on a desk, two on a
     tablet, one on a telephone —, so a name of any length stands whole. `compact`
     lays the same cards out as rows, for the menu: the icon, the name and a
     few words. -->
<script>
    import { t } from '#lib/i18n/index.js';
    import GameIcon from './GameIcon.svelte';
    import { BETA, GAMES } from '#lib/games.js';

    /**
     * `status` holds, for each game, the line that says what is going on there
     * today; a game with no entry shows `date`, the day as a card says it.
     * `current` is the game whose page is open, for the menu. `compact` lays
     * the cards out as rows.
     * @type {{ status?: Partial<Record<import('#lib/games.js').Game, string>>, date?: string, current?: string, compact?: boolean }}
     */
    let { status = {}, date = '', current = '', compact = false } = $props();
</script>

<nav class="games" class:compact aria-label={$t('hub.title')}>
    <ul>
        {#each GAMES as game (game.id)}
            {@const news = status[game.id] ?? ''}
            <li>
                <a class="game-card {game.id}" href={game.href} aria-current={current === game.id ? 'page' : undefined}>
                    <span class="card-top">
                        <GameIcon icon={game.id} size={compact ? 28 : 44} />
                        {#if BETA.has(game.id)}<i class="card-beta">{$t('hub.beta')}</i>{/if}
                    </span>
                    <span class="card-name">{$t(game.title)}</span>
                    <span class="card-what">{$t(compact ? game.short : game.tagline)}</span>
                    {#if !compact}
                        <span class="card-news" class:quiet={!news}>{news || date}</span>
                    {/if}
                </a>
            </li>
        {/each}
    </ul>
</nav>

<style>
    /* Ten cards in the standing order; a desk shows three across and the whole list at a glance. */
    .games ul {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0.85rem;
        margin: 0;
        padding: 0;
        list-style: none;
    }
    /* The tenth stands alone on the last row of a desk: in the middle of it, not at the edge. */
    .games:not(.compact) ul > li:last-child:nth-child(3n + 1) {
        grid-column: 2;
    }
    /* Each card in its game's colour: the soft ground the site gives that game, and its colour for the light. */
    .game-card {
        --card: var(--surface-raised);
        --tint: var(--duel);
        display: grid;
        align-content: start;
        gap: 0.4rem;
        min-height: 11.6rem;
        padding: 1.15rem 1.25rem 1.2rem;
        border-radius: var(--radius-lg);
        background: var(--card);
        color: var(--text);
        text-decoration: none;
        transition:
            transform 0.15s,
            box-shadow 0.15s;
    }
    .game-card:hover,
    .game-card:focus-visible {
        transform: translateY(-2px);
        box-shadow: 0 8px 22px color-mix(in srgb, var(--tint) 30%, transparent);
    }
    .game-card:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 2px;
    }
    .game-card.smuggle {
        --card: var(--mint-soft);
        --tint: var(--smuggle);
    }
    .game-card.sneak {
        --card: color-mix(in srgb, var(--lilac) 20%, var(--surface));
        --tint: var(--sneak);
    }
    .game-card.vanish {
        --card: var(--bee-soft);
        --tint: var(--vanish);
    }
    .game-card.duel {
        --card: var(--sky-soft);
        --tint: var(--duel);
    }
    .game-card.siege {
        --card: var(--coral-soft);
        --tint: var(--siege);
    }
    /* Basta has no soft ground of its own: its colour, a little of it, in the page's. */
    .game-card.basta {
        --card: color-mix(in srgb, var(--basta) 14%, var(--surface));
        --tint: var(--basta);
    }
    .game-card.snowball {
        --card: var(--snowball-soft);
        --tint: var(--snowball);
    }
    .game-card.miroir {
        --card: var(--miroir-soft);
        --tint: var(--miroir);
    }
    .game-card.ruleta {
        --card: var(--ruleta-soft);
        --tint: var(--ruleta);
    }
    .game-card.customs {
        --card: var(--customs-soft);
        --tint: var(--customs);
    }
    .card-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 0.5rem;
        margin-bottom: 0.55rem;
    }
    .card-name {
        font-family: var(--font-heading);
        font-weight: 800;
        font-size: 1.4rem;
        line-height: 1.12;
        letter-spacing: -0.02em;
    }
    /* What the game is, in the colour the page uses for a line that is read second, dark enough on every card. */
    .card-what {
        font-size: 0.96rem;
        line-height: 1.38;
        color: var(--text-dim);
    }
    /* The day's line: what is going on, with a dot of the game's colour before it; the date, without one, when nothing is. */
    .card-news {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        margin-top: 0.4rem;
        font-weight: 800;
        font-size: 0.95rem;
    }
    .card-news::before {
        content: '';
        flex: none;
        width: 0.5rem;
        height: 0.5rem;
        border-radius: 50%;
        background: var(--tint);
    }
    .card-news.quiet::before {
        content: none;
    }
    /* The mark of a game still being worked on. */
    .card-beta {
        flex: none;
        font-style: normal;
        font-size: 0.56rem;
        font-weight: 800;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        line-height: 1;
        padding: 0.18rem 0.34rem;
        border-radius: 999px;
        border: 1px solid var(--border);
        background: var(--surface);
        color: var(--text-muted);
    }

    /* The menu: rows, not cards — the icon, the name and a few words —, so that nine fit under a finger. */
    .compact ul {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.15rem;
    }
    .compact .game-card {
        grid-template-columns: auto minmax(0, 1fr);
        grid-template-areas:
            'icon name'
            'icon what';
        column-gap: 0.7rem;
        align-items: center;
        align-content: center;
        min-height: 0;
        padding: 0.55rem 0.7rem;
        border-radius: 12px;
        background: transparent;
    }
    .compact .game-card:hover,
    .compact .game-card:focus-visible {
        transform: none;
        box-shadow: none;
        background: var(--card);
    }
    /* The page's own game, where one is. */
    .compact .game-card[aria-current='page'] {
        background: var(--card);
        box-shadow: inset 3px 0 0 var(--tint);
    }
    .compact .card-top {
        display: contents;
    }
    .compact .card-name {
        grid-area: name;
        font-size: 1rem;
    }
    .compact .card-what {
        grid-area: what;
        font-size: 0.8rem;
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    /* The icon stands in both rows. Svelte scopes a rule to this component's own elements, and the icon is another's, so this one is global within the card. */
    .compact .game-card :global(svg) {
        grid-area: icon;
    }
    .compact .card-beta {
        grid-area: name;
        justify-self: end;
        align-self: center;
        margin-right: 0.1rem;
    }

    @media (max-width: 980px) {
        .games:not(.compact) ul {
            grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        /* Two across, ten cards fill their rows: the last takes its own place. */
        .games:not(.compact) ul > li:last-child:nth-child(3n + 1) {
            grid-column: auto;
        }
    }
    @media (max-width: 620px) {
        .games:not(.compact) ul {
            grid-template-columns: minmax(0, 1fr);
        }
        .compact ul {
            grid-template-columns: minmax(0, 1fr);
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .game-card {
            transition: none;
        }
        .game-card:hover,
        .game-card:focus-visible {
            transform: none;
        }
    }
</style>
