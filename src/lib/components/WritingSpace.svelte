<!-- src/lib/components/WritingSpace.svelte
     The box a piece is written in. Kept in the browser as it is written, so a
     closed tab or a lost connection never costs a piece; filled from a file
     by button, picker or drop; growing with its text. Duel and the Siege
     both use it. What a game takes from the piece is the page's to decide
     (src/lib/piece.js); the box only holds it. -->
<script>
    import { tick } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import RoomClock from '#lib/components/RoomClock.svelte';
    import WritingClock from '#lib/components/WritingClock.svelte';
    import { countWords } from '#lib/oulipo/engine.js';
    import { DUEL } from '#lib/oulipo/duel-rules.js';
    import { IMPORT_TYPES, readPieceFile } from '#lib/import-text.js';
    import { countLine, fitForBox } from '#lib/piece.js';

    /**
     * `saveKey` is where the piece is kept in this browser; without one it is
     * not kept. `working` is true while a file is being read. `disabled` is
     * the page's own reason for holding still. `oninput` is told whenever the
     * member types, so that a message about an earlier piece can go.
     *
     * `clock` is the round under the writing clock: its game, and the page's
     * name for the round. Without one the sheet has no clock. The clock covers
     * the writing only: when it runs out the box is held as it stands, and the
     * page goes on from the piece. `timed` is bound true while the round is
     * under the clock.
     *
     * `roomClock` is the clock of the whole room, for a page whose room may
     * light one: the clock the room has (null until it does), the server's
     * now it was read at, whether this member may light it and may put it
     * out, and what does either. While the room has a clock it is the box's,
     * and the member's own is not shown; until then the row of lengths
     * stands over the member's own clock.
     * @type {{
     *   saveKey?: string | null,
     *   story?: string,
     *   working?: boolean,
     *   disabled?: boolean,
     *   oninput?: () => void,
     *   clock?: { game: 'duel' | 'siege', key: string, code?: string } | null,
     *   timed?: boolean,
     *   roomClock?: {
     *       clock: import('#lib/oulipo/types.js').RoomClockView | null,
     *       serverNow: number,
     *       canOpen: boolean,
     *       canRemove: boolean,
     *       onpick: (minutes: number) => Promise<void>,
     *       onremove: () => Promise<void>
     *   } | null
     * }}
     */
    let {
        saveKey = null,
        story = $bindable(''),
        working = $bindable(false),
        disabled = false,
        oninput = () => {},
        clock = null,
        timed = $bindable(false),
        roomClock = null
    } = $props();

    /** True while the clock holds the box: for the count before it opens, and after the clock has run out. */
    let clockHeld = $state(false);
    /** The box the clock's count is laid over. */
    let sheet = $state(/** @type {HTMLDivElement | null} */ (null));

    /** The box, and the picker that brings a file in. */
    let pieceBox = $state(/** @type {HTMLTextAreaElement | null} */ (null));
    let fileInput = $state(/** @type {HTMLInputElement | null} */ (null));
    /** True once the browser has taken the page over and filled the box. */
    let live = $state(false);
    let dragging = $state(false);
    /** How many words the last file brought in, and what was said of it. */
    let importedWords = $state(0);
    let fileNotice = $state('');
    /** Messages that are news, not a refusal: said in ink rather than in red. */
    const NEWS = new Set(['duel.imported', 'duel.import_cut']);
    /** What the line under the box says about the piece. Under the clock a piece is not held to the least length: with a word in it, the line only counts. */
    const line = $derived.by(() => {
        const counted = countLine(story);
        return timed && counted.key === 'duel.too_short' && countWords(story) > 0
            ? { key: /** @type {const} */ ('duel.words'), n: countWords(story), total: 0, off: false }
            : counted;
    });

    // Kept as it is written. Nothing leaves the browser for it; the page
    // takes it away once the piece has been sent.
    $effect(() => {
        void story;
        if (!saveKey) return;
        try {
            if (story) localStorage.setItem(saveKey, story);
            else localStorage.removeItem(saveKey);
        } catch {
            // A browser that refuses storage keeps nothing; the rest works.
        }
    });

    // Until the browser has taken the page over the box stays read-only: the
    // server cannot know a kept piece, so the page arrives with the box empty,
    // and letters typed into that empty box would take the kept piece's place.
    $effect(() => {
        tick().then(() => {
            live = true;
        });
    });

    // The box grows with the piece, from its nine lines upward.
    $effect(() => {
        void story;
        tick().then(() => {
            if (pieceBox) {
                pieceBox.style.height = 'auto';
                pieceBox.style.height = `${pieceBox.scrollHeight}px`;
            }
        });
    });

    /**
     * Bring a file's words in as the piece. A piece already in the box gives
     * way only on the member's word, as it does for starting over.
     * @param {File} file
     */
    async function importFile(file) {
        // The clock holds the box: nothing comes into it.
        if (clockHeld) return;
        working = true;
        fileNotice = '';
        try {
            const whole = await readPieceFile(file);
            // The clock may have taken the box while the file was read.
            if (clockHeld) return;
            // A file fills the box, up to what the box holds. What goes into
            // the game is decided from the box, never from the file.
            const { text, cut } = fitForBox(whole);
            importedWords = countWords(text);
            if (!importedWords) {
                fileNotice = 'duel.import_empty';
                return;
            }
            if (story && !window.confirm($t('duel.import_replace_confirm'))) return;
            story = text;
            fileNotice = cut ? 'duel.import_cut' : 'duel.imported';
        } catch (error) {
            console.error('[piece] import failed:', error instanceof Error ? error.message : error);
            fileNotice = 'duel.import_failed';
        } finally {
            working = false;
        }
    }

    /** @param {DragEvent} event */
    const carriesFiles = (event) => Boolean(event.dataTransfer?.types?.includes('Files'));

    /** @param {DragEvent} event */
    function dragOver(event) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        dragging = true;
    }

    /** @param {DragEvent} event */
    function drop(event) {
        dragging = false;
        if (!carriesFiles(event)) return;
        event.preventDefault();
        const file = event.dataTransfer?.files?.[0];
        if (file) importFile(file);
    }

    /** @param {Event} event */
    function fileChosen(event) {
        const input = /** @type {HTMLInputElement} */ (event.currentTarget);
        const file = input.files?.[0];
        if (file) importFile(file);
        // So that picking the same file twice still brings it in.
        input.value = '';
    }

    function startOver() {
        // The clock holds the box: nothing leaves it.
        if (clockHeld) return;
        if (window.confirm($t('duel.clear_story_confirm'))) {
            story = '';
            fileNotice = '';
        }
    }
