<!-- src/lib/components/BastaSheet.svelte
     The sheet of Basta while a round runs: a ruled line for each category of
     the variant, with what the code can say of the answer under it, and the
     button that stops the clock to close it, in each language's own words
     (`basta.stop`). The round of the day and a room's round both write on
     it; the clock is not here, it is where the round is. -->
<script>
    import { tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import { BASTA, checkSheet, letterCount, linesOf } from '#lib/oulipo/basta-rules.js';

    /**
     * `variant` names the lines; `letter` is the round's, and `forbidden` the
     * letter the variant may not hold, if any. While `disabled` the sheet
     * waits for the clock. `kept` is what was written before this page was
     * loaded (a room keeps its sheets in the browser), and `onchange` hears
     * what is on the sheet as it changes. `onclose` is given what was written
     * when the button, or Enter, closes the sheet.
     * @type {{ variant: import('#lib/oulipo/basta-rules.js').Variant, letter: string, forbidden?: string, disabled?: boolean, kept?: Record<string, string>, onchange?: (answers: Record<string, string>) => void, onclose: (answers: Record<string, string>) => void }}
     */
    let { variant, letter, forbidden = '', disabled = false, kept = {}, onchange, onclose } = $props();

    /** The lines of the sheet, in their order. */
    // svelte-ignore state_referenced_locally
    const SHEET = linesOf(variant);
    /** The index of the last line of the sheet. */
    const LAST = SHEET.length - 1;
    /** The letter a round here may not hold, as it is said: a capital. Empty where any letter may be held. */
    // svelte-ignore state_referenced_locally
    const HELD = forbidden.toUpperCase();

    /** What is said under an answer that breaks a rule the code can see, by the fault. */
    const HINTS = /** @type {Record<string, string>} */ ({
        not_letter: 'basta.fault_not_letter',
        not_end: 'basta.fault_not_end',
        forbidden: 'basta.fault_forbidden',
        not_five: 'basta.fault_not_five',
        repeated: 'basta.fault_repeated'
    });

    /** A sheet with nothing on it yet. */
    function blank() {
        return /** @type {Record<string, string>} */ (Object.fromEntries(SHEET.map(({ id }) => [id, ''])));
    }

    /** What is on each line: what was kept of this sheet, and nothing where nothing was. It starts so once. */
    // svelte-ignore state_referenced_locally
    let answers = $state({ ...blank(), ...kept });
    /** The answer boxes, in the order of the sheet. @type {(HTMLInputElement | null)[]} */
    let inputs = $state([]);

    /** The sheet as the code reads it while it is typed: which rule each answer breaks, if any. */
    const live = $derived.by(() => (disabled ? [] : checkSheet(answers, letter, variant.id, forbidden)));

    /**
     * What is said under an answer while it is typed, when the code can see
     * that it breaks a rule. A word of fewer than five letters may still be
     * growing: it is called short once it is past five.
     * @param {string} word
     * @param {string} fault
     */
    function hintOf(word, fault) {
        if (!word.trim() || fault === '' || fault === 'blank') return '';
        if (fault === 'not_five' && letterCount(word) <= BASTA.wordLength) return '';
        return fill($t(HINTS[fault] ?? 'basta.fault_not_letter'), { letter: fault === 'forbidden' ? HELD : letter });
    }

    /** Close the sheet from outside, as the clock does when it runs out. */
    export function shut() {
        close();
    }

    /** Put the cursor on the first line, once the sheet is on the page. */
    export async function begin() {
        await tick();
        inputs[0]?.focus({ preventScroll: true });
    }

    /** Close the sheet with what is on it. */
    function close() {
        if (!disabled) onclose({ ...answers });
    }

    /** @param {SubmitEvent} event */
    function onSubmit(event) {
        event.preventDefault();
        close();
    }

    /**
     * Enter moves to the next empty line; from the last one, or when every
     * line has an answer, it closes the round as the button does.
     * @param {KeyboardEvent} event
     * @param {number} index
     */
    function onKeydown(event, index) {
        if (event.key !== 'Enter' || disabled) return;
        const next = SHEET.findIndex((line, i) => i > index && !answers[line.id].trim());
        const target = next === -1 ? index + 1 : next;
        if (target > LAST) return;
        event.preventDefault();
        const box = inputs[target];
        box?.focus();
        box?.select();
    }
</script>

<form class="basta-sheet" onsubmit={onSubmit}>
    {#each SHEET as line, index (line.id)}
        {@const word = answers[line.id] ?? ''}
        {@const hint = hintOf(word, live[index]?.fault ?? '')}
        <label class="basta-line" class:off={hint !== ''}>
            <span class="basta-letter" aria-hidden="true">{index + 1}</span>
            <span class="basta-category">{$t(line.label)}</span>
            <input
                bind:this={inputs[index]}
                bind:value={answers[line.id]}
                type="text"
                class="basta-input"
                class:off={hint !== ''}
                placeholder={variant.rule === 'end' ? `…${letter}` : `${letter}…`}
                maxlength={BASTA.maxChars}
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                spellcheck="false"
                enterkeyhint={index === LAST ? 'done' : 'next'}
                {disabled}
                aria-label={$t(line.label)}
                oninput={() => onchange?.({ ...answers })}
                onkeydown={(event) => onKeydown(event, index)}
            />
            {#if hint}
                <small class="basta-hint">{hint}</small>
            {/if}
        </label>
    {/each}
    {#if !disabled}
        <button type="submit" class="btn-primary basta-stop">{$t('basta.stop')}</button>
    {/if}
</form>
