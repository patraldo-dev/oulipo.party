<!-- src/lib/components/HelpPopover.svelte
     The ? button in the upper menu bar. Opens an emerging floating card with
     the rules and gameplay for whichever game the reader is currently on
     (Smuggle on /, Duel on /duel, Siege on /siege, the room game on
     /sneakle, Basta and each of its variants under /basta, Snowball under
     /snowball, Miroir under /miroir, Ruleta under /ruleta and its rooms under
     /ruleta/sala, the Aduana under /customs). At the foot of the card, where the
     Worker holds the address reports go to, a box to report something
     (src/lib/report.svelte.js). Supports both
     gentle mouse hover on desktop and click-to-pin everywhere, with Escape
     and outside-click dismissal. -->
<script>
    import { page } from '$app/state';
    import { fill, t } from '#lib/i18n/index.js';
    import { BASTA, keyOf, namedVariant, secondsOf } from '#lib/oulipo/basta-rules.js';
    import { DUEL } from '#lib/oulipo/duel-rules.js';
    import { SMUGGLE } from '#lib/oulipo/smuggle-rules.js';
    import { CUSTOMS } from '#lib/oulipo/customs-rules.js';
    import { RULETA } from '#lib/oulipo/ruleta-rules.js';
    import { ROOM } from '#lib/oulipo/ruleta-room-rules.js';
    import { SNOWBALL } from '#lib/oulipo/snowball-rules.js';
    import { VANISH } from '#lib/oulipo/vanish-rules.js';
    import { REPORT } from '#lib/oulipo/report-rules.js';
    import { reportOther, reportable } from '#lib/report.svelte.js';

    let pinned = $state(false);
    let hovered = $state(false);
    /** What is written in the box that reports something. */
    let note = $state('');
    /** True while a report is on its way. */
    let sending = $state(false);
    /** Whether the card offers to report: only on a Worker that holds the address reports go to. */
    const tell = $derived(reportable());
    /** @type {HTMLElement | null} */
    let root = $state(null);
    /** @type {number | undefined} */
    let hideTimer;

    const open = $derived(pinned || hovered);

    /** Which game's rules to display, based on the active route. */
    const mode = $derived.by(() => {
        const path = page.url.pathname;
        if (path.startsWith('/duel')) return 'duel';
        if (path.startsWith('/siege')) return 'siege';
        if (path.startsWith('/sneakle')) return 'sneak';
        if (path.startsWith('/vanish')) return 'vanish';
        if (path.startsWith('/basta')) return 'basta';
        if (path.startsWith('/snowball')) return 'snowball';
        if (path.startsWith('/miroir')) return 'miroir';
        if (path.startsWith('/customs')) return 'customs';
        if (path.startsWith('/ruleta/sala')) return 'ruleta-room';
        if (path.startsWith('/ruleta')) return 'ruleta';
        return 'smuggle';
    });
    /** The variant of Basta whose page this is: /basta/sin-e is Sin E, and /basta the classic. Null on every other page. */
    const bastaVariant = $derived(mode === 'basta' ? namedVariant(page.url.pathname.slice('/basta/'.length)) : null);

    function clearTimer() {
        if (hideTimer !== undefined) {
            window.clearTimeout(hideTimer);
            hideTimer = undefined;
        }
    }

    function close() {
        clearTimer();
        pinned = false;
        hovered = false;
    }

    function toggle() {
        clearTimer();
        if (pinned) {
            pinned = false;
            hovered = false;
        } else {
            pinned = true;
        }
    }

    /** @param {PointerEvent} event */
    function onEnter(event) {
        if (event.pointerType !== 'mouse') return;
        clearTimer();
        hovered = true;
    }

    /** @param {PointerEvent} event */
    function onLeave(event) {
        if (event.pointerType !== 'mouse' || pinned) return;
        clearTimer();
        hideTimer = window.setTimeout(() => {
            hovered = false;
        }, 200);
    }

    /** @param {KeyboardEvent} event */
    function onKeydown(event) {
        if (event.key === 'Escape' && open) close();
    }

    /** @param {MouseEvent} event */
    function onWindowClick(event) {
        if (!open || !root) return;
        if (!root.contains(/** @type {Node} */ (event.target))) close();
    }

    /** Send what is written as a report; the page's foot says whether it went, and what went is cleared. @param {SubmitEvent & { currentTarget: EventTarget & HTMLFormElement }} event */
    async function sendReport(event) {
        event.preventDefault();
        if (sending || !note.trim()) return;
        // What goes is what stood in the box when it was sent: a note begun meanwhile is not taken with it.
        const sent = note;
        sending = true;
        try {
            if (await reportOther(sent) && note === sent) note = '';
        } finally {
            sending = false;
        }
    }

    // Navigating to another game closes a pinned card cleanly.
    $effect(() => {
        void page.url.pathname;
        close();
    });

    // While the card is open it stands above the chat of a room: the card lives
    // in the header's own layer, and on a telephone the chat's tab, fixed at
    // the foot, would cover the card's last touch (app.css, html.help-open).
    $effect(() => {
        document.documentElement.classList.toggle('help-open', open);
        return () => document.documentElement.classList.remove('help-open');
    });