</script>

<section class="glass-surface card">
    <h2><GameIcon icon="write" />{$t('duel.story_label')}</h2>
    {#if clock}
        {#if roomClock?.clock}
            <!-- The room lit its clock: it is every sheet's now, and the member's own is not shown. -->
            <WritingClock
                game={clock.game}
                room={roomClock.clock}
                serverNow={roomClock.serverNow}
                canRemove={roomClock.canRemove}
                onremove={() => void roomClock?.onremove()}
                roundKey={clock.key}
                active={!disabled}
                writing={story}
                {sheet}
                mode="pick"
                bind:on={timed}
                bind:blocked={clockHeld}
            />
        {:else}
            {#if roomClock}
                <!-- No clock for the room yet: anyone at their sheet may light one, once two have the room open. -->
                <RoomClock canOpen={roomClock.canOpen} disabled={disabled || working} onpick={(minutes) => void roomClock?.onpick(minutes)} />
            {/if}
            <WritingClock
                game={clock.game}
                code={clock.code ?? ''}
                roundKey={clock.key}
                active={!disabled}
                writing={story}
                {sheet}
                mode="pick"
                bind:on={timed}
                bind:blocked={clockHeld}
            />
        {/if}
    {/if}
    <div
        class="box"
        class:dragging
        bind:this={sheet}
        role="group"
        aria-label={$t('duel.story_label')}
        ondragover={dragOver}
        ondragleave={() => (dragging = false)}
        ondrop={drop}
    >
        <textarea
            bind:this={pieceBox}
            bind:value={story}
            oninput={() => oninput()}
            readonly={!live || clockHeld}
            maxlength={DUEL.maxStoryChars}
            rows="9"
            placeholder={$t('duel.placeholder')}
            disabled={disabled || working}
        ></textarea>
        {#if dragging}<p class="drop-note">{$t('duel.drop_here')}</p>{/if}
    </div>
    <div class="tools">
        <p class="count" class:off={line.off}>{fill($t(line.key), { n: line.n, total: line.total })}</p>
        <div class="tools-actions">
            {#if story && saveKey}<span class="kept">{$t('duel.autosave_hint')}</span>{/if}
            {#if story}
                <button class="btn-secondary small" type="button" onclick={startOver} disabled={disabled || working || clockHeld}>
                    {$t('duel.clear_story')}
                </button>
            {/if}
            <button class="btn-secondary small" type="button" onclick={() => fileInput?.click()} disabled={disabled || working || clockHeld}>
                {$t('duel.import')}
            </button>
        </div>
    </div>
    {#if fileNotice}
        <p class="notice" class:news={NEWS.has(fileNotice)} aria-live="polite">{fill($t(fileNotice), { n: importedWords })}</p>
    {/if}
    <p class="note">{$t('duel.import_hint')}</p>
    <input
        bind:this={fileInput}
        class="file"
        type="file"
        accept={IMPORT_TYPES}
        onchange={fileChosen}
        aria-hidden="true"
        tabindex="-1"
    />
</section>
