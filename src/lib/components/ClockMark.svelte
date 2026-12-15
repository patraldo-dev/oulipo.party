<!-- src/lib/components/ClockMark.svelte
     The clock's small mark on a board's row: how long the round was given
     under it, and how much of it went by — nothing at all on a row that was
     not written under the clock. A row with several rounds under it (Vanish's
     steps, the Duel's exchanges) shows each, named by its place. -->
<script>
    import { fill, t } from '#lib/i18n/index.js';
    import { clockReadout } from '#lib/oulipo/clock-rules.js';

    /**
     * `marks` are the row's rounds under the clock, in order: each how long
     * it was given (`timedMinutes`) and how many seconds of it went by
     * (`clockSeconds`); a round without the clock has null there, and shows
     * nothing. `numbered` names each by its place: the round's own (`step`,
     * `exchange`), else the next in the list. `rounds` is another count
     * altogether — how many of the day's rounds went under the clock — as
     * Sneakle's board tells it.
     * @type {{
     *     marks?: { timedMinutes: number | null, clockSeconds: number | null, step?: number, exchange?: number }[],
     *     numbered?: boolean,
     *     rounds?: number
     * }}
     */
    let { marks = [], numbered = false, rounds = 0 } = $props();

    /** Only the rounds that were under the clock. */
    const kept = $derived(marks.filter((one) => one.timedMinutes != null));
    /** What the site says of a clock, for a pointer to linger on. @param {{ timedMinutes: number | null, clockSeconds: number | null }} one */
    const said = (one) => fill($t('clock.line'), { n: one.timedMinutes ?? 0, time: clockReadout(one.clockSeconds ?? 0) });
</script>

{#snippet glyph()}
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
        <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6" />
        <path d="M8 4.6V8l2.3 1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
{/snippet}

{#if rounds > 0}
    <span class="clock-mark">
        {@render glyph()}
        {fill($t(rounds === 1 ? 'clock.mark_rounds_one' : 'clock.mark_rounds'), { n: rounds })}
    </span>
{:else if kept.length}
    <span class="clock-mark">
        {@render glyph()}
        {#each kept as one, i (i)}
            <span class="one" title={said(one)}>
                {#if numbered}{`${one.step ?? one.exchange ?? i + 1} · `}{/if}{fill($t('clock.minutes'), { n: one.timedMinutes ?? 0 })} · {clockReadout(one.clockSeconds ?? 0)}
            </span>
        {/each}
    </span>
{/if}

<style>
    /* Under the name, in small even figures: a mark, not a score. */
    .clock-mark {
        display: flex;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 0 0.55rem;
        margin-top: 0.14rem;
        font-size: 0.78rem;
        font-weight: 600;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
        line-height: 1.3;
    }
    svg {
        flex: none;
        align-self: center;
    }
    /* On the member's own row, where the name is in the accent, the mark keeps a little more ink. */
    :global(.board li.mine) .clock-mark {
        color: var(--text-dim);
    }
</style>
