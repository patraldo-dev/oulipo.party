<!-- src/lib/components/WritingClock.svelte
     The writing clock, on the sheet of a game that is written. Off until the
     player chooses a length, and remembered for that game in this browser.
     On, the sheet is covered while ten is counted down, with the stimulus left
     in view above; then the clock runs in the sheet's own line and is called
     out in its last five seconds; when it runs out the sheet stops taking
     text. What happens then is the page's: a game that sends its piece there
     and then sends what there is (`onexpire`), and one that goes on to pick
     words from the piece keeps it as it stands. The times are the server's
     (src/lib/server/clock.js), so a page that comes back finds the clock
     where it was.

     The clock of a whole room is the same line under another name: given
     `room` — the room's clock as the server keeps it on the round — it is
     asked of no one and taken off by no button but the page's, and the
     player's own clock is not shown. -->
<script>
    import { onDestroy, onMount, untrack } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import { post } from '#lib/api.js';
    import { countWords } from '#lib/oulipo/engine.js';
    import { CLOCK, clockLeft, clockPhase, clockReadout } from '#lib/oulipo/clock-rules.js';
    import { ring } from '#lib/sound.js';
    import { sheetOpened } from '#lib/announce.js';

    /** What became of a piece the clock sent: sent; nothing to send; there, but not a piece's length; refused for another reason, which the page says. */
    /** @typedef {'sent' | 'nothing' | 'length' | 'error'} Outcome */

    /**
     * `game`, `code` and `step` say which game and which round, as the game's
     * own endpoints do. `roundKey` is the page's name for its round: when it
     * changes, or when `active` turns true, the round's clock is asked for.
     * `active` is true while the sheet is open for writing. `writing` is the
     * piece as it stands. `sheet` is the sheet under this line: what is given
     * the pen when the count is over.
     * `mode` is 'send' (the clock's end sends the piece through `onexpire`)
     * or 'pick' (the piece stands, and the page goes on from it).
     * `on` is bound true while the round is under the clock; `blocked`, while
     * the sheet must not take text.
     *
     * `room` is the clock of the whole room, as the room's page is given it
     * (null while the room has lit none). Passed, it is the clock of this
     * line: nobody is asked for it, and only `onremove` puts it out, which
     * `canRemove` allows. `serverNow` is the server's own now when the room's
     * clock was read. `cover` — false for a reading, whose texts are to stay
     * in view — says whether the count is laid over the sheet.
     * @type {{
     *   game: string,
     *   roundKey?: string,
     *   code?: string,
     *   step?: number,
     *   active?: boolean,
     *   writing?: string,
     *   sheet?: HTMLElement | null,
     *   minWords?: number,
     *   maxWords?: number,
     *   mode?: 'send' | 'pick',
     *   onexpire?: () => Promise<Outcome>,
     *   on?: boolean,
     *   blocked?: boolean,
     *   running?: boolean,
     *   room?: { minutes: number, startsAt: number, endsAt: number, stoppedBy?: string | null } | null,
     *   serverNow?: number,
     *   canRemove?: boolean,
     *   onremove?: () => void,
     *   cover?: boolean
     * }}
     */
    let {
        game,
        roundKey = '',
        code = '',
        step = 0,
        active = false,
        writing = '',
        sheet = null,
        minWords = 0,
        maxWords = 0,
        mode = 'send',
        onexpire = () => Promise.resolve(/** @type {Outcome} */ ('sent')),
        on = $bindable(false),
        blocked = $bindable(false),
        // True the instant the sheet opens under the clock, and until the clock is out or off: a page need not wait for its next ask to know the clock runs.
        running = $bindable(false),
        room = undefined,
        serverNow = 0,
        canRemove = false,
        onremove = () => {},
        cover = true
    } = $props();

    /** The length chosen for this game in this browser: 0 for none. */
    let choice = $state(0);
    /** True once that choice has been read. */
    let ready = $state(false);    /** '' while no clock is open; then 'count', 'run', 'low' or 'out'. */
    let phase = $state('');
    let minutes = $state(0);
    let startsAt = $state(0);
    let endsAt = $state(0);
    /** The server's now, less the browser's, when the clock was read. */
    let offset = $state(0);
    /** Whole seconds left on the clock. */
    let left = $state(0);
    /** An i18n key: what became of the round when the clock let go of it. */
    let note = $state('');
    /** What is said aloud, once, for a reader of the page: the last seconds, and the end. */
    let spoken = $state('');
    /** This line itself: the count is laid from under it down. */
    let line = $state(/** @type {HTMLElement | null} */ (null));
    /** Where the count is laid, from the top of the window down. */
    let veilTop = $state(0);
    /** What ask for the round's clock is the one to go by: any earlier one is left. */
    let asking = 0;
    /** The round whose clock this line holds. Kept plain: no effect is to read it. */
    let held = '';

    /**
     * The round whose clock ran out with nothing to send for it. That round
     * goes on without the clock, and the select says so; the length stays
     * chosen for the game, and the next round opens under it.
     */
    let letGoOf = $state('');
    const goesWithout = $derived(roundKey !== '' && letGoOf === roundKey);

    const keep = () => `oulipo.party:clock:${game}`;

    onMount(() => {
        try {
            choice = Number(window.localStorage.getItem(keep())) || 0;
        } catch {
            choice = 0;
        }
        ready = true;
    });

    /**
     * Where the count is laid: from under this line down, and never so low
     * that its figure and its button would be off the window. It follows the
     * page under it, scrolled or resized.
     */
    function place() {
        const room = window.innerHeight;
        const under = line ? line.getBoundingClientRect().bottom + 6 : 0;
        veilTop = Math.max(0, Math.min(under, room - Math.min(340, room * 0.55)));
    }

    /**
     * Bring the count to the window as it starts: the line a little above the
     * middle, the stimulus above it, the figure below.
     */
    function bring() {
        if (!line) return;
        const top = line.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({ top: Math.max(0, top - window.innerHeight * 0.4) });
        place();
    }

    /** What is said for the page's reader, in words it reads aloud. @param {string} text */
    function speak(text) {
        spoken = text;
    }

    /** The clock as the server keeps it, taken as it stands. @param {{ minutes: number, startsAt: number, endsAt: number }} clock @param {number} serverNow */
    function adopt(clock, serverNow) {
        minutes = clock.minutes;
        startsAt = clock.startsAt;
        endsAt = clock.endsAt;
        offset = serverNow - Date.now();
        held = roundKey;
        on = true;
        tick();
    }

    /** Read the clock against the server's time, and go where it stands. */
    function tick() {
        if (!on) return;
        const now = Date.now() + offset;
        const where = clockPhase({ startsAt, endsAt }, now);
        left = clockLeft({ startsAt, endsAt }, now);
        if (where !== phase) enter(where);
    }

    /** @param {'count' | 'run' | 'low' | 'out'} where */
    function enter(where) {
        const before = phase;
        phase = where;
        running = where === 'run' || where === 'low';
        if (where === 'count') {
            // A reading keeps its texts in view, and its picks open, through the count.
            blocked = cover;
            return;
        }
        if (where === 'run' || where === 'low') {
            blocked = false;
            // The sheet opens under the pen, and says so aloud once in its life; where a veil was over it, a wave goes down the page.
            if (before === 'count') {
                ring('open');
                if (cover) sheetOpened();
                const box = sheet?.querySelector('textarea');
                if (box) box.focus();
            }
            if (where === 'low') speak(fill($t('clock.low'), { n: CLOCK.warnSeconds }));
            return;
        }
        left = 0;
        blocked = true;
        // The end is called out and rung only for a clock this page watched run. One found already run out — a page that came back, a card that drew again — is acted on in silence.
        if (before !== '') {
            speak($t('clock.out'));
            // A clock stopped by a hand is heard as that, and not as one that ran out.
            ring(room?.stoppedBy ? 'stop' : 'end');
        }
        void expire();
    }

    /** No clock for the round any more: the sheet takes text again. */
    function off() {
        asking++;
        phase = '';
        on = false;
        running = false;
        blocked = false;
    }

    /**
     * Ask for the round's clock, and open one if it has none. A round keeps
     * the clock it has, so a page that came back finds it where it was.
     */
    async function begin() {
        const mine = ++asking;
        note = '';
        const query = new URLSearchParams({ game });
        if (code) query.set('code', code);
        if (step) query.set('step', String(step));
        const seen = await post(`/api/clock?${query}`);
        if (mine !== asking) return;
        let clock = seen.ok ? (seen.payload?.clock ?? null) : null;
        let serverNow = seen.ok ? Number(seen.payload?.serverNow) : 0;
        if (!clock) {
            const opened = await post('/api/clock', { game, code: code || undefined, step: step || undefined, minutes: choice });
            if (mine !== asking) return;
            clock = opened.ok ? (opened.payload?.clock ?? null) : null;
            serverNow = opened.ok ? Number(opened.payload?.serverNow) : 0;
        }
        if (!clock || !Number.isFinite(serverNow)) {
            // The clock cannot be had: the round goes on without one, and the choice is not kept.
            choice = 0;
            keepChoice(0);
            note = 'clock.failed';
            return;
        }
        adopt(clock, serverNow);
    }

    // The round's clock is asked for when a sheet opens under a chosen length,
    // and for each new round after it. A round already under its clock is left
    // alone: a page that keeps asking how a room stands draws this line again
    // each time it does, and that is not to ask for the clock again — nor take
    // back what the clock said when it ran out.
    $effect(() => {
        if (room !== undefined || !ready || !active || !roundKey || choice === 0 || goesWithout) return;
        untrack(() => {
            if (on && held === roundKey) return;
            void begin();
        });
    });

    // The room's clock is taken as the page is given it. A page that keeps asking how a room stands passes a new one each time, and only its times matter: the clock is not begun again, and what it said when it ran out stays said.
    $effect(() => {
        if (room === undefined) return;
        const given = room;
        const read = serverNow;
        if (given === null) {
            if (on) off();
            return;
        }
        untrack(() => {
            if (on && startsAt === given.startsAt) {
                // The same clock, read again: its end is taken with the server's now, and nothing else moves.
                minutes = given.minutes;
                endsAt = given.endsAt;
                offset = read - Date.now();
                tick();
                return;
            }
            note = '';
            adopt(given, read || Date.now());
        });
    });

    // While the clock is open it is read four times a second, and whenever the
    // page is shown again: the reading comes from the clock's own times, so a
    // slow or hidden tab loses no time.
    $effect(() => {
        if (!on) return;
        untrack(tick);
        const timer = window.setInterval(tick, 250);
        document.addEventListener('visibilitychange', tick);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', tick);
        };
    });

    // The count is brought to the window as it starts, laid from under this
    // line down, and follows the page.
    $effect(() => {
        if (phase !== 'count' || !cover) return;
        bring();
        window.addEventListener('scroll', place, { passive: true });
        window.addEventListener('resize', place);
        return () => {
            window.removeEventListener('scroll', place);
            window.removeEventListener('resize', place);
        };
    });

    /** What the clock's leaving of the piece came to. */
    async function expire() {
        if (mode === 'pick') {
            // The piece stands as it is; the page goes on from it. An empty sheet is no piece: nothing is sent, and the round goes on without the clock.
            if (!writing.trim()) return room === undefined ? letGo('clock.empty') : void (note = 'clock.room_empty');
            note = 'clock.out_pick';
            return;
        }
        const outcome = await onexpire();
        // The room's clock is not this sheet's to take off: a piece it could not send is said here, and the sheet stays as the clock left it.
        if (room !== undefined) {
            if (outcome === 'nothing') return void (note = 'clock.room_empty');
            if (outcome === 'length') return void (note = countWords(writing.trim()) === 1 ? 'clock.room_unfit_one' : 'clock.room_unfit');
            return;
        }
        if (outcome === 'nothing') return letGo('clock.empty');
        if (outcome === 'length') return letGo(countWords(writing.trim()) === 1 ? 'clock.unfit_one' : 'clock.unfit');
        // Sent: the page has closed the sheet. Refused for another reason: the page says which, the sheet stays as the clock left it, and sending can be tried again.
    }

    /**
     * The clock ran the round out and there is nothing to send for it: the
     * clock is taken off, and the round goes on without it.
     * @param {string} key
     */
    async function letGo(key) {
        note = key;
        letGoOf = roundKey;
        off();
        await post('/api/clock/drop', { game, code: code || undefined, step: step || undefined });
    }

    /** @param {number} n */
    function keepChoice(n) {
        try {
            if (n) window.localStorage.setItem(keep(), String(n));
            else window.localStorage.removeItem(keep());
        } catch {
            // A browser that refuses storage keeps the choice for this visit only.
        }
    }

    /** @param {Event} event */
    function chose(event) {
        const n = Number(/** @type {HTMLSelectElement} */ (event.currentTarget).value) || 0;
        choice = n;
        keepChoice(n);
        letGoOf = '';
        note = '';
    }

    /** Take the clock off the round. The piece stays; the rules of the game are the usual ones from here. */
    function remove() {
        note = '';
        off();
        // The room's clock is put out by the page, which asks the room: it is no player's choice to keep.
        if (room !== undefined) return onremove();
        choice = 0;
        keepChoice(0);
        void post('/api/clock/drop', { game, code: code || undefined, step: step || undefined });
    }

    onDestroy(off);

    /** The count is laid over the page itself, wherever in it this line sits: moved to the body, and taken out with it. @param {HTMLElement} node */
    function portal(node) {
        document.body.appendChild(node);
        return {
            destroy: () => {
                node.remove();
            }
        };
    }