</script>

<svelte:window onkeydown={onKeydown} onclick={onWindowClick} />

<div class="help-wrap" role="group" aria-label={$t('help.button')} bind:this={root} onpointerenter={onEnter} onpointerleave={onLeave}>
    <button
        class="chip help-btn"
        class:active={open}
        type="button"
        onclick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={$t('help.button')}
        title={$t('help.button')}
    >
        <span aria-hidden="true">?</span>
    </button>

    {#if open}
        <div class="help-panel glass-surface" role="dialog" aria-label={$t('help.button')} onfocusin={() => (pinned = true)}>
            <div class="help-head">
                <h2>
                    {#if mode === 'duel'}
                        {$t('duel.how_title')}
                    {:else if mode === 'siege'}
                        {$t('siege.how_title')}
                    {:else if mode === 'sneak'}
                        {$t('sneak.how_title')}
                    {:else if mode === 'vanish'}
                        {$t('vanish.how_title')}
                    {:else if mode === 'basta'}
                        {bastaVariant && bastaVariant.id !== 'classico'
                            ? fill($t('basta.how_variant'), { variant: $t(bastaVariant.name) })
                            : $t('basta.how_title')}
                    {:else if mode === 'snowball'}
                        {$t('snowball.how_title')}
                    {:else if mode === 'miroir'}
                        {$t('miroir.how_title')}
                    {:else if mode === 'customs'}
                        {$t('customs.how_title')}
                    {:else if mode === 'ruleta-room'}
                        {$t('ruleta.room_how_title')}
                    {:else if mode === 'ruleta'}
                        {$t('ruleta.how_title')}
                    {:else}
                        {$t('smuggle.how_title')}
                    {/if}
                </h2>
                <button class="help-close" type="button" onclick={close} aria-label={$t('help.close')}>×</button>
            </div>

            {#if mode === 'duel'}
                <p class="help-lead">{$t('duel.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('duel.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('duel.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{fill($t('duel.rule_3'), { n: DUEL.pinHits })}</p></li>
                </ol>
                <p class="help-note">{$t('duel.note')}</p>
            {:else if mode === 'siege'}
                <p class="help-lead">{$t('siege.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('siege.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('siege.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{$t('siege.rule_3')}</p></li>
                </ol>
                <p class="help-note">{$t('duel.note')}</p>
            {:else if mode === 'sneak'}
                <p class="help-lead">{$t('sneak.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('sneak.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('sneak.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{$t('sneak.rule_3')}</p></li>
                </ol>
                <p class="help-note">{$t('sneak.rule_note')}</p>
            {:else if mode === 'vanish'}
                <p class="help-lead">{$t('vanish.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('vanish.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{fill($t('vanish.rule_2'), { min: VANISH.minWords, max: VANISH.maxWords })}</p></li>
                    <li><span class="step s3">3</span><p>{$t('vanish.rule_3')}</p></li>
                </ol>
                <p class="help-note">{$t('vanish.rule_note')}</p>
            {:else if mode === 'snowball'}
                <p class="help-lead">{$t('snowball.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('snowball.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{fill($t('snowball.rule_2'), { a: SNOWBALL.medals[0], b: SNOWBALL.medals[1], c: SNOWBALL.medals[2], lines: SNOWBALL.mostLines })}</p></li>
                    <li><span class="step s3">3</span><p>{$t('snowball.rule_3')}</p></li>
                </ol>
                <p class="help-note">{$t('snowball.rule_note')}</p>
            {:else if mode === 'miroir'}
                <p class="help-lead">{$t('miroir.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('miroir.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('miroir.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{$t('miroir.rule_3')}</p></li>
                </ol>
                <p class="help-note">{$t('miroir.rule_note')}</p>
            {:else if mode === 'ruleta-room'}
                <p class="help-lead">{$t('ruleta.room_tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('ruleta.room_rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('ruleta.room_rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{fill($t('ruleta.room_rule_3'), { phrase: ROOM.phraseBonus, rule: ROOM.ruleBonus })}</p></li>
                </ol>
                <p class="help-note">{fill($t('ruleta.room_rule_note'), { limit: ROOM.roundsPerDay, turns: ROOM.turnSeconds })}</p>
            {:else if mode === 'customs'}
                <p class="help-lead">{$t('customs.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{fill($t('customs.rule_1'), { n: CUSTOMS.wordCount })}</p></li>
                    <li><span class="step s2">2</span><p>{fill($t('customs.rule_2'), { n: CUSTOMS.wordCount, hints: CUSTOMS.hints })}</p></li>
                    <li><span class="step s3">3</span><p>{$t('customs.rule_3')}</p></li>
                </ol>
                <p class="help-note">{$t('customs.rule_note')}</p>
            {:else if mode === 'ruleta'}
                <p class="help-lead">{$t('ruleta.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{fill($t('ruleta.rule_1'), { turns: RULETA.turns })}</p></li>
                    <li><span class="step s2">2</span><p>{$t('ruleta.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{fill($t('ruleta.rule_3'), { left: RULETA.goldLeft })}</p></li>
                </ol>
                <p class="help-note">{$t('ruleta.rule_note')}</p>
            {:else if mode === 'basta'}
                <p class="help-lead">{bastaVariant && bastaVariant.id !== 'classico' ? $t(bastaVariant.short ?? '') : $t('basta.tagline')}</p>
                <ol class="steps">
                    <li>
                        <span class="step s1">1</span>
                        <p>
                            {bastaVariant && bastaVariant.id !== 'classico'
                                ? fill($t(`basta.how_${keyOf(bastaVariant.id)}`), { seconds: secondsOf(bastaVariant) })
                                : fill($t('basta.rule_1'), { seconds: BASTA.seconds })}
                        </p>
                    </li>
                    <li><span class="step s2">2</span><p>{$t('basta.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{$t('basta.rule_3')}</p></li>
                </ol>
                <p class="help-note">{$t(bastaVariant && (bastaVariant.rule === 'end' || bastaVariant.rule === 'noLetter') ? `basta.rule_note_${keyOf(bastaVariant.id)}` : 'basta.rule_note')}</p>
            {:else}
                <p class="help-lead">{$t('smuggle.tagline')}</p>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{fill($t('smuggle.rule_1'), { n: SMUGGLE.wordCount })}</p></li>
                    <li>
                        <span class="step s2">2</span>
                        <p>{fill($t('smuggle.rule_2'), { min: SMUGGLE.minWords, max: SMUGGLE.maxWords })}</p>
                    </li>
                    <li><span class="step s3">3</span><p>{fill($t('smuggle.rule_3'), { n: SMUGGLE.wordCount })}</p></li>
                </ol>
                <p class="help-note">{$t('smuggle.rule_note')}</p>
            {/if}
            {#if tell}
                <form class="help-report" onsubmit={sendReport}>
                    <p class="help-note">{$t('report.help_line')}</p>
                    <textarea bind:value={note} rows="3" maxlength={REPORT.noteChars} placeholder={$t('report.placeholder')} aria-label={$t('report.help_title')}></textarea>
                    <button class="btn-secondary small" type="submit" disabled={sending || note.trim() === ''}>{$t('report.send')}</button>
                </form>
            {/if}
        </div>
    {/if}
</div>

<style>
    .help-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
    }
    .help-btn {
        font-family: var(--font-body);
        font-size: 0.92rem;
        font-weight: 800;
        width: 2rem;
        height: 2rem;
        padding: 0;
        border-radius: 999px;
        border: 1.5px solid var(--border);
        background: transparent;
        color: var(--text-muted);
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-left: 0.15rem;
        transition:
            color 0.15s,
            border-color 0.15s,
            background 0.15s;
    }
    .help-btn:hover,
    .help-btn.active {
        color: var(--text);
        border-color: var(--text);
        background: var(--surface-raised);
    }
    .help-btn:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 2px;
    }
    .help-panel {
        position: absolute;
        top: calc(100% + 0.6rem);
        right: 0;
        width: min(25rem, calc(100vw - 2rem));
        padding: 1.25rem 1.35rem;
        z-index: 40;
        box-shadow:
            0 4px 12px rgba(18, 18, 18, 0.08),
            0 18px 40px rgba(18, 18, 18, 0.14);
        animation: help-emerge 0.16s ease-out;
        text-align: left;
    }
    .help-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        margin-bottom: 0.45rem;
    }
    .help-head h2 {
        font-family: var(--font-heading);
        font-size: 1.05rem;
        font-weight: 800;
        letter-spacing: -0.015em;
        margin: 0;
        color: var(--text);
    }
    .help-close {
        border: none;
        background: transparent;
        color: var(--text-muted);
        font-size: 1.3rem;
        line-height: 1;
        width: 1.8rem;
        height: 1.8rem;
        border-radius: 8px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
    }
    .help-close:hover {
        background: var(--surface-raised);
        color: var(--text);
    }
    .help-lead {
        margin: 0 0 0.85rem;
        color: var(--text-dim);
        font-size: 0.92rem;
        line-height: 1.45;
    }
    .steps {
        list-style: none;
        padding: 0;
        margin: 0;
        display: grid;
        gap: 0.7rem;
    }
    .steps li {
        display: grid;
        grid-template-columns: 1.65rem 1fr;
        gap: 0.65rem;
        align-items: start;
    }
    .steps p {
        margin: 0.08rem 0 0;
        font-size: 0.88rem;
        line-height: 1.5;
        color: var(--text-dim);
    }
    .step {
        width: 1.65rem;
        height: 1.65rem;
        border-radius: 7px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-family: var(--font-display);
        font-weight: 900;
        font-size: 0.85rem;
        color: #121212;
    }
    .step.s1 {
        background: var(--sky);
    }
    .step.s2 {
        background: var(--bee);
    }
    .step.s3 {
        background: var(--mint);
    }
    .help-note {
        margin: 0.85rem 0 0;
        padding-top: 0.7rem;
        border-top: 1px solid var(--border);
        color: var(--text-muted);
        font-size: 0.82rem;
        line-height: 1.45;
    }
    /* The box that reports something: a note and a touch, at the foot of every card. */
    .help-report {
        display: grid;
        gap: 0.5rem;
    }
    .help-report textarea {
        width: 100%;
        padding: 0.55rem 0.7rem;
        border: 1.5px solid var(--border);
        border-radius: 12px;
        background: var(--surface);
        color: var(--text);
        font: inherit;
        font-size: 0.9rem;
        line-height: 1.45;
        resize: vertical;
    }
    .help-report textarea:focus-visible {
        outline: 3px solid var(--accent);
        outline-offset: 1px;
    }
    .help-report button {
        justify-self: end;
    }
    @keyframes help-emerge {
        from {
            opacity: 0;
            transform: translateY(-6px) scale(0.98);
        }
        to {
            opacity: 1;
            transform: translateY(0) scale(1);
        }
    }
    @media (max-width: 620px) {
        .help-btn {
            width: 1.75rem;
            height: 1.75rem;
            font-size: 0.84rem;
            margin-left: 0;
        }
        .help-panel {
            position: fixed;
            top: 5.5rem;
            left: 0.75rem;
            right: 0.75rem;
            width: auto;
            max-height: calc(100dvh - 6.5rem);
            overflow-y: auto;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .help-panel {
            animation: none;
        }
        .help-btn {
            transition: none;
        }
    }
</style>
