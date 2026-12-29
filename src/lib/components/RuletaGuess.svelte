<!-- src/lib/components/RuletaGuess.svelte
     Guessing in Ruleta, in one panel: the phrase said or the secret named,
     never one over the other. A switch says which is being guessed, one field
     stands for it, and one button — or Enter — sends it. The page says over
     the panel when it may be used and whose turn it is, and under it what a
     guess is worth and what a miss costs; the words are the page's, as a room
     differs from the day's round. While it may not be used, the panel folds to
     its line. Choosing is all that happens here: the page sends. -->
<script>
    import { tick, untrack } from 'svelte';
    import { t } from '#lib/i18n/index.js';
    import { KINDS, isParam, kindOf, parametersOf } from '#lib/oulipo/ruleta-rules.js';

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
     *   ids?: string,
     *   onsay: (text: string) => void,
     *   onname: (kind: string, param: string) => void,
     *   children?: import('svelte').Snippet
     * }}
     */
    let { lang, on, lead, sayNote, ruleNote, maySay = true, busy = false, tried = new Set(), resetKey = '', hint = '', ids = 'ruleta', onsay, onname, children } = $props();
    // `lang`: the language the secret's kinds and parameters go by.
    // `on`: a guess may be made now.
    // `lead`: the line over the panel: when it may be used, and whose turn it is when it may not.
    // `sayNote`, `ruleNote`: what each guess is worth and what a miss costs, in the page's words.
    // `maySay`: the phrase may still be said — the day's round goes on without it once it is said.
    // `tried`: what was named already and was not the secret, as `kind:param`.
    // `resetKey`: what begins the panel anew: a round.
    // `hint`: the hint the round holds, as its key — it names the kind of the secret, which comes forward on the list.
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

    /** The parameters the kind chosen may be named with. */
    const params = $derived(parametersOf(kind, lang));
    /** The naming is whole, and was not tried already. */
    const ready = $derived(isParam(kind, param, lang) && !tried.has(`${kind}:${String(param).toLowerCase()}`));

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
                    <input type="text" bind:this={field} bind:value={text} placeholder={$t('ruleta.phrase_placeholder')} autocomplete="off" autocapitalize="off" spellcheck="false" aria-label={$t('ruleta.phrase_placeholder')} />
                    <button type="submit" class="btn-primary" disabled={busy || text.trim() === ''}>{$t('ruleta.say_it')}</button>
                </div>
            </form>
        {:else}
            <form class="ruleta-guess-form" onsubmit={submitName}>
                <p class="note">{ruleNote}</p>
                <div class="ruleta-name-row">
                    <label for={`${ids}-kind`}>{$t('ruleta.kind_label')}</label>
                    <select id={`${ids}-kind`} value={kind} onchange={(event) => pickKind(event.currentTarget.value)} disabled={busy}>
                        {#each KINDS as one (one.id)}
                            <option value={one.id}>{$t(one.name)}</option>
                        {/each}
                    </select>
                    <span class="ruleta-kind-note">{$t(kindOf(kind).note)}</span>
                    {#if params.length > 1 || params[0] !== ''}
                        <label for={`${ids}-param`}>{$t(kindOf(kind).param === 'word' ? 'ruleta.param_word' : kindOf(kind).param === 'vowel' ? 'ruleta.param_vowel' : 'ruleta.param_letter')}</label>
                        <select id={`${ids}-param`} bind:value={param} disabled={busy}>
                            {#each params as one (one)}
                                {@const was = tried.has(`${kind}:${one.toLowerCase()}`)}
                                <option value={one} disabled={was}>{kind === 'acrostic' ? shown(one) : one}{was ? ` · ${$t('ruleta.tried')}` : ''}</option>
                            {/each}
                        </select>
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