</script>

{#if ready}
    <div class="writing-clock" bind:this={line}>
        {#if room !== undefined}
            <!-- The room's clock: no length to choose, the room chose; and nothing takes it off but whoever may, while the count goes. -->
            {#if on}
                <span class="pick" title={$t('clock.room_hint')}>{fill($t('clock.room_line'), { n: minutes })}</span>
            {/if}
        {:else}
            <label class="pick" title={$t('clock.hint')}>
                <span>{$t('clock.label')}</span>
                <select value={phase ? minutes : goesWithout ? 0 : choice} disabled={phase !== ''} onchange={chose}>
                    <option value={0}>{$t('clock.off')}</option>
                    {#each CLOCK.minutes as n (n)}
                        <option value={n}>{fill($t('clock.minutes'), { n })}</option>
                    {/each}
                </select>
            </label>
        {/if}
        <!-- While the count goes, the veil is the clock's face, and has the button. A reading has no veil: its line counts, and the texts stay in view. -->
        {#if phase && (phase !== 'count' || !cover)}
            <p class="face" class:low={phase === 'low'} class:out={phase === 'out'} role="timer" aria-live="off">{clockReadout(left)}</p>
            {#if room === undefined || canRemove}
                <button class="text-link" type="button" onclick={remove}>{$t(room === undefined ? 'clock.remove' : 'clock.room_remove')}</button>
            {/if}
        {/if}
        {#if note}
            <span class="note" aria-live="polite">{fill($t(note), { n: countWords(writing.trim()), min: minWords, max: maxWords })}</span>
        {/if}
    </div>
    <p class="spoken" aria-live="assertive">{spoken}</p>
    {#if phase === 'count' && cover}
        <div class="veil" style="top: {veilTop}px" use:portal>
            <p class="kicker">{fill($t('clock.starts_in'), { n: minutes })}</p>
            <p class="count" aria-hidden="true">{left}</p>
            {#if room === undefined || canRemove}
                <button class="btn-secondary small" type="button" onclick={remove}>{$t(room === undefined ? 'clock.remove' : 'clock.room_remove')}</button>
            {/if}
        </div>
    {/if}
{/if}

<style>
    .writing-clock {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.35rem 0.9rem;
        margin: 0 0 0.7rem;
        font-size: 0.86rem;
        color: var(--text-muted);
    }
    .pick {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        font-weight: 600;
    }
    .pick select {
        font: inherit;
        font-weight: 600;
        color: var(--text-dim);
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 0.2rem 0.35rem;
        cursor: pointer;
    }
    .pick select:disabled {
        opacity: 0.75;
        cursor: default;
    }
    /* Read from the server's times and not counted, in figures that stand still; the last seconds are called out in coral, and larger — with room kept beside the figures for them to grow into. */
    .face {
        margin: 0 0.85rem 0 0;
        font-family: var(--font-heading);
        font-size: 1.3rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        color: var(--text);
        transition: transform 0.2s, color 0.2s;
    }
    .face.low {
        color: var(--miss);
        transform: scale(1.35);
        transform-origin: left center;
    }
    .face.out {
        color: var(--miss);
    }
    .note {
        flex-basis: 100%;
        font-weight: 600;
        color: var(--text-dim);
    }
    /* The count: over the sheet and all below it, the stimulus above left in view. */
    .veil {
        position: fixed;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 40;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.5rem;
        padding: clamp(0.75rem, 6vh, 3.5rem) 1rem 2rem;
        animation: clock-in 0.25s ease-out;
    }
    .veil::before {
        content: '';
        position: absolute;
        inset: 0;
        background: var(--bg);
    }
    .veil > * {
        position: relative;
    }
    .kicker {
        margin: 0;
        font-size: 0.95rem;
        font-weight: 600;
        color: var(--text-dim);
        text-align: center;
    }
    .count {
        margin: 0;
        font-family: var(--font-display);
        font-size: clamp(5rem, 19vh, 9rem);
        font-weight: 900;
        line-height: 1;
        letter-spacing: -0.04em;
        font-variant-numeric: tabular-nums;
        color: var(--text);
    }
    @keyframes clock-in {
        from {
            opacity: 0;
        }
        to {
            opacity: 1;
        }
    }
    /* Said for the page's reader alone. */
    .spoken {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        padding: 0;
        overflow: hidden;
        clip: rect(0 0 0 0);
        clip-path: inset(50%);
        white-space: nowrap;
        border: 0;
    }
    @media (prefers-reduced-motion: reduce) {
        .veil {
            animation: none;
        }
        .face {
            transition: none;
        }
    }
</style>
