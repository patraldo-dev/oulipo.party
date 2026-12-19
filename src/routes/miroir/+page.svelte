<!-- src/routes/miroir/+page.svelte
     Miroir: a daily poem out of Queneau's Cent mille milliards de poèmes — ten
     lines Gulliver wrote under one rule, six of them set in the order a player
     chooses. Three mirrors stand side by side under the name, from the lightest
     to the hardest, with no heading over them: a touch changes mirror without
     loading the page again. A line of the pool passes into the poem with a
     touch; inside the poem, an arrow up, an arrow down and a cross set the
     order. Gulliver's poem stays hidden until the player's is sent; then the
     two stand side by side, and the player chooses which to keep. Nothing here
     is scored: no board and no clock. While few people play, a player whose
     day's poem is sent may make another from the same pool: kept, and counting
     for nothing. A pool that is not written yet is asked for from here, the
     mirror on the page first and the other two after it. The door to the
     game's rooms stands in the header (MiroirRoomDoor.svelte). -->
<script>
    import { onMount } from 'svelte';
    import { page } from '$app/state';
    import { fill, t } from '#lib/i18n/index.js';
    import GameCards from '#lib/components/GameCards.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import MiroirRoomDoor from '#lib/components/MiroirRoomDoor.svelte';
    import ShareDiscord from '#lib/components/ShareDiscord.svelte';
    import { post } from '#lib/api.js';
    import { MIROIR, MIRRORS, miroirTerms } from '#lib/oulipo/miroir-rules.js';

    /** @typedef {import('#lib/oulipo/types.js').MiroirEntryView} MiroirEntryView */
    /** @typedef {import('#lib/oulipo/types.js').MiroirPoolView} MiroirPoolView */
    /** @typedef {import('#lib/oulipo/types.js').MiroirPoemView} MiroirPoemView */
    /** @typedef {import('#lib/oulipo/types.js').MiroirRoomRow} MiroirRoomRow */
    /** @typedef {{ readonly id: string, readonly name: string, readonly rule: string }} Mirror */

    let { data } = $props();

    // Snapshot loader data once to seed reactive client state cleanly.
    // svelte-ignore state_referenced_locally
    const initial = {
        locale: data.locale,
        today: data.today,
        open: String(data.open ?? ''),
        pools: /** @type {Record<string, MiroirPoolView>} */ (data.pools ?? {}),
        entries: /** @type {MiroirEntryView[]} */ (data.entries ?? []),
        gulliver: /** @type {Record<string, MiroirPoemView>} */ (data.gulliver ?? {}),
        rooms: /** @type {MiroirRoomRow[]} */ (data.rooms ?? [])
    };

    /** Reached from a room the player has just left: the page says so, and the door in the header no longer holds that room. */
    const justLeft = $derived(page.state?.left === true);

    const lang = initial.locale;
    const LOGIN = '/sign-in?redirect=%2Fmiroir';
    const SIGNUP = '/sign-up?redirect=%2Fmiroir';
    const mirrors = /** @type {readonly Mirror[]} */ (MIRRORS);
    /** The day's word and the day's letter, filled into the mirrors' rules: the same for everyone who reads the page in this language. */
    const terms = miroirTerms(initial.today, lang);
    /** The day's poem is the first; another is told by its number, from 2. */
    const DAYS_OWN = 1;
    const REMEMBER_MIRROR = 'oulipo.party:miroir:mirror';
    const PIP_NAMES = ['one', 'two', 'three'];

    /** @type {Record<string, string>} */
    const ERROR_KEYS = {
        already_submitted: 'miroir.already_submitted',
        no_poem: 'miroir.no_poem',
        first_poem_first: 'miroir.first_poem_first',
        again_limit: 'miroir.again_limit',
        miroir_limit: 'miroir.limit_reached',
        bad_order: 'miroir.bad_order',
        pool_missing: 'miroir.pool_missing',
        pool_failed: 'miroir.writing_failed',
        no_engine: 'miroir.writing_failed',
        ai_ceiling: 'miroir.writing_failed'
    };

    /** The day's pools as they come: those the page was loaded with, and those asked for since. */
    let pools = $state(initial.pools);
    /** The player's poems of the day: the one that counts in each mirror. */
    let entries = $state(initial.entries);
    /** Gulliver's poem of each mirror whose poem the player sent. */
    let gulliverPoems = $state(initial.gulliver);
    /** The mirror the page is on. */
    let mirror = $state(initial.open || mirrors[0].id);
    /** The number of the poem made again being played in a mirror, by mirror; none while it is not there. */
    let playing = $state(/** @type {Record<string, number>} */ ({}));
    /** The poem made again as it was last sent, in the mirror it was sent in. */
    let againEntry = $state(/** @type {MiroirEntryView | null} */ (null));
    /** The poem being made: the places of its lines in the pool as it is shown, in the order chosen. */
    let poem = $state(/** @type {number[]} */ ([]));
    /** The mirrors whose pool is being written, and those whose writing did not come. */
    let pending = $state(/** @type {Record<string, boolean>} */ ({}));
    let failed = $state(/** @type {Record<string, boolean>} */ ({}));
    /** Whether the page is up in a browser: nothing is kept there before it is. */
    let live = $state(false);
    let busy = $state(false);
    let againBusy = $state(false);
    let keepBusy = $state(false);
    let notice = $state('');
    let noticeIsNews = $state(false);
    /** The mirrors whose pool has been asked for already, so none is asked for twice at once. @type {Set<string>} */
    const askedFor = new Set();

    /** The mirror's own row of texts. @param {string} which */
    const mirrorOf = (which) => mirrors.find((one) => one.id === which) ?? mirrors[0];
    /** The name of a mirror, as the page's language says it. @param {string} which */
    const mirrorName = (which) => $t(mirrorOf(which).name);
    /** A mirror's rule with the day's word and letter in it. A word of two (French «Bien que») is not broken across lines. @param {string} which */
    const ruleOf = (which) => fill($t(mirrorOf(which).rule), { word: terms.first.split(' ').join('\u00a0'), letter: terms.forbidden.toUpperCase() });
    /** The day's poem of a mirror, once it is sent. @param {string} which */
    const dayPoemOf = (which) => entries.find((one) => one.mirror === which) ?? null;
    /** The dots that tell a mirror, one to three. @param {string} which */
    const pipsOf = (which) => '●'.repeat(mirrors.findIndex((one) => one.id === which) + 1);

    const thisMirror = $derived(mirrorOf(mirror));
    /** The day's poem of this mirror. */
    const dayPoem = $derived(dayPoemOf(mirror));
    /** The poem made again being played here: 1 is none. */
    const replay = $derived(playing[mirror] ?? DAYS_OWN);
    const onDay = $derived(replay <= DAYS_OWN);
    /** The poem being seen as it was sent — the day's, or one made again — or null while one is being made. */
    const viewedEntry = $derived(onDay ? dayPoem : againEntry?.mirror === mirror && againEntry.replay === replay ? againEntry : null);
    /** Gulliver's poem of the mirror being read. */
    const viewedGulliver = $derived(viewedEntry ? gulliverPoems[viewedEntry.mirror] ?? null : null);
    /** The day's pool of this mirror, in the order it is shown; null until it is written. */
    const pool = $derived(pools[mirror] ?? null);
    /** A mirror that still has its day's poem to make, other than this one. */
    const otherOpen = $derived(mirrors.find((one) => one.id !== mirror && !dayPoemOf(one.id)) ?? null);
    /** Six lines, each taken once. */
    const ready = $derived(poem.length === MIROIR.poem && new Set(poem).size === MIROIR.poem);
    /** Where this poem's draft is kept: the day's, or one made again by its number. */
    const storageKey = $derived(`oulipo.party:miroir:${lang}:${initial.today}:${mirror}${onDay ? '' : `:again:${replay}`}`);
    /** What the stage is called: the mirror's name in the day's poem, and its number in one made again. */
    const heading = $derived(onDay ? fill($t('miroir.day_heading'), { mirror: mirrorName(mirror) }) : fill($t('miroir.again_heading'), { n: replay, mirror: mirrorName(mirror) }));

    /** Card status line for Miroir itself in the row: the mirrors whose day's poem is sent, of the three. */
    const miroirLine = $derived(
        entries.length >= mirrors.length ? $t('hub.miroir_done') : entries.length > 0 ? fill($t('hub.miroir_progress'), { n: entries.length, total: mirrors.length }) : ''
    );

    /** Human-readable date for the quiet paper eyebrow, and for the line to copy. @param {string} iso */
    function formatDay(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        if (!y || !m || !d) return iso;
        try {
            return new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
        } catch {
            return iso;
        }
    }

    /** Bring back the draft of the poem being made. */
    function restoreDraft() {
        if (typeof window === 'undefined') return;
        try {
            const kept = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]');
            poem = Array.isArray(kept)
                ? kept.map(Number).filter((/** @type {number} */ place) => Number.isInteger(place) && place >= 0 && place < MIROIR.pool)
                : [];
        } catch {
            poem = [];
        }
    }

    // Persist the draft of the poem being made, so a reload never loses it.
    $effect(() => {
        if (!live || viewedEntry) return;
        const key = storageKey;
        const chosen = poem;
        try {
            if (chosen.length) window.localStorage.setItem(key, JSON.stringify(chosen));
            else window.localStorage.removeItem(key);
        } catch {
            // Storage unavailable — continue without local persistence.
        }
    });

    /**
     * Have the day's pool of a mirror written if it is not there yet. Whoever
     * asks first has it written and anyone who arrives meanwhile waits for that
     * writing; a letter left out takes the model that thinks a minute, so the
     * wait for ●●● can be long.
     * @param {string} which
     */
    async function prepare(which) {
        if (!live || askedFor.has(which) || pools[which]) return;
        askedFor.add(which);
        pending = { ...pending, [which]: true };
        const { ok, payload } = await post('/api/miroir/prepare', { mirror: which });
        pending = { ...pending, [which]: false };
        if (ok && payload?.pool?.mirror === which && Array.isArray(payload.pool.lines) && payload.pool.lines.length === MIROIR.pool) {
            // A pool written after midnight belongs to the new day: the page opens on it.
            if (payload.day && payload.day !== initial.today) {
                window.location.reload();
                return;
            }
            pools = { ...pools, [which]: /** @type {MiroirPoolView} */ (payload.pool) };
            failed = { ...failed, [which]: false };
        } else {
            failed = { ...failed, [which]: true };
        }
        askedFor.delete(which);
    }

    /** Ask again for the pool of this mirror, after its writing did not come. */
    function retryPrepare() {
        failed = { ...failed, [mirror]: false };
        void prepare(mirror);
    }

    /**
     * Open a mirror: its day's poem as it stands, or the sheet to make it. The
     * mirror is remembered in the browser, and the page's address names it, so
     * a link can open on it.
     * @param {string} which
     */
    function openMirror(which) {
        if (which === mirror) return;
        notice = '';
        noticeIsNews = false;
        mirror = which;
        try {
            window.localStorage.setItem(REMEMBER_MIRROR, which);
            window.history.replaceState(window.history.state, '', `/miroir?mirror=${which}`);
        } catch {
            // No storage, or no address to change.
        }
        if (!dayPoemOf(which)) restoreDraft();
        void prepare(which);
    }

    /** Take a line of the pool into the poem. A poem holds six, and a line once. @param {number} place */
    function addLine(place) {
        if (!pool || viewedEntry || poem.length >= MIROIR.poem || poem.includes(place)) return;
        notice = '';
        noticeIsNews = false;
        poem = [...poem, place];
    }

    /** Move a line of the poem up or down by one place. @param {number} slot @param {-1 | 1} step */
    function moveLine(slot, step) {
        const to = slot + step;
        if (to < 0 || to >= poem.length) return;
        const moved = [...poem];
        [moved[slot], moved[to]] = [moved[to], moved[slot]];
        poem = moved;
    }

    /** Take a line out of the poem; it goes back to the pool. @param {number} slot */
    function removeLine(slot) {
        poem = poem.filter((_, at) => at !== slot);
    }

    /** Empty the poem: its lines go back to the pool. */
    function clearDraft() {
        if (poem.length === 0) return;
        if (!window.confirm($t('miroir.clear_confirm'))) return;
        poem = [];
        notice = '';
        noticeIsNews = false;
    }

    /** Send the poem, the day's or one made again. Gulliver's comes back with it. */
    async function submit() {
        if (viewedEntry || busy || !ready) return;
        notice = '';
        noticeIsNews = false;
        busy = true;
        const sentMirror = mirror;
        const sentReplay = replay;
        const sentKey = storageKey;
        const dayPoemSent = onDay;
        const { ok, payload } = await post('/api/miroir/submit', { mirror: sentMirror, order: poem, replay: dayPoemSent ? 0 : sentReplay });
        busy = false;
        if (ok && Array.isArray(payload?.days) && payload?.entry?.mirror === sentMirror) {
            // A poem sent after midnight belongs to the new day: the page opens on it.
            if (payload.day && payload.day !== initial.today) {
                window.location.reload();
                return;
            }
            entries = /** @type {MiroirEntryView[]} */ (payload.days);
            if (!dayPoemSent) againEntry = /** @type {MiroirEntryView} */ (payload.entry);
            if (payload.gulliver) gulliverPoems = { ...gulliverPoems, [sentMirror]: /** @type {MiroirPoemView} */ (payload.gulliver) };
            poem = [];
            try {
                window.localStorage.removeItem(sentKey);
            } catch {
                // Storage unavailable.
            }
            notice = dayPoemSent ? 'miroir.sent_toast' : 'miroir.again_sent_toast';
            noticeIsNews = true;
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
    }

    /**
     * Keep one of the two poems as the player's choice: their own or
     * Gulliver's. It may be changed until the day is over.
     * @param {'mine' | 'gulliver'} which
     */
    async function choose(which) {
        if (!viewedEntry || keepBusy || viewedEntry.choice === which) return;
        keepBusy = true;
        const chosen = viewedEntry;
        const { ok, payload } = await post('/api/miroir/keep', { mirror: chosen.mirror, replay: chosen.replay, choice: which });
        keepBusy = false;
        if (ok && payload?.entry?.id === chosen.id) {
            const kept = /** @type {MiroirEntryView} */ (payload.entry);
            if (kept.replay > DAYS_OWN) againEntry = kept;
            else entries = entries.map((one) => (one.id === kept.id ? kept : one));
            notice = which === 'mine' ? 'miroir.kept_mine' : 'miroir.kept_gulliver';
            noticeIsNews = true;
            return;
        }
        notice = 'duel.error';
    }

    /** Ask for another poem in this mirror, after the day's: kept, and counting nothing. */
    async function playAgain() {
        if (againBusy) return;
        againBusy = true;
        notice = '';
        noticeIsNews = false;
        const which = mirror;
        const { ok, payload } = await post('/api/miroir/again', { mirror: which });
        againBusy = false;
        if (ok && payload?.mirror === which && Number.isInteger(payload.replay)) {
            playing = { ...playing, [which]: Number(payload.replay) };
            againEntry = null;
            restoreDraft();
            void prepare(which);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
        }
    }

    /** Back from a poem made again to the day's own: its result, its choice and its sharing. */
    function backToDay() {
        const rest = { ...playing };
        delete rest[mirror];
        playing = rest;
        againEntry = null;
        notice = '';
        noticeIsNews = false;
        if (!dayPoem) restoreDraft();
        else poem = [];
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /** Spoiler-free share line for today: the mirrors, the order of each poem alone and which of the two was kept — never a line of the pool. */
    function buildShareResult() {
        return [
            `oulipo.party · Miroir · ${formatDay(initial.today)}`,
            ...mirrors.map((one) => {
                const sent = dayPoemOf(one.id);
                if (!sent) return `${pipsOf(one.id)} ${mirrorName(one.id)} · ⬜`;
                const kept = sent.choice === 'mine' || sent.choice === 'gulliver' ? ` · ${$t(sent.choice === 'mine' ? 'miroir.share_mine' : 'miroir.share_gulliver')}` : '';
                return `${pipsOf(one.id)} ${mirrorName(one.id)} · ${sent.order.join('·')}${kept}`;
            }),
            `${location.origin}/miroir`
        ].join('\n');
    }

    /** @param {string} text @param {string} copiedKey */
    async function deliverShare(text, copiedKey) {
        if (entries.length === 0) return;
        notice = '';
        noticeIsNews = false;
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · Miroir · ${initial.today}`, text });
                return;
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(text);
            notice = copiedKey;
            noticeIsNews = true;
        } catch {
            notice = 'duel.copy_failed';
            noticeIsNews = false;
        }
    }

    function shareResult() {
        return deliverShare(buildShareResult(), 'duel.copied');
    }

    onMount(() => {
        // The address names the mirror to open on; without one, the one the browser remembers.
        if (!initial.open) {
            try {
                const remembered = window.localStorage.getItem(REMEMBER_MIRROR);
                if (remembered && mirrors.some((one) => one.id === remembered)) mirror = remembered;
            } catch {
                // Storage unavailable.
            }
        }
        if (!dayPoemOf(mirror)) restoreDraft();
        live = true;
        // The mirror on the page is written first; the other two follow, so a change of mirror does not wait.
        void prepare(mirror);
        window.setTimeout(() => {
            for (const one of mirrors) void prepare(one.id);
        }, 1200);
    });
</script>

<svelte:head>
    <title>{$t('hub.miroir_title')} — oulipo.party</title>
    <meta name="description" content={$t('miroir.tagline')} />
</svelte:head>

<div class="game-page miroir-page">
    <GameCards active="miroir" status={{ miroir: miroirLine }} />

    <header class="head miroir-head">
        <GameIcon icon="miroir" size={64} />
        <div>
            <p class="paper-date miroir-date">{formatDay(initial.today)}</p>
            <h1>{$t('hub.miroir_title')}</h1>
            <p class="tagline">{$t('miroir.tagline')}</p>
        </div>
        <!-- The door to the rooms: a touch starts one, a code joins one, and the rooms this player is in are the way back. -->
        <MiroirRoomDoor rooms={initial.rooms} news={justLeft ? 'siege.left' : ''} />
    </header>

    <!-- ── The three mirrors, side by side; no heading over them ── -->
    <nav class="miroir-mirrors" aria-label={$t('miroir.mirrors_label')}>
        {#each mirrors as one, idx (one.id)}
            {@const chosen = one.id === mirror}
            {@const sent = dayPoemOf(one.id)}
            <button type="button" class="miroir-mirror" class:active={chosen} aria-pressed={chosen} onclick={() => openMirror(one.id)}>
                <span class="pips" aria-hidden="true">{'●'.repeat(idx + 1)}</span>
                <span class="visually-hidden">{$t(`miroir.pips_${PIP_NAMES[idx]}`)} — </span>
                <strong>{$t(one.name)}</strong>
                <small class="rule">{ruleOf(one.id)}</small>
                {#if sent}
                    <small class="won">{$t('miroir.done')}</small>
                {/if}
            </button>
        {/each}
    </nav>

    {#if notice}
        <p class="notice" class:news={noticeIsNews} aria-live="polite">{$t(notice)}</p>
    {/if}

    {#if viewedEntry}
        <!-- ── The poem as it was sent, beside Gulliver's, and the choice between them ── -->
        <section class="glass-surface card miroir-done">
            <div class="miroir-banner">
                <span class="miroir-tile small" aria-hidden="true">
                    <span class="pips">{pipsOf(viewedEntry.mirror)}</span>
                </span>
                <div class="miroir-banner-text">
                    <h2>
                        {#if viewedEntry.replay <= DAYS_OWN}
                            {fill($t('miroir.day_heading'), { mirror: mirrorName(viewedEntry.mirror) })}
                        {:else}
                            {fill($t('miroir.again_heading'), { n: viewedEntry.replay, mirror: mirrorName(viewedEntry.mirror) })}
                        {/if}
                    </h2>
                    <p class="miroir-rule-line">
                        {ruleOf(viewedEntry.mirror)}
                        {#if viewedEntry.replay > DAYS_OWN}
                            <span class="miroir-again">{$t('miroir.again_line')}</span>
                        {/if}
                    </p>
                </div>
            </div>

            <div class="miroir-two">
                <div class="miroir-one" class:kept={viewedEntry.choice === 'mine'}>
                    <h3>{$t('miroir.your_poem')}</h3>
                    <ol class="miroir-verses">
                        {#each viewedEntry.poem as line, i (i)}
                            <li><b class="n">{viewedEntry.order[i]}</b><span>{line}</span></li>
                        {/each}
                    </ol>
                </div>
                {#if viewedGulliver}
                    <div class="miroir-one" class:kept={viewedEntry.choice === 'gulliver'}>
                        <h3>{$t('miroir.gullivers')}</h3>
                        <ol class="miroir-verses">
                            {#each viewedGulliver.poem as line, i (i)}
                                <li><b class="n">{viewedGulliver.order[i]}</b><span>{line}</span></li>
                            {/each}
                        </ol>
                    </div>
                {/if}
            </div>

            {#if viewedGulliver}
                <p class="miroir-choice-title">{$t('miroir.choice_title')}</p>
                <div class="miroir-keeps" role="group" aria-label={$t('miroir.choice_title')}>
                    <button type="button" class="btn-secondary small" class:chosen={viewedEntry.choice === 'mine'} aria-pressed={viewedEntry.choice === 'mine'} disabled={keepBusy} onclick={() => choose('mine')}>
                        {$t('miroir.keep_mine')}
                    </button>
                    <button type="button" class="btn-secondary small" class:chosen={viewedEntry.choice === 'gulliver'} aria-pressed={viewedEntry.choice === 'gulliver'} disabled={keepBusy} onclick={() => choose('gulliver')}>
                        {$t('miroir.keep_gulliver')}
                    </button>
                </div>
            {/if}

            <div class="reveal-actions">
                {#if viewedEntry.replay <= DAYS_OWN}
                    {#if otherOpen}
                        <button type="button" class="btn-primary" onclick={() => openMirror(otherOpen.id)}>
                            {fill($t('miroir.next_mirror'), { mirror: $t(otherOpen.name) })}
                        </button>
                    {/if}
                    <button type="button" class={otherOpen ? 'btn-secondary' : 'btn-primary'} onclick={shareResult}>
                        {$t('smuggle.share_result')}
                    </button>
                    <ShareDiscord game="miroir" resetKey={entries.map((one) => one.id).join('|')} small={false} />
                    <button type="button" class="btn-secondary" onclick={playAgain} disabled={againBusy}>
                        {$t('miroir.again')}
                    </button>
                {:else}
                    <!-- A poem made again shares nothing: only the way back to the day's. -->
                    <button type="button" class="btn-secondary" onclick={backToDay}>{$t('miroir.back_to_day')}</button>
                    <button type="button" class="btn-primary" onclick={playAgain} disabled={againBusy}>
                        {$t('miroir.again')}
                    </button>
                {/if}
            </div>
        </section>
    {:else}
        <!-- ── The stage of making: the mirror's banner, then the poem above and the pool under it ── -->
        <section class="paper-stage miroir-stage" role="group" aria-label={heading}>
            <div class="miroir-banner">
                <span class="miroir-tile small" aria-hidden="true">
                    <span class="pips">{pipsOf(mirror)}</span>
                </span>
                <div class="miroir-banner-text">
                    <h2>{heading}</h2>
                    <p class="miroir-rule-line">
                        {ruleOf(mirror)}
                        {#if !onDay}
                            <span class="miroir-again">{$t('miroir.again_line')}</span>
                        {/if}
                    </p>
                    {#if pool?.subject}
                        <p class="miroir-subject">{$t('miroir.subject')} {pool.subject}</p>
                    {/if}
                </div>
            </div>

            {#if !pool}
                <p class="paper-waiting" aria-live="polite">
                    <span class="dot" aria-hidden="true"></span>
                    {#if failed[mirror]}
                        <span>{$t('miroir.writing_failed')}</span>
                        <button type="button" class="btn-secondary small" onclick={retryPrepare}>{$t('miroir.retry')}</button>
                    {:else}
                        <span>{$t('miroir.writing')}</span>
                    {/if}
                </p>
            {:else}
                <div class="miroir-sheet">
                    <!-- The poem being made: its lines so far in their order, each with the number it has in the pool; a slot stands empty while the poem is short of six. -->
                    <section class="miroir-part" aria-label={$t('miroir.your_poem')}>
                        <h3>{fill($t('miroir.your_poem_count'), { n: poem.length })}</h3>
                        <ol class="miroir-verses build">
                            {#each poem as place, slot (slot)}
                                <li class="miroir-verse">
                                    <b class="n">{place + 1}</b>
                                    <span class="miroir-text">{pool.lines[place]}</span>
                                    <span class="moves">
                                        <button type="button" class="move" disabled={slot === 0} onclick={() => moveLine(slot, -1)} aria-label={`${$t('miroir.up')} · ${fill($t('miroir.line_n'), { n: slot + 1 })}`}><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 13V3.5M3.5 8 8 3.5 12.5 8" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
                                        <button type="button" class="move" disabled={slot === poem.length - 1} onclick={() => moveLine(slot, 1)} aria-label={`${$t('miroir.down')} · ${fill($t('miroir.line_n'), { n: slot + 1 })}`}><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 3v9.5M3.5 8 8 12.5 12.5 8" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
                                        <button type="button" class="move cross" onclick={() => removeLine(slot)} aria-label={`${$t('miroir.remove')} · ${fill($t('miroir.line_n'), { n: slot + 1 })}`}><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
                                    </span>
                                </li>
                            {/each}
                            {#if poem.length < MIROIR.poem}
                                <li class="miroir-verse empty" aria-hidden="true"><span class="miroir-text">{$t('miroir.empty_slot')}</span></li>
                            {/if}
                        </ol>
                    </section>

                    <!-- The pool: ten lines in the order they are shown; a touch takes one into the poem, and one taken is marked where it was touched. -->
                    <section class="miroir-part" aria-label={$t('miroir.pool')}>
                        <h3>{$t('miroir.pool')}</h3>
                        <p class="miroir-hint">{$t('miroir.pool_hint')}</p>
                        <ol class="miroir-lines">
                            {#each pool.lines as line, place (place)}
                                {@const taken = poem.includes(place)}
                                <li>
                                    <button
                                        type="button"
                                        class="miroir-line"
                                        class:taken
                                        disabled={taken || poem.length >= MIROIR.poem}
                                        aria-label={taken ? $t('miroir.in_poem') : fill($t('miroir.add'), { n: place + 1 })}
                                        onclick={() => addLine(place)}
                                    >
                                        <b class="n">{place + 1}</b>
                                        <span class="miroir-text">{line}</span>
                                        <span class="plus" aria-hidden="true">{taken ? '✓' : '+'}</span>
                                    </button>
                                </li>
                            {/each}
                        </ol>
                    </section>
                </div>

                <div class="paper-foot" class:quiet={poem.length === 0}>
                    <div class="paper-stats">
                        {#if poem.length > 0}
                            <button type="button" class="text-link" onclick={clearDraft} disabled={busy}>{$t('miroir.clear')}</button>
                        {/if}
                    </div>
                    <div class="paper-send">
                        {#if !onDay}
                            <!-- A poem made again shares nothing: only the way back to the day's. -->
                            <button type="button" class="btn-secondary small" onclick={backToDay}>{$t('miroir.back_to_day')}</button>
                        {:else if entries.length > 0}
                            <button type="button" class="btn-secondary small" onclick={shareResult}>{$t('smuggle.share_result')}</button>
                            <ShareDiscord game="miroir" resetKey={entries.map((one) => one.id).join('|')} />
                        {/if}
                        <button type="button" class="btn-primary" disabled={!ready || busy} onclick={submit}>
                            {$t(busy ? 'vanish.locking' : 'miroir.send')}
                        </button>
                    </div>
                </div>
            {/if}
        </section>
    {/if}

    {#if onDay && entries.length > 0 && !data.signedIn}
        <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
            <p>{$t('miroir.guest_nudge')}</p>
            <div class="signin-links">
                <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
            </div>
        </div>
    {/if}
</div>
