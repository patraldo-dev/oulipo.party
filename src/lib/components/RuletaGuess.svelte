<!-- src/lib/components/RuletaGuess.svelte
     Guessing in Ruleta, in one panel: the phrase said or the secret named,
     never one over the other. A switch says which is being guessed, one field
     stands for it, and one button — or Enter — sends it. The page says over
     the panel when it may be used and whose turn it is, and under it what a
     guess is worth and what a miss costs; the words are the page's, as a room
     differs from the day's round. While it may not be used, the panel folds to
     its line. Choosing is all that happens here: the page sends.
     The phrase may also be said aloud (dictate.js): a microphone at the
     end of the field writes what is heard into it, as it comes, after what
     stands there — to be seen and set right; it is sent only by the hand.
     And the hint, when the round holds one, stands over the lists it is used with.
     The two lists wear a badge of their own that says they open, for the
     arrow a browser draws is a grey hair on a field that looks like a place to
     type. And where a rule is named the panel reads the tiles for the eye —
     the first letter of each word and the letters that have come to light —
     for on a telephone the phrase stands a screen above the lists, and a rule
     that lives in its first letters cannot be seen from here. -->
<script>
    import { tick, untrack } from 'svelte';
    import { t } from '#lib/i18n/index.js';
    import { KINDS, VOWELS, isParam, kindOf, parametersOf, readPhrase } from '#lib/oulipo/ruleta-rules.js';
    import { canDictate, dictate } from '#lib/dictate.js';

    /**
     * @type {{
     *   lang: import('#lib/oulipo/types.js').Lang,
     *   on: boolean,
     *   lead: string,
     *   sayNote: string,
     *   ruleNote: string,
     *   maySay?: boolean,
     *   busy?: boolean,
     *   tried?: ReadonlySet<string>,
     *   resetKey?: string | number,
     *   hint?: string,
     *   words?: string[],
     *   ids?: string,
     *   onsay: (text: string) => void,
     *   onname: (kind: string, param: string) => void,
     *   children?: import('svelte').Snippet
     * }}
     */
    let { lang, on, lead, sayNote, ruleNote, maySay = true, busy = false, tried = new Set(), resetKey = '', hint = '', words = [], ids = 'ruleta', onsay, onname, children } = $props();
    // `lang`: the language the secret's kinds and parameters go by.
    // `on`: a guess may be made now.
    // `lead`: the line over the panel: when it may be used, and whose turn it is when it may not.
    // `sayNote`, `ruleNote`: what each guess is worth and what a miss costs, in the page's words.
    // `maySay`: the phrase may still be said — the day's round goes on without it once it is said.
    // `tried`: what was named already and was not the secret, as `kind:param`.
    // `resetKey`: what begins the panel anew: a round.
    // `hint`: the hint the round holds, as its key — it names the kind of the secret, which comes forward on the list.
    // `words`: the phrase as its tiles hold it — a string a word, a letter not yet asked for a line.
    // `ids`: the first part of the fields' ids, that a page's labels find their own.
    // `onsay`, `onname`: the page sends.

    /** What is being guessed: the phrase or the rule. */
    let mode = $state(/** @type {'phrase' | 'rule'} */ ('phrase'));
    /** The phrase as it is typed. */
    let text = $state('');
    /** The naming of the secret: the kind chosen and its parameter. */
    let kind = $state(/** @type {string} */ (KINDS[0].id));
    let param = $state('');
    /** Where the phrase is typed. @type {HTMLInputElement | null} */
    let field = $state(null);
    /** Whether this browser listens: known once the page is on its feet. */
    let mayDictate = $state(false);
    /** The browser is listening to the player. */
    let listening = $state(false);
    /** What the listening came to, in words, when it was not words. */
    let said = $state('');
    /** @type {{ stop: () => void } | null} */
    let ear = null;
    $effect(() => {
        mayDictate = canDictate();
    });
    $effect(() => {
        // The panel folded (the turn passed, a slice waits to be played): the listening ends with it, and what was heard stays in the field.
        if (!on) ear?.stop();
    });

    /** Say the phrase aloud: it is written into the field as it is heard, after what stands there, to be seen and set right; a second touch ends the listening. */
    function speak() {
        if (listening) {
            ear?.stop();
            return;
        }
        if (busy) return;
        const before = text.trim();
        said = '';
        listening = true;
        ear = dictate(lang, {
            heard: (words, final) => (text = [before, words.trim()].filter(Boolean).join(' ') + (final ? '' : ' ')),
            done: (why) => {
                listening = false;
                ear = null;
                text = text.trim();
                if (why === 'refused') said = 'ruleta.dictate_refused';
                else if (why === 'failed' || why === 'gone') said = 'ruleta.dictate_failed';
                else if (why === 'quiet' && text === before) said = 'ruleta.dictate_none';
            }
        });
    }

    /** The parameters the kind chosen may be named with. */
    const params = $derived(parametersOf(kind, lang));
    /** The naming is whole, and was not tried already. */
    const ready = $derived(isParam(kind, param, lang) && !tried.has(`${kind}:${String(param).toLowerCase()}`));
    /** What the tiles show so far: the initials and the letters come to light. */
    const reading = $derived(readPhrase(words));

    /** The list of the kinds, to measure the name chosen against the room the list keeps for it. @type {HTMLElement | null} */
    let kindList = $state(null);
    /** The name chosen as a share of the list's own size: 1 when it stands whole, less when it would be cut. */
    let fit = $state(1);

    // The longest name of a kind does not stand whole in its list on a telephone,
    // where the list keeps room for its badge: the name is measured with the page's
    // own letter, and takes the size that lets it stand whole. A list is not a
    // place to read a name cut short, when the name is what is being looked for.
    $effect(() => {
        const name = $t(kindOf(kind).name);
        const list = kindList;
        if (!list) return;
        const measure = () => {
            const select = list.querySelector('select');
            if (!(select instanceof HTMLSelectElement)) return;
            // Through `unknown`: the page's own Element and the select's are not one type to the checker.
            const style = getComputedStyle(/** @type {Element} */ (/** @type {unknown} */ (select)));
            const ctx = document.createElement('canvas').getContext('2d');
            if (!ctx) return;
            const base = 0.95 * parseFloat(getComputedStyle(document.documentElement).fontSize);
            ctx.font = `${style.fontStyle} ${style.fontWeight} ${base}px ${style.fontFamily}`;
            const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const needed = ctx.measureText(name).width;
            fit = needed > room ? Math.max(0.78, Math.min(1, (room * 0.97) / needed)) : 1;
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    });

    /** A word of the acrostic as it is shown: OULIPO keeps its capitals; the others are ordinary words. @param {string} word */
    const shown = (word) => (word.toUpperCase() === 'OULIPO' ? 'OULIPO' : word.toLowerCase());

    /** The first parameter of a kind that was not tried already in this round. @param {string} which */
    function firstFree(which) {
        const list = parametersOf(which, lang);
        return list.find((one) => !tried.has(`${which}:${one.toLowerCase()}`)) ?? list[0] ?? '';
    }

    /** Choose the kind of the secret to name; its first parameter comes with it. @param {string} which */
    function pickKind(which) {
        kind = which;
        param = firstFree(which);
    }

    /** The round the panel was last begun on, with its language. */
    let begun = '';
    // A new round, or another language: the panel begins again — and only then. The page
    // may hand the same round over anew at any moment (a poll, the answer to a move), and
    // the panel keeps what is being done in it: the switch, the lists, the text typed.
    $effect(() => {
        const key = `${lang} ${resetKey}`;
        if (key === begun) return;
        begun = key;
        untrack(() => {
            text = '';
            mode = 'phrase';
            pickKind(KINDS.find((one) => one.hint === hint)?.id ?? KINDS[0].id);
        });
    });

    /** The hint the panel last went by. */
    let hinted = '';
    // A hint the round holds names the kind of the secret: that kind comes forward on the
    // list as the hint comes — not again whenever the round is handed over.
    $effect(() => {
        const toward = KINDS.find((one) => one.hint === hint)?.id ?? '';
        if (!toward || toward === hinted) return;
        hinted = toward;
        untrack(() => pickKind(toward));
    });

    // What was named and was not the secret is set aside, and the next one comes forward.
    $effect(() => {
        if (!tried.has(`${kind}:${String(param).toLowerCase()}`)) return;
        const next = firstFree(kind);
        if (next !== param) param = next;
    });

    // The phrase can no longer be said — it was said, or the round moved past it: the rule is what remains.
    $effect(() => {
        if (maySay) return;
        text = '';
        mode = 'rule';
    });

    /** The phrase said from its form. @param {SubmitEvent} event */
    function submitPhrase(event) {
        event.preventDefault();
        if (!on || busy || !maySay || text.trim() === '') return;
        onsay(text);
    }

    /** The secret named from its form. @param {SubmitEvent} event */
    function submitName(event) {
        event.preventDefault();
        if (!on || busy || !ready) return;
        onname(kind, param);
    }

    /** Put the cursor in the phrase, ready for a guess, whenever it may be made. */
    export function focus() {
        if (!on || !maySay) return;
        mode = 'phrase';
        void tick().then(() => field?.focus({ preventScroll: true }));
    }
</script>

<section class="ruleta-guess" class:on aria-label={$t('ruleta.guess_title')}>
    <div class="ruleta-guess-head">
        <h3>{$t('ruleta.guess_title')}</h3>
        {#if on}
            <div class="ruleta-guess-switch" role="group" aria-label={$t('ruleta.guess_which')}>
                {#if maySay}
                    <button type="button" class:on={mode === 'phrase'} aria-pressed={mode === 'phrase'} onclick={() => (mode = 'phrase')}>{$t('ruleta.guess_the_phrase')}</button>
                {/if}
                <button type="button" class:on={mode === 'rule'} aria-pressed={mode === 'rule'} onclick={() => (mode = 'rule')}>{$t('ruleta.guess_the_rule')}</button>
            </div>
        {/if}
    </div>
    <p class="ruleta-guess-lead" aria-live="polite">{lead}</p>

    {#if on}
        {#if mode === 'phrase'}
            <form class="ruleta-guess-form" onsubmit={submitPhrase}>
                <p class="note">{sayNote}</p>
                <div class="ruleta-guess-row">
                    {#if mayDictate}
                        <!-- The microphone at the right end of the field (dictate.js): what is heard is written here as it comes. -->
                        <div class="ruleta-dictate" class:listening>
                            <input type="text" bind:this={field} bind:value={text} placeholder={$t('ruleta.phrase_placeholder')} autocomplete="off" autocapitalize="off" spellcheck="false" aria-label={$t('ruleta.phrase_placeholder')} />
                            <button type="button" class="ruleta-mic" class:listening onclick={speak} disabled={busy} aria-pressed={listening} aria-label={$t(listening ? 'ruleta.listening' : 'ruleta.dictate')} title={$t(listening ? 'ruleta.listening' : 'ruleta.dictate')}>
                                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="2.5" width="6" height="11.5" rx="3" fill="currentColor" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5M8.5 21.5h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
                            </button>
                        </div>
                    {:else}
                        <input type="text" bind:this={field} bind:value={text} placeholder={$t('ruleta.phrase_placeholder')} autocomplete="off" autocapitalize="off" spellcheck="false" aria-label={$t('ruleta.phrase_placeholder')} />
                    {/if}
                    <button type="submit" class="btn-primary" disabled={busy || text.trim() === ''}>{$t('ruleta.say_it')}</button>
                </div>
                {#if said}
                    <p class="note ruleta-said" aria-live="polite">{$t(said)}</p>
                {/if}
            </form>
        {:else}
            <form class="ruleta-guess-form" onsubmit={submitName}>
                <p class="note">{ruleNote}</p>
                {#if hint}
                    <!-- The hint over the lists it is used with: it names the class of the secret, which comes forward on the list below. -->
                    <p class="ruleta-hint ruleta-hint-panel"><b>{$t('ruleta.hint_label')}</b><span>{$t(hint)}</span></p>
                {/if}
                {#if reading.initials.length > 0}
                    <dl class="ruleta-reading" aria-label={$t('ruleta.reading_label')}>
                        <div class="ruleta-reading-row">
                            <dt>{$t('ruleta.reading_initials')}</dt>
                            <dd class="ruleta-reading-chips">
                                {#each reading.initials as one, at (at)}
                                    <b class:unknown={one === ''}>{one === '' ? '·' : one}</b>
                                {/each}
                            </dd>
                        </div>
                        <div class="ruleta-reading-row">
                            <dt>{$t('ruleta.reading_letters')}</dt>
                            <dd class="ruleta-reading-chips">
                                {#each reading.letters as one (one)}
                                    <b class:vowel={VOWELS.includes(one)}>{one}</b>
                                {:else}
                                    <span class="ruleta-reading-none">{$t('ruleta.reading_none')}</span>
                                {/each}
                            </dd>
                        </div>
                    </dl>
                {/if}
                <div class="ruleta-name-row">
                    <label for={`${ids}-kind`}>{$t('ruleta.kind_label')}</label>
                    <span class="ruleta-list" bind:this={kindList}>
                        <select id={`${ids}-kind`} value={kind} onchange={(event) => pickKind(event.currentTarget.value)} disabled={busy} style={fit < 1 ? `font-size: ${(0.95 * fit).toFixed(3)}rem` : null}>
                            {#each KINDS as one (one.id)}
                                <option value={one.id}>{$t(one.name)}</option>
                            {/each}
                        </select>
                        <svg class="ruleta-list-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 8.5l7 7 7-7" /></svg>
                    </span>
                    <span class="ruleta-kind-note">{$t(kindOf(kind).note)}</span>
                    {#if params.length > 1 || params[0] !== ''}
                        <label for={`${ids}-param`}>{$t(kindOf(kind).param === 'word' ? 'ruleta.param_word' : kindOf(kind).param === 'vowel' ? 'ruleta.param_vowel' : 'ruleta.param_letter')}</label>
                        <span class="ruleta-list">
                            <select id={`${ids}-param`} bind:value={param} disabled={busy}>
                                {#each params as one (one)}
                                    {@const was = tried.has(`${kind}:${one.toLowerCase()}`)}
                                    <option value={one} disabled={was}>{kind === 'acrostic' ? shown(one) : one}{was ? ` · ${$t('ruleta.tried')}` : ''}</option>
                                {/each}
                            </select>
                            <svg class="ruleta-list-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 8.5l7 7 7-7" /></svg>
                        </span>
                    {/if}
                </div>
                <div class="ruleta-guess-actions">
                    <button type="submit" class="btn-primary" disabled={busy || !ready}>{$t('ruleta.name_it')}</button>
                    {@render children?.()}
                </div>
            </form>
        {/if}
    {/if}
</section>
