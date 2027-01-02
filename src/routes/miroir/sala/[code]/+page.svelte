<!-- src/routes/miroir/sala/[code]/+page.svelte
     A room of Miroir: the daily poem as a room makes it. Whoever is in the
     room may open a round, by two with the room open at least; each round
     plays the next of the day's three mirrors. Each player writes three lines
     under it, unseen by the others, and Gulliver brings three of the day's
     pool. When every player with the room open has sent their lines, the
     lines stand together with no name on them and each makes a poem of six;
     when every one has sent their poem, the poems stand side by side with
     every line credited, and each votes for the best poem and the best line
     that are not their own. Whoever runs the room may close a phase whatever
     is done.

     The room itself — its code, who is in it, who runs it — is as Sneakle's
     and Basta's. The page asks after the room while another has it open.
     Leaving the room takes the player back to /miroir, where the door to the
     rooms stands in the header and the room they left is no longer a chip. -->
<script>
    import { onMount, tick } from 'svelte';
    import { goto } from '$app/navigation';
    import { fill, t } from '#lib/i18n/index.js';
    import GameBar from '#lib/components/GameBar.svelte';
    import RoomChat from '#lib/components/RoomChat.svelte';
    import RoomVoice from '#lib/components/RoomVoice.svelte';
    import GameIcon from '#lib/components/GameIcon.svelte';
    import RoomMembers from '#lib/components/RoomMembers.svelte';
    import RoomShare from '#lib/components/RoomShare.svelte';
    import MiroirRoomLines from '#lib/components/MiroirRoomLines.svelte';
    import { MIROIR, MIRRORS, miroirTerms } from '#lib/oulipo/miroir-rules.js';
    import { ROOM, mirrorOfRound, pipsOf } from '#lib/oulipo/miroir-room-rules.js';
    import { SNEAK } from '#lib/oulipo/sneak-rules.js';
    import { post } from '#lib/api.js';
    import { newlyLocked, nothingLocked } from '#lib/announce.js';
    import { toast } from '#lib/toasts.js';

    /** @typedef {import('#lib/oulipo/types.js').MiroirRoomView} MiroirRoomView */
    /** @typedef {NonNullable<MiroirRoomView['round']>} Round */
    /** @typedef {import('#lib/oulipo/types.js').MiroirRoomLineView} LineView */
    /** @typedef {'noRoom' | 'error' | 'removed' | 'join' | 'room'} Stage */
    /** @typedef {MiroirRoomView['status']} Phase */
    /** @typedef {'' | 'join' | 'open' | 'write' | 'poem' | 'vote' | 'close' | 'act'} Busy */
    /** @typedef {{ locale: import('#lib/oulipo/types.js').Lang, members: number, full: boolean, status: Phase }} Preview */
    /** @typedef {{ first: string, forbidden: string }} Terms */

    let { data } = $props();

    // svelte-ignore state_referenced_locally
    const CODE = data.code;
    const HERE = '/miroir/sala';
    const ROOM_URL = `${HERE}/${CODE}`;
    const LOGIN = `/sign-in?redirect=${encodeURIComponent(ROOM_URL)}`;
    const SIGNUP = `/sign-up?redirect=${encodeURIComponent(ROOM_URL)}`;

    /** The loader's answer, read once. */
    // svelte-ignore state_referenced_locally
    const start = {
        locale: data.locale,
        view: /** @type {MiroirRoomView | null} */ (data.view ?? null),
        preview: /** @type {Preview | null} */ (data.preview ?? null),
        error: String(data.error ?? '')
    };

    /** What the server's error codes mean to a player. @type {Record<string, string>} */
    const ERROR_KEYS = {
        ai_ceiling: 'ai.resting',
        too_many_attempts: 'siege.too_many_attempts',
        too_many_rooms: 'siege.too_many_rooms',
        room_full: 'siege.room_full',
        no_room: 'sneak.no_room',
        no_round: 'duel.error',
        not_a_member: 'siege.not_a_member',
        not_host: 'sneak.not_host',
        no_member: 'sneak.no_member',
        host_here: 'sneak.host_here',
        already_host: 'sneak.you_run',
        round_open: 'sneak.next_open',
        nobody_here: 'sneak.next_alone',
        too_many_rounds: 'sneak.next_limit',
        round_closed: 'miroir.room_round_closed',
        already_sent: 'miroir.room_already_sent',
        bad_lines: 'miroir.room_line_refused',
        line_refused: 'miroir.room_line_refused',
        bad_order: 'miroir.bad_order',
        bad_vote: 'miroir.room_bad_vote',
        own_vote: 'miroir.room_own_vote',
        no_vote: 'miroir.room_no_vote',
        nobody_wrote: 'miroir.room_nobody_wrote'
    };

    const NEWS = new Set(['sneak.code_copied', 'sneak.link_copied', 'miroir.room_vote_sent']);

    /** What each phase asks of a player, as the round's players tell it, and what is said when another has done it. */
    const DEED = /** @type {Record<string, 'wrote' | 'made' | 'voted'>} */ ({ writing: 'wrote', assembling: 'made', voting: 'voted' });
    const DID = /** @type {Record<string, string>} */ ({ writing: 'miroir.room_wrote', assembling: 'miroir.room_made', voting: 'miroir.room_voted' });
    const DOING = /** @type {Record<string, string>} */ ({ writing: 'miroir.room_writing', assembling: 'miroir.room_assembling', voting: 'miroir.room_voting' });
    const DONE_TOAST = /** @type {Record<string, string>} */ ({ writing: 'miroir.room_lines_toast', assembling: 'miroir.room_poem_toast', voting: 'miroir.room_vote_toast' });

    /** Where what this player wrote in a round is kept in their own browser, one round apart from the next. @param {string} roundId @param {'lines' | 'poem'} what */
    const keptKey = (roundId, what) => `oulipo.party:miroir:room:${CODE}:${roundId}:${what}`;
    /**
     * What was kept before this page was loaded, if anything.
     * @param {string} roundId @param {'lines' | 'poem'} what
     * @returns {unknown}
     */
    function keptOf(roundId, what) {
        try {
            return JSON.parse(localStorage.getItem(keptKey(roundId, what)) ?? 'null');
        } catch {
            return null;
        }
    }
    /** Keep something under its key, or let it go. @param {string} key @param {string | null} value */
    function keep(key, value) {
        try {
            if (value) localStorage.setItem(key, value);
            else localStorage.removeItem(key);
        } catch {
            // A browser that refuses storage keeps nothing; the rest works.
        }
    }
    /** Three lines as they were kept. @param {unknown} kept */
    const threeLines = (kept) => (Array.isArray(kept) ? [0, 1, 2].map((at) => String(kept[at] ?? '')) : []);
    /** Places of a pool as they were kept: each once, none out of it. @param {unknown} kept @param {number} size */
    const placesOf = (kept, size) => (Array.isArray(kept) ? [...new Set(kept.map(Number))].filter((place) => Number.isInteger(place) && place >= 0 && place < size) : []);

    /** True once the room has said this player is no longer in it: they left it elsewhere, or were taken out. */
    let apart = $state(false);
    let view = $state(/** @type {MiroirRoomView | null} */ (start.view));
    let failure = $state(start.error);
    /** The round the page shows, and its phase as the page last showed it. */
    let roundShown = $state(start.view?.round?.id ?? '');
    let phaseShown = $state(/** @type {Phase} */ (start.view?.status ?? 'idle'));
    /** My three lines as written, and whether all three hold the mirror. They start as whatever was kept, for this round. They start so once. */
    // svelte-ignore state_referenced_locally
    let draft = $state(/** @type {string[]} */ (threeLines(keptOf(roundShown, 'lines'))));
    let draftReady = $state(false);
    /** The poem being made: the places of its lines in the pool as it is shown, in the order chosen. */
    // svelte-ignore state_referenced_locally
    let poem = $state(/** @type {number[]} */ (placesOf(keptOf(roundShown, 'poem'), MIROIR.pool)));
    /** The vote being made: the poem held best, and the line held best. */
    let pickPoem = $state('');
    let pickLine = $state(/** @type {number | null} */ (null));
    let busy = $state(/** @type {Busy} */ (''));
    /** i18n key of the last message shown, and the player it names, if any. */
    let notice = $state('');
    let who = $state('');
    /** A line of mine the server did not let pass: its place, and why. */
    let refused = $state(/** @type {{ at: number, said: string } | null} */ (null));
    let pollTimer = $state(/** @type {number | undefined} */ (undefined));
    /** True while the room is being asked about, so that asks do not pile up. */
    let asking = false;
    /** The round and its phase, to bring the stage to the top of the screen when they change. */
    let stageEl = $state();

    const stage = $derived.by(() => {
        if (apart) return /** @type {Stage} */ ('removed');
        if (failure) return /** @type {Stage} */ ('error');
        if (!view) return start.preview ? /** @type {Stage} */ ('join') : /** @type {Stage} */ ('noRoom');
        return /** @type {Stage} */ ('room');
    });

    const round = $derived(view?.round ?? null);
    const phase = $derived(view?.status ?? 'idle');
    const underWay = $derived(phase === 'writing' || phase === 'assembling' || phase === 'voting');
    /** The mirror of the round shown. */
    const mirror = $derived(MIRRORS.find((one) => one.id === round?.mirror) ?? MIRRORS[0]);
    /** My three lines as the server keeps them: none while I am writing. */
    const myLines = $derived(round?.mine.lines ?? []);
    const myLinesSent = $derived(myLines.some(Boolean));
    /** Six lines, each taken once. */
    const poemReady = $derived(poem.length === MIROIR.poem && new Set(poem).size === MIROIR.poem);
    /** Whether I lead the round: the most points, and more than none. */
    const iLead = $derived.by(() => {
        const most = Math.max(0, ...(round?.points ?? []).map((one) => one.points));
        return most > 0 && Boolean(round?.points.some((one) => one.mine && one.points === most));
    });

    /** A line of the round's pool by the place it is shown in, or null. @param {number} place */
    const lineAt = (place) => round?.pool[place] ?? null;
    /** A mirror's rule with the day's word and letter in it. A word of two (French «Bien que») is not broken across lines. @param {string} id @param {Terms} terms */
    const ruleOf = (id, terms) => fill($t(MIRRORS.find((one) => one.id === id)?.rule ?? ''), { word: terms.first.split(' ').join('\u00a0'), letter: terms.forbidden.toUpperCase() });
    /** @param {string} id */
    const mirrorName = (id) => $t(MIRRORS.find((one) => one.id === id)?.name ?? '');
    const roundRule = $derived(round ? ruleOf(round.mirror, round.terms) : '');
    /** The mirror the next round would play, and its rule in the day's terms. */
    const next = $derived.by(() => {
        const id = mirrorOfRound((round?.no ?? 0) + 1);
        return { pips: pipsOf(id), name: mirrorName(id), rule: ruleOf(id, round?.terms ?? miroirTerms(view?.date ?? '', view?.locale ?? start.locale)) };
    });

    /** The room's list, as RoomMembers shows it: each with what they are doing in the round. */
    const roster = $derived(
        (view?.members ?? []).map((member) => {
            const played = view?.round?.players.find((one) => one.userId === member.userId);
            const deed = DEED[phase];
            const did = Boolean(deed && played?.[deed]);
            return {
                userId: member.userId,
                name: member.name,
                host: member.host,
                mine: member.mine,
                here: member.here,
                locked: did,
                state: !member.here ? $t('sneak.away') : !deed ? '' : did ? $t(DID[phase]) : $t(DOING[phase])
            };
        })
    );

    /** Whoever would run the room if this player left it. */
    const afterMe = $derived(view?.members.find((one) => !one.mine) ?? null);

    /** Several names as one line says them: this one, that one and the other. @param {string[]} names */
    const together = (names) => new Intl.ListFormat(start.locale, { style: 'long', type: 'conjunction' }).format(names);

    /** The words of a message, with its numbers and names filled in. @param {string} key */
    function noticeText(key) {
        return fill($t(key), { n: key === 'siege.too_many_rooms' ? SNEAK.roomsPerMember : ROOM.maxPlayers, code: CODE, name: who, limit: ROOM.roundsPerDay });
    }

    /** Call one of the room's endpoints. @param {string} path @param {unknown} [body] */
    const call = (path, body) => post(`/api/miroir/room/${path}`, body);

    /** What the page has seen done of a round's phases, as it has seen them come. */
    const doneSeen = nothingLocked();
    /** True until the room has been taken for the first time: what stands then was there already. */
    let prime = true;
    /** True from the touch that closes a phase by hand until the room is taken after it. */
    let closedByMe = false;

    /**
     * Take the room as the server now gives it, and give it back as what it
     * is. Another round starts from nothing but what was kept of it. What
     * another did while the page was open is said at the foot of the page.
     * @param {any} payload
     */
    function take(payload) {
        const id = String(payload?.round?.id ?? '');
        const status = /** @type {Phase} */ (payload?.status ?? 'idle');
        const before = { id: roundShown, phase: phaseShown };
        if (id !== before.id) {
            roundShown = id;
            notice = '';
            refused = null;
            draft = threeLines(keptOf(id, 'lines'));
            poem = placesOf(keptOf(id, 'poem'), payload?.round?.pool?.length ?? MIROIR.pool);
            pickPoem = '';
            pickLine = null;
        }
        if (status !== before.phase) {
            pickPoem = String(payload?.round?.mine?.votes?.poem ?? '');
            pickLine = payload?.round?.mine?.votes?.line ?? null;
            // The vote may no longer be changed once the voting is over.
            if (notice === 'miroir.room_vote_sent') notice = '';
        }
        view = payload;
        phaseShown = status;

        const first = prime;
        prime = false;
        // A round opened by another while the page was open is said; so is a phase that closed.
        // Whoever closed the phase by hand knows: the toast is for the others.
        const byMyHand = closedByMe;
        closedByMe = false;
        if (id && id === before.id && status !== before.phase && before.phase !== 'idle' && !first && !byMyHand) toast($t(`miroir.room_closed_${before.phase}`));
        if (id && id !== before.id && status !== 'done' && !first) toast(fill($t('miroir.room_opened_toast'), { no: payload?.round?.no, mirror: `${pipsOf(String(payload?.round?.mirror ?? ''))} ${mirrorName(String(payload?.round?.mirror ?? ''))}` }));
        // What another has done of the phase while the page was open is said at the foot of the page; what was done before is silent.
        const deed = DEED[status];
        if (deed) {
            /** @type {{ userId: unknown, name: unknown, mine?: boolean, wrote?: boolean, made?: boolean, voted?: boolean }[]} */
            const played = payload?.round?.players ?? [];
            /** @type {{ userId: string, name: string, locked: boolean, mine?: boolean }[]} */
            const players = played.map((one) => ({ userId: String(one.userId), name: String(one.name), locked: Boolean(one[deed]), mine: Boolean(one.mine) }));
            if (first) {
                doneSeen.round = `${id}:${status}`;
                doneSeen.ids.clear();
                for (const one of players) if (one.locked) doneSeen.ids.add(one.userId);
            } else {
                for (const name of newlyLocked(players, doneSeen, `${id}:${status}`)) toast(fill($t(DONE_TOAST[status]), { name }));
            }
        }
        return /** @type {MiroirRoomView} */ (payload);
    }

    /** The room has said this player is no longer in it. */
    function setApart() {
        stopPolling();
        apart = true;
    }

    const stopPolling = () => {
        window.clearTimeout(pollTimer);
        pollTimer = undefined;
    };

    /** Ask again when it is time: while a round is under way, and now and then once it is over. */
    function askAgain() {
        stopPolling();
        if (!view || apart || failure) return;
        // With another player's page open, soon: a round may be opened at any moment. Alone, seldom.
        const wait = underWay ? ROOM.pollMs : view.members.some((one) => !one.mine && one.here) ? SNEAK.pollMs : SNEAK.idlePollMs;
        pollTimer = window.setTimeout(ask, wait);
    }

    /**
     * Ask how the room stands, and go on asking while the page is open: to
     * learn of a round opened, of a phase closed, of who runs the room, and of
     * having been taken out. A hidden tab does not ask; it starts again when
     * it is shown.
     */
    async function ask() {
        pollTimer = undefined;
        // Another ask is on its way, the tab is hidden, or an action is speaking for the page: each of them asks again when it is done.
        if (apart || failure || asking || document.hidden || busy !== '') return;
        asking = true;
        try {
            const { ok, payload } = await call('state', { code: CODE });
            if (ok && payload?.code) take(payload);
            else failed(String(payload?.error ?? ''));
        } finally {
            asking = false;
        }
        askAgain();
    }

    /** The room refused, or failed: said in words. Only a room that is no longer there, or that one is no longer in, stops the asking. @param {string} error */
    function failed(error) {
        if (error === 'not_a_member') return setApart();
        if (error === 'no_room') {
            stopPolling();
            failure = 'sneak.no_room';
            return;
        }
        notice = ERROR_KEYS[error] ?? 'duel.error';
    }

    /** The page's first ask: it carries the round as far as it will go. */
    async function refresh() {
        const { ok, payload } = await call('state', { code: CODE });
        if (ok && payload?.code) {
            take(payload);
            askAgain();
        } else {
            failed(String(payload?.error ?? ''));
        }
    }

    /** Enter the room. Whoever comes in while a round is under way is waited for from whatever it asks then. */
    async function enter() {
        busy = 'join';
        notice = '';
        const { ok, payload } = await call('join', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            askAgain();
        } else {
            notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        }
    }

    /** Open the room's next round, in the next of the day's mirrors: anybody in the room may. */
    async function openRound() {
        if (!view?.canOpen || busy !== '') return;
        busy = 'open';
        notice = '';
        const { ok, payload } = await call('open', { code: CODE });
        busy = '';
        if (ok && payload?.code) take(payload);
        else failed(String(payload?.error ?? ''));
        askAgain();
    }

    /** Why the server did not let a line pass, in the words the page uses as it is typed. @param {string} reason @param {Terms} terms */
    function lineWhy(reason, terms) {
        if (reason === 'long') return fill($t('miroir.room_why_long'), { n: MIROIR.maxLineChars });
        if (reason === 'first') return fill($t('miroir.room_why_first'), { word: terms.first });
        if (reason === 'letter') return fill($t('miroir.room_why_letter'), { letter: terms.forbidden.toUpperCase() });
        if (reason === 'unknown') return $t('miroir.room_why_unknown');
        if (reason === 'again') return $t('miroir.room_why_again');
        return $t('miroir.room_why_words');
    }

    /** What the lines component gives back as they are written. @param {string[]} lines @param {boolean} ready */
    function written(lines, ready) {
        draft = lines;
        draftReady = ready;
    }

    /** Send my three lines. They are nobody's to change once sent. */
    async function sendLines() {
        const shown = round;
        if (!shown || myLinesSent || !draftReady || busy !== '') return;
        busy = 'write';
        notice = '';
        refused = null;
        const { ok, payload } = await call('write', { code: CODE, roundId: shown.id, lines: draft });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            draft = threeLines(null);
        } else if (payload?.error === 'not_a_member') {
            setApart();
        } else {
            if (payload?.error === 'line_refused') {
                const [place, reason] = String(payload?.detail ?? '').split(':');
                refused = { at: Number(place), said: lineWhy(String(reason), shown.terms) };
            }
            // A line the server did not let pass is said under it; anything else is worth trying again.
            notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
            await ask();
        }
        askAgain();
    }

    /** Take a line of the pool into the poem. A poem holds six, and a line once. @param {number} place */
    function addLine(place) {
        if (myPoem || poem.length >= MIROIR.poem || poem.includes(place)) return;
        notice = '';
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
    }

    /** My poem as the server keeps it: null while I am making it. */
    const myPoem = $derived(round?.mine.poem ?? null);

    /** Send my poem: six places of the pool as it is shown, each taken once. */
    async function sendPoem() {
        const shown = round;
        if (!shown || myPoem || !poemReady || busy !== '') return;
        busy = 'poem';
        notice = '';
        const { ok, payload } = await call('poem', { code: CODE, roundId: shown.id, order: poem });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            poem = [];
        } else if (payload?.error === 'not_a_member') {
            setApart();
        } else {
            // A poem that came too late, or a round that is not this player's, is read off the room as it now stands; anything else is worth trying again.
            notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
            await ask();
        }
        askAgain();
    }

    /** Send my vote: the poem held best and the line held best, never one of my own. */
    async function sendVote() {
        const shown = round;
        if (!shown || (!pickPoem && pickLine === null) || busy !== '') return;
        busy = 'vote';
        notice = '';
        const { ok, payload } = await call('vote', { code: CODE, roundId: shown.id, poem: pickPoem || null, line: pickLine });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            if (view?.status === 'voting') notice = 'miroir.room_vote_sent';
        } else if (payload?.error === 'not_a_member') {
            setApart();
        } else {
            notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
            await ask();
        }
        askAgain();
    }

    /** Close the round's phase, as whoever runs the room may, whatever is done. */
    async function closePhase() {
        if (!view?.canClose || !underWay || busy !== '') return;
        if (!window.confirm($t(`miroir.room_close_${phase}_confirm`))) return;
        busy = 'close';
        notice = '';
        const { ok, payload } = await call('close', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            closedByMe = true;
            take(payload);
        } else if (payload?.error === 'not_a_member') setApart();
        else notice = ERROR_KEYS[String(payload?.error ?? '')] ?? 'duel.error';
        askAgain();
    }

    async function leave() {
        // Whoever runs the room says who will run it after them.
        const ask = view?.host && afterMe ? fill($t('sneak.leave_run'), { name: afterMe.name }) : $t('siege.leave_confirm');
        if (!window.confirm(ask)) return;
        busy = 'act';
        const { ok, payload } = await call('leave', { code: CODE });
        busy = '';
        if (ok) goto('/miroir', { state: { left: true } });
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
    }

    /** Take a player out of the room, as whoever runs it may: what they sent stays in the round. @param {{ userId: string, name: string }} member */
    async function kickOne(member) {
        if (!window.confirm(fill($t('sneak.kick_confirm'), { name: member.name }))) return;
        busy = 'act';
        const { ok, payload } = await call('kick', { code: CODE, target: member.userId });
        busy = '';
        if (ok && payload?.code) take(payload);
        else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        askAgain();
    }

    /** Hand the room to another of its players. @param {{ userId: string, name: string }} member */
    async function handTo(member) {
        if (!window.confirm(fill($t('sneak.hand_confirm'), { name: member.name }))) return;
        busy = 'act';
        const { ok, payload } = await call('host', { code: CODE, target: member.userId });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            who = member.name;
            notice = 'sneak.handed';
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        askAgain();
    }

    /** Take the room from whoever ran it and has not been seen for a while. */
    async function takeOver() {
        if (!window.confirm($t('sneak.take_confirm'))) return;
        busy = 'act';
        const { ok, payload } = await call('host', { code: CODE });
        busy = '';
        if (ok && payload?.code) {
            take(payload);
            notice = 'sneak.taken';
        } else notice = ERROR_KEYS[payload?.error] ?? 'duel.error';
        askAgain();
    }

    async function copyCode() {
        try {
            await navigator.clipboard.writeText(CODE);
            notice = 'sneak.code_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    async function copyLink() {
        try {
            await navigator.clipboard.writeText(`${location.origin}${ROOM_URL}`);
            notice = 'sneak.link_copied';
        } catch {
            notice = 'siege.copy_failed';
        }
    }

    // Kept as they are written, under their round; nothing leaves the browser until it is sent.
    $effect(() => {
        if (!roundShown) return;
        keep(keptKey(roundShown, 'lines'), draft.some((line) => line.trim()) ? JSON.stringify(draft) : null);
    });
    $effect(() => {
        if (!roundShown) return;
        keep(keptKey(roundShown, 'poem'), poem.length ? JSON.stringify(poem) : null);
    });

    // When the round changes or its phase closes while the page is open, the stage comes to the top of the screen where it is not in view.
    // svelte-ignore state_referenced_locally
    let shown = `${roundShown}:${phaseShown}`;
    $effect(() => {
        const now = `${roundShown}:${phase}`;
        if (now === shown) return;
        shown = now;
        if (document.hidden) return;
        tick().then(() => {
            const box = stageEl?.getBoundingClientRect();
            if (box && (box.top < 0 || box.bottom > window.innerHeight)) stageEl?.scrollIntoView({ block: 'start' });
        });
    });

    const onVisibility = () => {
        if (!document.hidden) void ask();
    };

    onMount(() => {
        // Asking counts the player's page as open, so the page asks only once it is: a page merely drawn never did.
        if (stage === 'room') void refresh();
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            stopPolling();
            document.removeEventListener('visibilitychange', onVisibility);
        };
    });
