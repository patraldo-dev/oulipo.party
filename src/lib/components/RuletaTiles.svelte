<!-- src/lib/components/RuletaTiles.svelte
     The phrase of Ruleta as tiles: a small square card a letter, which turns
     over to show the letter once it is asked for; a narrow one an apostrophe
     or a hyphen, as it stands; and the words wrap as a line does. The cards a
     move brought to light turn one after another — the letter asked for, in
     every place it has, or the whole phrase when it is set out whole, as a
     result comes: then a guess may stand first, and every page turns the
     cards at the same pace, from the moment the round ended. The phrase is for
     the eye: the page names it.
-->
<script>
    import { folded } from '#lib/oulipo/ruleta-rules.js';
    import { REVEAL } from '#lib/oulipo/ruleta-reveal.js';

    /**
     * @type {{
     *   words: string[],
     *   longest: number,
     *   label?: string,
     *   whole?: boolean,
     *   fresh?: string,
     *   deal?: boolean,
     *   after?: number,
     *   skip?: number,
     *   class?: string
     * }}
     */
    let { words, longest, label = '', whole = false, fresh = '', deal = false, after = 0, skip = 0, class: klass = '' } = $props();
    // `words`: the phrase, a string a word — a letter not yet asked for is a line.
    // `longest`: the longest word of the phrase; the cards are sized to it.
    // `label`: what the phrase is called, for the ear.
    // `whole`: the phrase stands whole, as on a result — at the left, and tighter.
    // `fresh`: the letter the last move brought to light, whose cards turn one after another; '*' for the whole phrase; '' when none did.
    // `deal`: the cards are set out now, as a result comes, and each turns as it is laid.
    // `after`: with `deal`, the laying begins this long from now, in milliseconds — a guess stands first.
    // `skip`: with `deal`, this much of the reveal is over already, counted from where `after` begins it — on a page that learned of the end late, the cards whose turn is over stand open and still.

    /** A character of a word that is no letter: an apostrophe or a hyphen, shown as it stands — and never a letter still hidden, which is a line. @param {string} ch */
    const isMark = (ch) => ch !== '_' && !/\p{L}/u.test(ch);

    /** The cards in the order they read, each with its place among those that turn now, for the stagger. */
    const rows = $derived.by(() => {
        let at = 0;
        return words.map((word) =>
            [...word].map((ch) => {
                const mark = isMark(ch);
                const open = mark || ch !== '_';
                const turning = !mark && open && (deal || (fresh !== '' && (fresh === '*' || (folded(ch)[0] ?? '') === fresh)));
                const due = turning ? (deal ? after + at++ * REVEAL.stepMs - skip : at++ * (fresh === '*' ? 45 : 110)) : 0;
                // A card whose turn is over already stands open, and turns nothing.
                return { ch, mark, open, ofNow: turning && due >= 0, wait: Math.max(0, due) };
            })
        );
    });
</script>

<p class="ruleta-words {klass}" class:whole class:deal style="--ruleta-longest: {longest}" aria-label={label || undefined}>
    {#each rows as row, wi (wi)}
        <span class="ruleta-word" aria-hidden="true">
            {#each row as one, ci (ci)}
                {#if one.mark}
                    <i class="ruleta-tile mark open">{one.ch}</i>
                {:else}
                    <span class="ruleta-tile" class:open={one.open} class:of-now={one.ofNow} style="--wait: {one.wait}ms">
                        <span class="ruleta-face ruleta-back"></span>
                        <span class="ruleta-face ruleta-front">{one.ch === '_' ? '' : one.ch.toUpperCase()}</span>
                    </span>
                {/if}
            {/each}
        </span>
    {/each}
</p>
