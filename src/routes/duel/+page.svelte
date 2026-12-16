<!-- src/routes/duel/+page.svelte
     The solitaire duel. The day's duel is first to two exchanges; once it
     is decided, another can be played — saved, not scoring: the first stays
     the day's on the board, the card and the copied line. In each
     exchange Sappho has written a hidden piece for that exchange's stimulus;
     the player writes one and sends some of its words against hers. The
     exchange is settled at the lock: DUEL.pinHits of her words or more take
     it for the player, fewer for her. She then rewrites her piece without
     every word locked today — the consequence shown, never the verdict. The
     points, the purse and the side bets are an older layer, kept behind the
     Advanced door. Siege (/siege) shares the writing space, the word
     picker and her rewrite with it. -->
<script>
    import { onMount } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import ClockMark from '#lib/components/ClockMark.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import MarkedPiece from '#lib/components/MarkedPiece.svelte';
    import ExchangeStrip from '#lib/components/ExchangeStrip.svelte';
    import RewriteCard from '#lib/components/RewriteCard.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import WordPicker from '#lib/components/WordPicker.svelte';
    import WritingSpace from '#lib/components/WritingSpace.svelte';
    import { DUEL, SIDE_BET, takesExchange } from '#lib/oulipo/duel-rules.js';
    import { clockReadout } from '#lib/oulipo/clock-rules.js';
    import { pieceView, promptKeySet, savedPiece } from '#lib/piece.js';
    import { suspiciousWords } from '#lib/spell.js';
    import { post } from '#lib/api.js';

    /** @typedef {import('#lib/oulipo/types.js').RoundView} RoundView */
    /** @typedef {import('#lib/oulipo/types.js').DayDuel} DayDuel */
    /** @typedef {import('#lib/oulipo/types.js').CurrentDuel} CurrentDuel */
    /** @typedef {'unavailable' | 'intro' | 'preparing' | 'write' | 'locked'} Stage */
    /** @typedef {'' | 'prepare' | 'lock' | 'rewrite'} Busy */

    let { data } = $props();

    /** Nothing locked: how a duel stands before its first exchange. */
    const NO_DUEL = Object.freeze({ mine: 0, his: 0, rounds: 0, decided: false, winner: null, exchanges: [] });

    // The page is rendered per visit, so reading the loader's answer once,
    // to start from, is exactly the intent.
    // svelte-ignore state_referenced_locally
    const start = {
        locale: data.locale,
        signedIn: data.signedIn,
        stage: /** @type {Stage} */ (
            data.unavailable
                ? 'unavailable'
                : data.draftReady
                  ? 'write'
                  : data.round
                    ? 'locked'
                    : data.signedIn
                      ? 'preparing'
                      : 'intro'
        ),
        prompt: data.prompt?.text ?? '',
        round: /** @type {RoundView | null} */ (data.round ?? null),
        board: data.board ?? [],
        /** The duel being played — the day's, or one played again — as it stands at load. */
        duel: /** @type {CurrentDuel} */ (data.duel ?? { no: 1, ...NO_DUEL }),
        /** The day's duel, the first: the board, the card and the copied line count it alone. */
        day: /** @type {DayDuel} */ (data.day ?? NO_DUEL),
        /** Whether an exchange stood open at load, ready to be written. */
        openRound: Boolean(data.openRoundId),
        purse: typeof data.purse === 'number' ? data.purse : null,
        streak: typeof data.streak === 'number' ? data.streak : 0,
        tally:
            data.tally && typeof data.tally.rounds === 'number'
                ? { rounds: data.tally.rounds, points: data.tally.points }
                : { rounds: 0, points: 0 }
    };

    const lang = start.locale;

    const HERE = '/duel';
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(HERE)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(HERE)}`;

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        story_missing: 'duel.too_short',
        story_too_short: 'duel.too_short',
        story_too_long: 'duel.too_long',
        rope_not_in_story: 'duel.rope_bad',
        ropes_missing: 'duel.rope_bad',
        prompt_word: 'duel.prompt_free',
        already_locked: 'duel.already_locked',
        round_limit: 'duel.round_limit',
        duel_decided: 'duel.decided',
        replay: 'duel.replay_no_stakes',
        purse_short: 'duel.purse_short',
        bet_limit: 'duel.bet_limit',
        stake_small: 'duel.bet_stake_small',
        word_unknown: 'duel.rope_bad',
        round_missing: 'duel.error',
        draft_failed: 'duel.prepare_failed',
        prompt_failed: 'duel.prepare_failed',
        no_engine: 'duel.prepare_failed',
        rewrite_failed: 'duel.rewrite_failed'
    };

    /** Where the piece is kept in the member's own browser, per language. */
    const PIECE_KEY = `oulipo.party:piece:${start.locale}`;

    let stage = $state(start.stage);
    let prompt = $state(start.prompt);
    /** The piece: in the browser it starts as whatever was kept, whatever stage the
     *  page opens in, so that none is dropped because a prompt was not ready yet. */
    let story = $state(savedPiece(PIECE_KEY));
    /** True while the writing space is bringing a file in. */
    let importing = $state(false);
    /** Rope keys, in the order they will be sent. */
    let chosen = $state(/** @type {string[]} */ ([]));
    let round = $state(start.round);
    /** The exchange being written, as its clock knows it: the round under way. */
    // svelte-ignore state_referenced_locally
    let writing = $state(String(/** @type {Record<string, unknown>} */ (data).openRoundId ?? ''));
    /** True while the exchange is written under the clock. */
    let clockOn = $state(false);
    /** The duel being played; every answer from the server carries it as it stands. */
    let duel = $state(start.duel);
    /** The day's duel, the first one: what is copied and shared. */
    let day = $state(start.day);
    /** A duel played again: saved, not scoring. */
    const replay = $derived(duel.no > 1);
    let board = $state(start.board);
    let busy = $state(/** @type {Busy} */ (''));
    /** i18n key of the last message shown. */
    let notice = $state('');
    /** "Copied" is news, and said in ink rather than in red. */
    const noticeIsNews = $derived(notice === 'duel.copied');
    /** Passes Sappho has made so far, while the rewrite is still going. */
    let pass = $state(0);
    let pollTimer = $state(/** @type {number | undefined} */ (undefined));
    /** The purse — banked points — the day streak, and the standing tally. */
    let purse = $state(start.purse);
    let streak = $state(start.streak);
    let tally = $state(start.tally);
    /**
     * The pre-submit spelling gate: words the dictionary does not know, said
     * once, then forgotten the moment the piece changes. A second press of
     * the button sends anyway.
     */
    let spellWarned = $state('');
    /**
     * Side bets: staked on this round's hidden piece before the lock.
     */
    let myWagers = $state(/** @type {{ word: string, side: string, stake: number, status: string, payout: number }[]} */ ([]));
    let betWord = $state('');
    let betStake = $state(1);
    let betNotice = $state('');
    /** The select itself: its value is read when a stake is placed. */
    let betSelect = $state(/** @type {HTMLSelectElement | null} */ (null));

    /** What the game takes from the piece. Its words are the ones there are to send. */
    const piece = $derived(pieceView(story, lang));
    const candidates = $derived(piece.candidates);
    // Under the clock a piece is not held to the least length: a word in the box is a piece.
    const storyFits = $derived(clockOn ? piece.wordCount > 0 : piece.storyFits);
    /**
     * The words the day's prompt gave her already. They cannot be sent —
     * the picker greys them out, and the server refuses them. Derived from
     * the prompt text with the same folding the game gives every word.
     */
    const hers = $derived(promptKeySet(prompt, lang));
    /** The words there are to stake on: the piece's own, never hers. */
    const stakeable = $derived(candidates.filter((type) => !hers.has(type.key)));
    /**
     * A request that changes the round — a prepare or a lock — is under way.
     * His rewrite is not one of them: it settles nothing, and it must never
     * hold up the next exchange's box.
     */
    const changing = $derived(busy === 'prepare' || busy === 'lock');
    /** Nothing is pressed while the round is changing, or a file is coming in. */
    const held = $derived(changing || importing);

    // Editing the piece withdraws the spelling warning: the words it named
    // may no longer be the ones on the page.
    $effect(() => {
        void story;
        spellWarned = '';
    });

    // The stake starts on the piece's first sendable word, so the buttons are
    // live the moment the card appears.
    $effect(() => {
        if (!betWord && stakeable.length) betWord = stakeable[0].display;
    });

    /**
     * The select's own binding does not always show the standing choice when
     * its options arrive after the value; this keeps the two in step.
     * @param {HTMLSelectElement} el
     */
    const showBetWord = (el) => {
        const set = () => {
            if (betWord) el.value = betWord;
        };
        set();
        return { update: set };
    };

    /** The words of a message, with its numbers filled in. @param {string} key */
    function noticeText(key) {
        return fill($t(key), {
            n: key === 'duel.too_long' ? DUEL.maxStoryWords : key === 'duel.round_limit' ? DUEL.roundsPerDay : DUEL.minStoryWords
        });
    }

    /**
     * What one hit paid, said shortly: the wager divides the pot by the
     * count, which rarely lands on a short decimal — the page says ×0.42,
     * not the whole tail.
     * @param {number} pays
     */
    function saidPays(pays) {
        return String(Math.round(pays * 100) / 100);
    }

    /** The craft grade, as the result says it: ✦ plain to ✦✦✦✦ remarkable. */
    const craftStars = $derived(round?.craft === null || round?.craft === undefined ? '' : '✦'.repeat(round.craft + 1));

    const rewriteStatus = $derived(round?.rewrite.status ?? 'pending');
    /** His rewrite has settled: there is nothing left to ask it for. */
    const settled = $derived(rewriteStatus === 'clean' || rewriteStatus === 'escaped');
    /** Whether the exchange on the page was taken: his hits, against the number that takes it. */
    const exchangeWon = $derived(round !== null && takesExchange(round.hits));

    /**
     * The Advanced door, where the points, the purse and the side bets live:
     * shut until opened, and left as the member last left it.
     */
    const ADVANCED_KEY = 'oulipo.party:advanced';
    let advanced = $state(false);
    /** @param {boolean} open */
    function setAdvanced(open) {
        advanced = open;
        try {
            window.localStorage.setItem(ADVANCED_KEY, open ? '1' : '0');
        } catch {
            // A browser that keeps nothing: the door stands as left for this visit.
        }
    }

    /** Call one of the duel's endpoints. @param {string} path @param {unknown} [body] */
    const call = (path, body) => post(`/api/duel/${path}`, body);

    async function prepare() {
        stage = 'preparing';
        busy = 'prepare';
        notice = '';
        const { ok, payload } = await call('prepare', {});
        busy = '';
        if (ok && payload?.prompt?.text && payload?.draftReady) {
            prompt = payload.prompt.text;
            writing = String(payload.roundId ?? writing);
            // The duel under way — another one may have opened just now.
            if (payload.duel?.no) duel = /** @type {CurrentDuel} */ (payload.duel);
            chosen = [];
            stage = 'write';
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.prepare_failed';
        }
    }

    /** The result panel hands the pen back: the next exchange, the piece kept. */
    async function playAgain() {
        chosen = [];
        await prepare();
        if (stage === 'write') window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    async function lock() {
        // The spelling gate: a word the dictionary does not know is said once
        // and a second press sends anyway. A dictionary that cannot be had
        // says nothing and stands in nobody's way.
        if (!spellWarned) {
            const bad = await suspiciousWords(piece.counted, lang);
            if (bad.length) {
                // Say how many there are, name at most eight, and keep the piece's own
                // capitalization — the names are the writer's.
                const shown = bad.slice(0, 8);
                spellWarned = bad.length + '|' + shown.join(', ') + (bad.length > shown.length ? ` … +${bad.length - shown.length}` : '');
                notice = '';
                return;
            }
        }
        spellWarned = '';
        busy = 'lock';
        notice = '';
        const { ok, payload } = await call('lock', { story: piece.counted, ropes: chosen, timed: clockOn });
        busy = '';
        if (ok && payload?.draft) {
            round = /** @type {RoundView} */ (payload);
            duel = round.duel;
            if (duel.no === 1) day = duel;
            stage = 'locked';
            // The piece stays kept: the next exchange is one edit away.
            myWagers = round.wagers.filter((wager) => wager.status !== 'open');
            if (typeof round.purse === 'number') purse = round.purse;
            streak = streak > 0 ? streak : 1;
            // A duel played again is not on the tally.
            if (duel.no === 1) tally = { rounds: tally.rounds + 1, points: tally.points + (round?.score ?? 0) };
            rewrite();
            loadBoard();
            // Signed-in members get the next exchange pre-warmed in the background;
            // guests open the next exchange only when they press Next exchange,
            // so trying one exchange never spends extra AI calls.
            if (start.signedIn && !duel.decided) call('prepare', {}).catch(() => {});
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }

    /**
     * Ask for the rewrite until it settles. Each request is one pass of
     * Sappho's; the page asks again a moment after an unfinished answer.
     * Bounded, so an exchange that never settles cannot keep a tab busy
     * forever.
     * @param {number} tries
     */
    async function rewrite(tries = 0) {
        busy = 'rewrite';
        // The rewrite runs on while the member may already be writing the
        // next exchange: it keeps its hands off that page's messages.
        if (stage === 'locked') notice = '';
        const { ok, payload } = await call('rewrite', { roundId: round?.id ?? null });
        if (ok && payload?.draft) {
            round = /** @type {RoundView} */ (payload);
            duel = round.duel;
            if (duel.no === 1) day = duel;
            pass = round.rewrite.attempts;
            // The dividend for a pin reaches the purse as the rewrite settles.
            if (typeof round.purse === 'number') purse = round.purse;
            const status = round.rewrite.status;
            if (status === 'clean' || status === 'escaped') {
                busy = '';
                return;
            }
            if (tries < 30) {
                pollTimer = window.setTimeout(() => rewrite(tries + 1), 1500);
                return;
            }
        }
        // A request that failed or never finished is the card's to explain:
        // it says the rewrite did not come through, and offers to ask again.
        busy = '';
        pass = 0;
    }

    async function loadBoard() {
        const { ok, payload } = await call('board');
        if (ok) board = payload.board ?? [];
    }

    /**
     * Stake purse points on this round's hidden piece: that she uses a word,
     * or that she never does. Charged now; the lock settles it.
     * @param {'uses' | 'absent'} side
     */
    async function placeBet(side) {
        const word = betSelect?.value || betWord;
        if (!word || !Number.isFinite(betStake)) return;
        betNotice = '';
        const { ok, payload } = await call('wager', { word, side, stake: betStake, story: piece.counted });
        if (ok && payload && typeof payload.purse === 'number') {
            purse = payload.purse;
            myWagers = (payload.wagers ?? []).map(
                (/** @type {{ word_form: string, side: string, stake: number, status: string, payout: number }} */ wager) => ({
                    word: wager.word_form,
                    side: wager.side,
                    stake: Number(wager.stake),
                    status: wager.status,
                    payout: Number(wager.payout)
                })
            );
            betStake = 1;
        } else {
            betNotice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }

    async function share() {
        if (!round) return;
        // The day as it went: the verdict, or the score so far, and one line of
        // marks per exchange, each saying who took it. Only the hits are
        // marked: a piece sent whole is fifty words, and the count of his
        // words taken is the story of the exchange.
        const who = { you: $t('duel.you'), him: $t('duel.him') };
        const taken = (/** @type {import('#lib/oulipo/types.js').DayExchange} */ exchange) =>
            `${exchange.marks.replaceAll('🔴', '') || '⚪'} ${who[exchange.outcome]}`;
        const text = [
            `${$t('duel.title')} · ${round.date}`,
            fill($t(day.decided ? (day.winner === 'you' ? 'duel.verdict_you' : 'duel.verdict_him') : 'hub.duel_ongoing'), {
                mine: day.mine,
                his: day.his
            }),
            ...day.exchanges.map(taken),
            `${location.origin}${HERE}`
        ].join('\n');
        try {
            await navigator.clipboard.writeText(text);
            notice = 'duel.copied';
        } catch {
            notice = 'duel.copy_failed';
        }
    }

    onMount(() => {
        try {
            advanced = window.localStorage.getItem(ADVANCED_KEY) === '1';
        } catch {
            advanced = false;
        }
        if (stage === 'preparing') prepare();
        // Back to a duel whose rewrite is still being asked for elsewhere.
        else if (stage === 'locked' && !settled) rewrite();
        // Back to a settled exchange, the duel under way not decided and no
        // exchange open: the next one is written now, so Next exchange has
        // nothing to wait for.
        else if (stage === 'locked' && start.signedIn && !duel.decided && !start.openRound) call('prepare', {}).catch(() => {});
        return () => window.clearTimeout(pollTimer);
    });
</script>

<svelte:head>
    <title>{$t('duel.title')} — oulipo.party</title>
</svelte:head>

<div class="game-page">
    <GameCards active="duel" />

    <header class="head">
        <GameIcon icon="duel" size={96} />
        <div>
            <h1>{$t('duel.title')}</h1>
            <p class="tagline">{$t('duel.tagline')}</p>
        </div>
    </header>

    <!-- While writing, a message is shown beside what it is about: under the
         box for a file, under the button for a refusal. -->
    {#if stage !== 'write'}
        <p class="notice" class:news={noticeIsNews} aria-live="polite">{notice ? noticeText(notice) : ''}</p>
    {/if}

    {#if stage === 'unavailable'}
        <section class="glass-surface card center"><p>{$t('duel.unavailable')}</p></section>
    {:else if stage === 'intro'}
        <section class="glass-surface card">
            <ol class="steps">
                <li><span class="step s1">1</span><p>{$t('duel.rule_1')}</p></li>
                <li><span class="step s2">2</span><p>{$t('duel.rule_2')}</p></li>
                <li><span class="step s3">3</span><p>{fill($t('duel.rule_3'), { n: DUEL.pinHits })}</p></li>
            </ol>
            <p class="note">{$t('duel.note')}</p>
        </section>
        <section class="glass-surface card center invite">
            <div class="row">
                <button class="btn-primary big" type="button" onclick={prepare} disabled={busy !== ''}>
                    {$t('duel.start')}
                </button>
            </div>
            <p class="note">
                {$t('duel.guest_intro')}
                <a href={LOGIN}>{$t('nav.signin')}</a>
            </p>
        </section>
    {:else if stage === 'preparing'}
        <section class="glass-surface card center">
            {#if busy === 'prepare'}
                <p class="waiting"><span class="dot" aria-hidden="true"></span>{$t('duel.preparing')}</p>
            {:else}
                <button class="btn-primary" type="button" onclick={prepare}>{$t('duel.retry')}</button>
            {/if}
        </section>
    {:else if stage === 'write'}
        {#if duel.rounds > 0 || replay}
            <section class="glass-surface card standing">
                {#if replay}<p class="note replay">{fill($t('duel.replay_line'), { n: duel.no })}</p>{/if}
                <ExchangeStrip {duel} />
            </section>
        {/if}

        <section class="glass-surface card">
            <h2><GameIcon icon="prompt" />{$t('duel.prompt_label')}</h2>
            <p class="prompt">{prompt}</p>
            <details class="howto">
                <summary>{$t('duel.how_title')}</summary>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('duel.rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('duel.rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{fill($t('duel.rule_3'), { n: DUEL.pinHits })}</p></li>
                </ol>
                <p class="note">{$t('duel.note')}</p>
            </details>
        </section>

        <WritingSpace saveKey={PIECE_KEY} bind:story bind:working={importing} disabled={changing} oninput={() => (notice = '')} clock={{ game: 'duel', key: writing }} bind:timed={clockOn} />

        {#if candidates.length}
            <WordPicker {lang} {candidates} neutral={hers} bind:chosen disabled={held}>
                <div class="row">
                    <button
                        class="btn-primary big"
                        type="button"
                        onclick={lock}
                        disabled={held || !storyFits || chosen.length < DUEL.minRopes}
                    >
                        {busy === 'lock' ? '…' : $t('duel.lock')}
                    </button>
                    <!-- Beside the button: why it is off, while it is off; what it does, once it is on. -->
                    <span class="note">
                        {#if !storyFits}
                            {fill($t('duel.too_short'), { n: DUEL.minStoryWords })}
                        {:else if chosen.length < DUEL.minRopes}
                            {$t('duel.pick_one')}
                        {:else}
                            {$t('duel.lock_hint')}
                        {/if}
                    </span>
                </div>
                {#if spellWarned}
                    <p class="notice spell" aria-live="assertive">
                        {fill($t('duel.spell_words'), { n: spellWarned.split('|')[0], words: spellWarned.split('|')[1] || '' })}
                        {$t('duel.spell_anyway')}
                    </p>
                {/if}
                {#if notice}
                    <p class="notice" aria-live="assertive">{noticeText(notice)}</p>
                {/if}
            </WordPicker>
        {/if}

        <!-- A duel played again takes no stakes: it does not score. -->
        {#if stakeable.length && !replay}
            <section class="glass-surface card side-bets">
                <button class="door" type="button" aria-expanded={advanced} onclick={() => setAdvanced(!advanced)}>
                    <GameIcon icon="coin" size={20} />
                    {$t('duel.advanced')}
                    <span class="caret" aria-hidden="true">{advanced ? '▴' : '▾'}</span>
                </button>
                {#if advanced}
                    <div class="door-body">
                        <p class="note">{$t('duel.bet_body')}</p>
                        <p class="purse-line">{fill($t('duel.purse'), { n: purse ?? 0 })}</p>
                        {#if tally.rounds > 0}
                            <p class="note tally">{fill($t('duel.tally'), { n: tally.rounds, m: tally.points })}</p>
                        {/if}
                        <div class="row wrap">
                            <label class="bet-field">
                                <span class="note">{$t('duel.bet_word')}</span>
                                {#if betWord}
                                    <select bind:this={betSelect} use:showBetWord disabled={held}>
                                        {#each stakeable as type (type.key)}
                                            <option value={type.display}>{type.display}</option>
                                        {/each}
                                    </select>
                                {/if}
                            </label>
                            <label class="bet-field small">
                                <span class="note">{$t('duel.bet_stake')}</span>
                                <input type="number" min="1" step="1" bind:value={betStake} disabled={held} />
                            </label>
                            <button class="btn-secondary" type="button" onclick={() => placeBet('uses')} disabled={held || !betWord}>
                                {fill($t('duel.bet_uses'), { n: SIDE_BET.usesPays })}
                            </button>
                            <button class="btn-secondary" type="button" onclick={() => placeBet('absent')} disabled={held || !betWord}>
                                {fill($t('duel.bet_absent'), { n: SIDE_BET.absentPays })}
                            </button>
                        </div>
                        {#if myWagers.length}
                            <ul class="bet-list">
                                {#each myWagers as wager (wager.word + wager.side)}
                                    <li>
                                        {fill($t(wager.side === 'uses' ? 'duel.bet_on_uses' : 'duel.bet_on_absent'), { word: wager.word, n: wager.stake })}
                                    </li>
                                {/each}
                            </ul>
                        {/if}
                        {#if betNotice}
                            <p class="notice" aria-live="assertive">{noticeText(betNotice)}</p>
                        {/if}
                    </div>
                {/if}
            </section>
        {/if}
    {:else if stage === 'locked' && round}
        <section class="glass-surface card">
            {#if duel.decided}
                <p class="verdict" class:yours={duel.winner === 'you'}>
                    {fill($t(duel.winner === 'you' ? 'duel.verdict_you' : 'duel.verdict_him'), { mine: duel.mine, his: duel.his })}
                </p>
            {/if}
            {#if replay}<p class="note replay">{fill($t('duel.replay_line'), { n: duel.no })}</p>{/if}
            <p class="outcome" class:yours={exchangeWon}>
                {fill($t(exchangeWon ? 'duel.exchange_won' : 'duel.exchange_lost'), { n: round.hits, m: DUEL.pinHits })}
            </p>
            <ExchangeStrip {duel} />

            <dl class="tiles three" data-win={exchangeWon ? 'true' : undefined}>
                <div class="tile hit">
                    <dt>{$t('duel.hits')}</dt>
                    <dd class="hit">{round.hits}</dd>
                </div>
                <div class="tile">
                    <dt>{$t('duel.sent_tile')}</dt>
                    <dd>{round.ropeCount}</dd>
                </div>
                <div class="tile restrain">
                    <dt>{$t('duel.restrain')}</dt>
                    <dd>{round.muzzlePct}%</dd>
                </div>
            </dl>
            <p class="caption">
                {round.muzzlePct > 0 ? fill($t('duel.restrain_line'), { pct: round.muzzlePct }) : $t('duel.restrain_none')}
            </p>
            {#if round.craft !== null}
                <p class="caption craft">{fill($t('duel.craft_line'), { stars: craftStars, name: $t(`duel.craft.${round.craft}`) })}</p>
            {/if}
            {#if streak > 0}
                <p class="caption">{fill($t(streak === 1 ? 'duel.streak_one' : 'duel.streak'), { n: streak })}</p>
            {/if}
            {#if round.timedMinutes !== null}
                <p class="caption">{fill($t('clock.line'), { n: round.timedMinutes, time: clockReadout(round.clockSeconds ?? 0) })}</p>
            {/if}
            <div class="row">
                <button class="btn-secondary small" type="button" onclick={share}>{$t('duel.share')}</button>
                <ShareDiscord game="duel" />
                <ShareDiscord game="duel" kind="piece" resetKey={round.id} />
                {#if duel.decided}
                    <!-- Decided: another duel can be played. The first is the day's. -->
                    <span class="note">{$t(replay ? 'duel.replay_share' : 'duel.decided')}</span>
                    <button class="btn-primary small" type="button" onclick={playAgain} disabled={held}>
                        {busy === 'prepare' ? '…' : $t('duel.another')}
                    </button>
                {:else}
                    <button class="btn-primary small" type="button" onclick={playAgain} disabled={held}>
                        {busy === 'prepare' ? '…' : $t('duel.play_again')}
                    </button>
                {/if}
            </div>

            <!-- A duel played again does not score: the older layer is the day's duel's. -->
            {#if !replay}
                <!-- The older layer: points, purse and stakes, for those who want them. -->
                <button class="door" type="button" aria-expanded={advanced} onclick={() => setAdvanced(!advanced)}>
                    <GameIcon icon="coin" size={20} />
                    {$t('duel.advanced_result')}
                    <span class="caret" aria-hidden="true">{advanced ? '▴' : '▾'}</span>
                </button>
                {#if advanced}
                    <div class="door-body">
                        <p class="caption">
                            {fill($t('duel.sent_contract'), {
                                n: round.ropeCount,
                                name: $t(`duel.contract.${round.contractName}`),
                                pays: saidPays(round.pays),
                                score: round.score
                            })}
                        </p>
                        {#if round.purse !== null}
                            <p class="caption purse-line">{fill($t('duel.purse'), { n: round.purse })}</p>
                        {/if}
                        {#if round.echoBonus !== null && round.echoBonus > 0}
                            <p class="caption echo">{fill($t('duel.echo_line'), { n: round.echoBonus, m: round.echoHits ?? 0 })}</p>
                        {/if}
                        {#if round.jailbreak !== null && round.jailbreak > 0}
                            <p class="caption jailbreak">{fill($t('duel.jailbreak'), { n: round.jailbreak, m: Math.round(round.jailbreak / SIDE_BET.jailbreakPays) })}</p>
                        {/if}
                        {#each round.wagers as wager (wager.word + wager.side)}
                            {#if wager.status === 'won'}
                                <p class="caption bet won">{fill($t('duel.bet_won'), { word: wager.word, n: wager.payout })}</p>
                            {:else if wager.status === 'lost'}
                                <p class="caption bet lost">{fill($t('duel.bet_lost'), { word: wager.word, n: wager.stake })}</p>
                            {:else if wager.status === 'void'}
                                <p class="caption bet">{fill($t('duel.bet_void'), { word: wager.word, n: wager.stake })}</p>
                            {/if}
                        {/each}
                        {#if tally.rounds > 0}
                            <p class="caption tally">{fill($t('duel.tally'), { n: tally.rounds, m: tally.points })}</p>
                        {/if}
                    </div>
                {/if}
            {/if}
            <h3><GameIcon icon="send" size={30} />{$t('duel.your_words')}</h3>
            <div class="chips">
                {#each round.ropes as rope (rope.key)}
                    <span class="chip static" class:hit={rope.hit} class:miss={!rope.hit}>{rope.forms[0]}</span>
                {/each}
            </div>
        </section>

        <section class="glass-surface card">
            <h2><GameIcon icon="sappho" />{$t('duel.she_wrote')}</h2>
            <p class="note">{$t('duel.she_wrote_note')}</p>
            <MarkedPiece text={round.draft.text} spans={round.draft.spans} />
        </section>

        <RewriteCard rewrite={round.rewrite} {pass} working={busy === 'rewrite'} onask={() => rewrite()} />

        {#if !data.signedIn}
            <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
                <p>{$t('duel.guest_nudge')}</p>
                <div class="signin-links">
                    <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                    <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
                </div>
            </div>
        {/if}
    {/if}

    {#if stage === 'locked' && round}
        <section class="glass-surface card">
            <h2><GameIcon icon="board" />{$t('duel.board_title')}</h2>
            {#if board.length === 0}
                <p class="note">{$t('duel.board_empty')}</p>
            {:else}
                <!-- The board is the day's duel itself: who took which exchanges.
                     The points are not on it. -->
                <p class="note">{$t('duel.board_note')}</p>
                <ol class="board by-exchange">
                    {#each board as row, i (row.id)}
                        <li class:mine={row.mine}>
                            <span class="rank">{i + 1}</span>
                            <span class="name">
                                {row.name}
                                {#if row.mine}<small> · {$t('duel.you')}</small>{/if}
                                <ClockMark marks={row.clocks} numbered />
                            </span>
                            <span class="exchange-score" class:ahead={row.taken > row.lost}>
                                <b>{row.taken}</b>–{row.lost}
                            </span>
                        </li>
                    {/each}
                </ol>
            {/if}
        </section>
    {/if}
</div>