</script>

<svelte:head>
    <title>{$t('hub.miroir_title')} — oulipo.party</title>
</svelte:head>

<div class="game-page miroir-page">
    <GameBar game="miroir" />

    <!-- Whoever is in the room has its chat at hand. -->
    {#if view}
        <RoomChat code={CODE} locale={view.locale ?? start.locale} />
    {/if}

    <header class="head miroir-head">
        <GameIcon icon="miroir" size={96} />
        <div>
            <h1>{$t('hub.miroir_title')}</h1>
            {#if view}
                <p class="tagline">{fill($t('sneak.code'), { code: view.code })}</p>
            {:else}
                <p class="tagline">{$t('miroir.room_tagline')}</p>
            {/if}
        </div>
    </header>

    {#if stage === 'join' && notice}
        <p class="notice" aria-live="polite">{noticeText(notice)}</p>
    {/if}

    <!-- Whoever is in the room may speak and hear the others (RoomVoice.svelte), through every stage of a round. -->
    {#if view && !apart && !failure}
        <RoomVoice code={CODE} />
    {/if}

    {#if stage === 'noRoom' || stage === 'error' || stage === 'removed'}
        <section class="glass-surface card center">
            <p class="lead">{$t(stage === 'error' ? failure : stage === 'removed' ? 'sneak.removed' : 'sneak.no_room')}</p>
            <div class="row">
                <a class="btn-secondary" href="/miroir">{$t('miroir.back_to_game')}</a>
            </div>
        </section>
    {:else if stage === 'join'}
        <section class="glass-surface card center">
            <h2><GameIcon icon="miroir" />{$t('sneak.join_room_title')}</h2>
            <p class="lead">
                {fill($t('sneak.join_room_body'), {
                    n: start.preview?.members ?? 0,
                    max: ROOM.maxPlayers,
                    lang: $t(`siege.lang.${start.preview?.locale ?? 'en'}`)
                })}
            </p>
            {#if start.preview?.status && start.preview.status !== 'idle' && start.preview.status !== 'done'}
                <p class="note">{$t('miroir.room_join_late')}</p>
            {/if}
            <details class="howto left">
                <summary>{$t('miroir.room_how_title')}</summary>
                <ol class="steps">
                    <li><span class="step s1">1</span><p>{$t('miroir.room_rule_1')}</p></li>
                    <li><span class="step s2">2</span><p>{$t('miroir.room_rule_2')}</p></li>
                    <li><span class="step s3">3</span><p>{$t('miroir.room_rule_3')}</p></li>
                </ol>
                <p class="note">{fill($t('miroir.room_rule_note'), { limit: ROOM.roundsPerDay })}</p>
            </details>
            <div class="row">
                <button class="btn-primary big" type="button" onclick={enter} disabled={busy !== '' || start.preview?.full === true}>
                    {busy === 'join' ? '…' : $t('siege.join')}
                </button>
            </div>
            {#if start.preview?.full}<p class="note">{$t('siege.room_full')}</p>{/if}
        </section>
    {:else if view}
        <!-- The room: its code, and who is in. -->
        <section class="glass-surface card">
            <div class="room-head">
                <div>
                    {#if round}
                        <p class="eyebrow">{fill($t('sneak.round'), { no: round.no })} · {pipsOf(round.mirror)} {$t(mirror.name)}</p>
                    {/if}
                    <p class="code">{view.code}</p>
                </div>
                <div class="row actions">
                    <button class="btn-secondary small" type="button" onclick={copyCode} disabled={busy !== ''}>
                        {$t('siege.copy_code')}
                    </button>
                    <button class="btn-secondary small" type="button" onclick={copyLink} disabled={busy !== ''}>
                        {$t('siege.copy_link')}
                    </button>
                    <!-- The code, shared from here (RoomShare.svelte): the phone's own sheet of sharing with the game, the code and the address. -->
                    <RoomShare code={CODE} path={`${HERE}/${CODE}`} game="hub.miroir_title" disabled={busy !== ''} onsaid={(key) => (notice = key)} />
                    {#if view.canTakeHost}
                        <button class="btn-secondary small" type="button" onclick={takeOver} disabled={busy !== ''}>
                            {$t('sneak.take')}
                        </button>
                    {/if}
                    <button class="btn-secondary small" type="button" onclick={leave} disabled={busy !== ''}>
                        {$t('siege.leave')}
                    </button>
                </div>
            </div>
            {#if !underWay && notice}
                <p class="notice" class:news={NEWS.has(notice)} aria-live="polite">{noticeText(notice)}</p>
            {/if}
            {#if view.locale !== start.locale}
                <p class="note">{fill($t('sneak.room_language'), { lang: $t(`siege.lang.${view.locale}`) })}</p>
            {/if}
            {#if view.host}
                <p class="note">{$t('sneak.you_run')}</p>
            {/if}
            <!-- Everyone in the room, in the order they entered it; whoever runs it may act on any other (RoomMembers.svelte). -->
            <RoomMembers members={roster} runs={view.host} {busy} onhand={handTo} onkick={kickOne} />
        </section>

        {#if round && underWay}
            <!-- ── The round: its mirror on its tile, and the phase's stage ── -->
            <section class="paper-stage miroir-stage miroir-room-stage" bind:this={stageEl} aria-label={$t(mirror.name)}>
                <div class="miroir-banner">
                    <span class="miroir-tile small" aria-hidden="true"><span class="pips">{pipsOf(round.mirror)}</span></span>
                    <div class="miroir-banner-text">
                        <h2>{$t(mirror.name)}</h2>
                        <p class="miroir-rule-line">{roundRule}</p>
                    </div>
                </div>

                {#if notice}
                    <p class="notice" class:news={NEWS.has(notice)} aria-live="assertive">{noticeText(notice)}</p>
                {/if}

                {#if phase === 'writing'}
                    {#if myLinesSent}
                        <!-- Sent already: what was written stays on the page, and waits with its writer. -->
                        <h3 class="part">{$t('miroir.room_your_lines')}</h3>
                        <ol class="miroir-verses">
                            {#each myLines as line, at (at)}
                                {#if line}
                                    <li><b class="n">{at + 1}</b><span class="miroir-text">{line}</span></li>
                                {/if}
                            {/each}
                        </ol>
                        <p class="paper-waiting" aria-live="polite"><span class="dot" aria-hidden="true"></span><span>{$t('miroir.room_lines_sent')}</span></p>
                    {:else}
                        <h3 class="part">{$t('miroir.room_write_title')}</h3>
                        <p class="miroir-hint">{$t('miroir.room_write_note')}</p>
                        {#key round.id}
                            <MiroirRoomLines mirror={round.mirror} terms={round.terms} lang={view.locale} kept={draft} onchange={written} busy={busy !== ''} {refused} />
                        {/key}
                    {/if}
                {:else if phase === 'assembling'}
                    {#if myPoem}
                        <h3 class="part">{$t('miroir.your_poem')}</h3>
                        <ol class="miroir-verses">
                            {#each myPoem as place, i (i)}
                                <li><b class="n">{place + 1}</b><span class="miroir-text">{lineAt(place)?.text ?? ''}</span></li>
                            {/each}
                        </ol>
                        <p class="paper-waiting" aria-live="polite"><span class="dot" aria-hidden="true"></span><span>{$t('miroir.room_poem_sent')}</span></p>
                    {:else}
                        <!-- The poem above and the lines under it, as in the daily; no line has a name while they are chosen. -->
                        <div class="miroir-sheet">
                            <section class="miroir-part" aria-label={$t('miroir.your_poem')}>
                                <h3>{fill($t('miroir.your_poem_count'), { n: poem.length })}</h3>
                                <ol class="miroir-verses build">
                                    {#each poem as place, slot (slot)}
                                        <li class="miroir-verse">
                                            <b class="n">{place + 1}</b>
                                            <span class="miroir-text">{lineAt(place)?.text ?? ''}</span>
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

                            <section class="miroir-part" aria-label={$t('miroir.pool')}>
                                <h3>{$t('miroir.pool')}</h3>
                                <p class="miroir-hint">{$t('miroir.pool_hint')} {$t('miroir.room_pool_note')}</p>
                                <ol class="miroir-lines">
                                    {#each round.pool as line, place (line.id)}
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
                                                <span class="miroir-text">{line.text}{#if line.mine}<small class="tag"> · {$t('miroir.room_your_line')}</small>{/if}</span>
                                                <span class="plus" aria-hidden="true">{taken ? '✓' : '+'}</span>
                                            </button>
                                        </li>
                                    {/each}
                                </ol>
                            </section>
                        </div>
                    {/if}
                {:else if phase === 'voting'}
                    <!-- The poems side by side, every line credited: a touch on a poem holds it best, a touch on a line holds that best. -->
                    <h3 class="part">{$t('miroir.room_vote_title')}</h3>
                    <p class="miroir-hint">{$t('miroir.room_vote_note')}</p>
                    <div class="miroir-poems">
                        {#each round.poems as one (one.id)}
                            {@const chosen = pickPoem === one.id}
                            <div class="miroir-one room-poem" class:chosen class:own={one.mine}>
                                <h3>
                                    {fill($t('miroir.room_poem_of'), { name: one.by })}
                                    {#if one.mine}<small> · {$t('miroir.room_own')}</small>{/if}
                                </h3>
                                <ol class="miroir-verses pick">
                                    {#each one.places as place, i (i)}
                                        {@const line = lineAt(place)}
                                        {@const picked = line !== null && pickLine === line.id}
                                        <li>
                                            {#if line?.mine}
                                                <!-- A line of one's own is never held best: it is a line of text, and no touch. -->
                                                <span class="verse own">
                                                    <b class="n">{place + 1}</b>
                                                    <span class="miroir-text">{line.text}</span>
                                                    <small class="by">{line.by}</small>
                                                </span>
                                            {:else}
                                                <button
                                                    type="button"
                                                    class="verse"
                                                    class:chosen={picked}
                                                    disabled={!line || busy !== ''}
                                                    aria-pressed={picked}
                                                    aria-label={$t('miroir.room_pick_line')}
                                                    onclick={() => (pickLine = picked ? null : Number(line?.id ?? null))}
                                                >
                                                    <b class="n">{place + 1}</b>
                                                    <span class="miroir-text">{line?.text ?? ''}</span>
                                                    <small class="by">{line?.by ?? ''}</small>
                                                </button>
                                            {/if}
                                        </li>
                                    {/each}
                                </ol>
                                {#if !one.mine}
                                    <button type="button" class="btn-secondary small pick-poem" class:chosen aria-pressed={chosen} disabled={busy !== ''} onclick={() => (pickPoem = chosen ? '' : one.id)}>
                                        {$t('miroir.room_pick_poem')}
                                    </button>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {/if}

                <div class="paper-foot" class:quiet={poem.length === 0}>
                    <div class="paper-stats">
                        {#if view.canClose}
                            <button type="button" class="text-link" onclick={closePhase} disabled={busy !== ''}>{$t(`miroir.room_close_${phase}`)}</button>
                        {/if}
                    </div>
                    <div class="paper-send">
                        {#if phase === 'writing' && !myLinesSent}
                            <button type="button" class="btn-primary" disabled={!draftReady || busy !== ''} onclick={sendLines}>
                                {$t(busy === 'write' ? 'vanish.locking' : 'miroir.send')}
                            </button>
                        {:else if phase === 'assembling' && !myPoem}
                            {#if poem.length > 0}
                                <button type="button" class="btn-secondary small" onclick={clearDraft} disabled={busy !== ''}>{$t('miroir.clear')}</button>
                            {/if}
                            <button type="button" class="btn-primary" disabled={!poemReady || busy !== ''} onclick={sendPoem}>
                                {$t(busy === 'poem' ? 'vanish.locking' : 'miroir.send')}
                            </button>
                        {:else if phase === 'voting'}
                            <button type="button" class="btn-primary" disabled={(!pickPoem && pickLine === null) || busy !== ''} onclick={sendVote}>
                                {$t(busy === 'vote' ? 'vanish.locking' : 'miroir.room_send_vote')}
                            </button>
                        {/if}
                    </div>
                </div>
            </section>
        {/if}

        {#if phase === 'done' && round}
            <!-- ── The round is over: the table, the votes, and every poem with its lines credited ── -->
            <section class="glass-surface card miroir-done" data-win={iLead ? 'true' : 'false'} aria-label={$t('miroir.room_result')}>
                <div class="miroir-banner">
                    <span class="miroir-tile small" aria-hidden="true"><span class="pips">{pipsOf(round.mirror)}</span></span>
                    <div class="miroir-banner-text">
                        <h2>{fill($t('sneak.round'), { no: round.no })} · {$t(mirror.name)}</h2>
                        <p class="miroir-rule-line">{roundRule}</p>
                    </div>
                </div>

                <h3 class="part">{$t('miroir.room_result')}</h3>
                <ol class="board by-room">
                    {#each round.points as one, i (one.userId)}
                        <li class:mine={one.mine} data-rank={i + 1}>
                            <span class="rank">{i + 1}</span>
                            <span class="name">
                                {one.name}
                                {#if one.mine}<small class="you"> · {$t('duel.you')}</small>{/if}
                            </span>
                            <span class="pts">{fill($t(one.points === 1 ? 'miroir.room_points_one' : 'miroir.room_points_many'), { n: one.points })}</span>
                        </li>
                    {/each}
                </ol>
                {#if round.leaders.length === 0}
                    <p class="lead takes">{$t('miroir.room_nobody_takes')}</p>
                {:else}
                    <p class="lead takes">
                        {fill($t(round.leaders.length === 1 ? 'miroir.room_takes_one' : 'miroir.room_takes_many'), { name: round.leaders[0] ?? '', names: together(round.leaders) })}
                    </p>
                {/if}
                {#if !round.his}
                    <p class="note">{$t('miroir.room_no_his')}</p>
                {/if}

                {#if round.votes.length}
                    <h4 class="part">{fill($t('miroir.room_votes_list'), { n: round.votes.length })}</h4>
                    <ul class="votes">
                        {#each round.votes as one (one.voter)}
                            <li>
                                {#if one.poem && one.line}
                                    {fill($t('miroir.room_vote_both'), { voter: one.voter, poet: one.poem, writer: one.line })}
                                {:else if one.poem}
                                    {fill($t('miroir.room_vote_poem'), { voter: one.voter, poet: one.poem })}
                                {:else if one.line}
                                    {fill($t('miroir.room_vote_line'), { voter: one.voter, writer: one.line })}
                                {/if}
                            </li>
                        {/each}
                    </ul>
                {/if}
            </section>

            <section class="glass-surface card" aria-label={$t('miroir.room_vote_title')}>
                <h3 class="part">{$t('miroir.room_vote_title')}</h3>
                <div class="miroir-poems">
                    {#each round.poems as one (one.id)}
                        {@const count = round.votes.filter((vote) => vote.poemId === one.id).length}
                        <div class="miroir-one room-poem" class:own={one.mine}>
                            <h3>
                                {fill($t('miroir.room_poem_of'), { name: one.by })}
                                {#if one.mine}<small> · {$t('miroir.room_own')}</small>{/if}
                            </h3>
                            <ol class="miroir-verses credited">
                                {#each one.places as place, i (i)}
                                    {@const line = lineAt(place)}
                                    {@const count = line ? round.votes.filter((vote) => vote.lineId === line.id).length : 0}
                                    <li>
                                        <b class="n">{place + 1}</b>
                                        <span class="miroir-text">
                                            {line?.text ?? ''}
                                            <small class="by">
                                                {line?.by ?? ''}
                                                · {count ? fill($t(count === 1 ? 'miroir.room_votes_one' : 'miroir.room_votes_many'), { n: count }) : $t('miroir.room_votes_none')}
                                            </small>
                                        </span>
                                    </li>
                                {/each}
                            </ol>
                            <p class="note">{count ? fill($t(count === 1 ? 'miroir.room_votes_one' : 'miroir.room_votes_many'), { n: count }) : $t('miroir.room_votes_none')}</p>
                        </div>
                    {/each}
                </div>
            </section>
        {/if}

        {#if phase === 'idle' || phase === 'done'}
            <!-- ── The next round: the next of the day's mirrors, opened by anyone ── -->
            <section class="glass-surface card" id="next">
                <p class="lead">{$t(round ? 'miroir.room_pick_next' : 'miroir.room_pick_first')}</p>
                <p class="note">{fill($t(round ? 'miroir.room_pick_note' : 'miroir.room_pick_note_first'), { mirror: `${next.pips} ${next.name}`, rule: next.rule })}</p>
                {#if view.nextWhy}
                    <p class="note">{fill($t(view.nextWhy === 'alone' ? 'sneak.next_alone' : 'sneak.next_limit'), { limit: ROOM.roundsPerDay })}</p>
                {/if}
                <div class="row actions">
                    <button class="btn-primary big" type="button" onclick={openRound} disabled={!view.canOpen || busy !== ''}>
                        {busy === 'open' ? '…' : $t(round ? 'miroir.room_next' : 'miroir.room_open')}
                    </button>
                </div>
            </section>

            {#if view.tally.length}
                <section class="glass-surface card board-card">
                    <h2><GameIcon icon="board" size={32} />{$t('miroir.room_tally')}</h2>
                    <p class="note">{$t('miroir.room_tally_note')}</p>
                    <ol class="board by-room">
                        {#each view.tally as one, i (one.userId)}
                            <li class:mine={one.mine} data-rank={i + 1}>
                                <span class="rank">{i + 1}</span>
                                <span class="name">
                                    {one.name}
                                    {#if one.mine}<span class="you">· {$t('duel.you')}</span>{/if}
                                </span>
                                <span class="smuggle-standing">
                                    <b>{one.points}</b>
                                    <small>{fill($t(one.rounds === 1 ? 'miroir.room_round_one' : 'miroir.room_rounds'), { n: one.rounds })}</small>
                                </span>
                            </li>
                        {/each}
                    </ol>
                </section>
            {/if}

            {#if view.earlier.length}
                <section class="glass-surface card board-card">
                    <h2>{$t('sneak.earlier_title')}</h2>
                    <ol class="board earlier">
                        {#each view.earlier as one (one.no)}
                            <li>
                                <span class="name">{fill($t('sneak.round'), { no: one.no })} · {pipsOf(one.mirror)} {mirrorName(one.mirror)}</span>
                                <span class="pts">{one.leaders.length ? together(one.leaders) : $t('miroir.room_votes_none')}</span>
                            </li>
                        {/each}
                    </ol>
                </section>
            {/if}
        {/if}

        {#if !data.signedIn}
            <div class="guest-nudge" role="region" aria-label={$t('nav.signup')}>
                <p>{$t('miroir.room_guest_nudge')}</p>
                <div class="signin-links">
                    <a class="btn-primary small" href={SIGNUP}>{$t('nav.signup')}</a>
                    <a class="btn-secondary small" href={LOGIN}>{$t('nav.signin')}</a>
                </div>
            </div>
        {/if}
    {/if}
</div>

<style>
    /* The headings of a stage's parts, under the mirror's banner. */
    :global(.miroir-room-stage) .part {
        margin: 0.2rem 0 0.5rem;
        font-family: var(--font-heading);
        font-size: 1.08rem;
        font-weight: 800;
        color: var(--text);
    }
    /* The lines of the room's pool that are this player's own are named so, and no other is named. */
    .tag {
        font-family: var(--font-heading);
        font-size: 0.78rem;
        font-weight: 700;
        color: var(--miroir);
        white-space: nowrap;
    }
    /* The poems of a round side by side: as many in a row as there is room for. */
    .miroir-poems {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 16.5rem), 1fr));
        gap: 0.75rem;
        margin-bottom: 0.9rem;
    }
    .room-poem.chosen {
        border-color: var(--miroir);
        background: var(--miroir-soft);
    }
    .room-poem h3 small {
        font-weight: 700;
        color: var(--accent);
    }
    /* In the voting every line is a touch: held best when chosen, and never one's own. */
    .miroir-verses.pick li {
        display: block;
        padding: 0.05rem 0;
    }
    .verse {
        display: grid;
        grid-template-columns: 1.5rem minmax(0, 1fr);
        align-items: baseline;
        gap: 0.6rem;
        width: 100%;
        padding: 0.3rem 0.45rem;
        border: 1.5px solid transparent;
        border-radius: var(--radius);
        background: transparent;
        color: var(--text);
        font: inherit;
        line-height: 1.45;
        text-align: left;
        cursor: pointer;
        transition: border-color 0.15s, background 0.15s;
    }
    button.verse {
        font-family: var(--font-reading);
    }
    span.verse.own {
        cursor: default;
    }
    .verse:hover:not(:disabled),
    .verse:focus-visible {
        border-color: var(--miroir);
        background: var(--miroir-soft);
    }
    .verse.chosen {
        border-color: var(--miroir);
        background: var(--miroir-soft);
    }
    .by {
        display: block;
        font-family: var(--font-heading);
        font-size: 0.76rem;
        font-weight: 700;
        line-height: 1.6;
        color: var(--text-dim);
        white-space: nowrap;
    }
    .pick-poem {
        margin-top: 0.5rem;
        cursor: pointer;
    }
    .pick-poem.chosen {
        border-color: var(--miroir);
        background: var(--miroir-soft);
        color: var(--miroir);
    }
    /* In the result every line says who wrote it under it, and how many held it best. */
    .miroir-verses.credited li {
        padding: 0.12rem 0;
        align-items: start;
    }
    .miroir-verses.credited .n {
        padding-top: 0.25rem;
    }
    /* Who took the round, under its table. */
    .takes {
        margin: 0.8rem 0 0;
    }
    .votes {
        margin: 0.4rem 0 0;
        padding-left: 1.2rem;
        font-size: 0.94rem;
        color: var(--text-dim);
    }
    /* The table of a round and the room's tally: a place, a name, and the points. */
    .board.by-room li {
        grid-template-columns: 2rem minmax(0, 1fr) auto;
    }
    .board.by-room .pts {
        font-variant-numeric: tabular-nums;
    }
    /* Rounds before the latest one: a mirror and who took it, with no rank to make room for. */
    .board.earlier li {
        grid-template-columns: minmax(0, 1fr) auto;
    }
    .board.earlier .name {
        white-space: nowrap;
    }
    /* A centred card that holds the rules keeps them left-aligned inside. */
    .howto.left {
        text-align: left;
    }
</style>
