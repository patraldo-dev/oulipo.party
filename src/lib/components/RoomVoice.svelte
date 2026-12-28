<!-- src/lib/components/RoomVoice.svelte
     The voice of a room, on the page of whoever is in the room: «Hablar»
     asks for the microphone and puts the page in the voice, «Escuchar» only
     hears. Under the buttons, who is in the voice, each with a ring that
     lights while they speak. Silencing and leaving are by hand, always. A
     page hidden half a minute leaves the voice and comes back when it is
     shown again; a page that leaves the room, or is taken out of it, loses
     the voice, for this goes with the room; and a page that goes while the
     voice is being made gives it up before anything is kept. The page asks
     after who is in the voice every few seconds, which is also what keeps
     it counted as there. The voice itself is kept nowhere. -->
<script>
    import { onMount } from 'svelte';
    import { fill, t } from '#lib/i18n/index.js';
    import { post } from '#lib/api.js';
    import { VOICE } from '#lib/oulipo/voice-rules.js';
    import { toast } from '#lib/toasts.js';
    import { ring } from '#lib/sound.js';
    import { VoiceError, answerOf, hearer, joined, meter, microphone, speaker } from '#lib/voice.js';
    import GameIcon from './GameIcon.svelte';

    /** The room's code. */
    let { code } = $props();

    /** What a refusal of the server, or a failure of the browser, is called on the page. */
    const SAID = /** @type {Record<string, string>} */ ({ voice_full: 'voice.full', voice_off: 'voice.off', voice_fast: 'voice.fast', no_mic: 'voice.no_mic' });
    /** @param {unknown} error */
    const said = (error) => SAID[typeof error === 'string' ? error : String(/** @type {VoiceError} */ (error)?.code ?? '')] ?? 'voice.failed';
    /** A voice is loud from here up. */
    const LOUD = 0.025;

    /** Out of the voice, in it with the microphone, or in it only hearing. @typedef {'none' | 'speak' | 'hear'} Mode */

    let mode = $state(/** @type {Mode} */ ('none'));
    /** From a press until the voice is joined or refused. */
    let busy = $state(false);
    /** Once the page's own connection is joined. */
    let joinedUp = $state(false);
    let muted = $state(false);
    /** A key of the page's language: what went wrong the last time. */
    let notice = $state('');
    /** False once this page is not of the room, or the voice is not of this site: nothing is shown. */
    let shown = $state(true);
    /** Who else is in the voice, oldest first. `key` is the session a speaker speaks under; `live`, whether a voice is heard now. */
    let others = $state(/** @type {{ key: string | null, name: string, speaking: boolean, live: boolean }[]} */ ([]));
    /** True while this page's microphone carries a voice. */
    let meLive = $state(false);

    /** The servers the page reaches the SFU through, had as the page comes in. @type {RTCIceServer[]} */
    let servers = [];
    /** The microphone, while the page speaks. @type {MediaStream | null} */
    let mic = null;
    /** The connection that sends the microphone. @type {{ pc: RTCPeerConnection, mid: string } | null} */
    let sending = null;
    /** The connection that receives the others. @type {{ pc: RTCPeerConnection } | null} */
    let receiving = null;
    /** The sound of the page: the meters are made with it. @type {AudioContext | null} */
    let audio = null;
    /** @type {{ level(): number, stop(): void } | null} */
    let myMeter = null;
    /** What is heard, by the key of each voice. @type {Map<string, { el: HTMLAudioElement, meter: { level(): number, stop(): void } }>} */
    const heard = new Map();
    /** The mid an arriving voice comes under, and the key of that voice. @type {Map<string, string>} */
    const arriving = new Map();
    /** How many ticks of loudness or of quiet each voice has had: speaking is not a flicker. @type {Map<string, { loud: number, quiet: number }>} */
    const counting = new Map();
    /** Every try of the page has its own number: one that was left behind by a later one gives up. */
    let serial = 0;
    let asking = false;
    let hearing = false;
    /** The first asking: what it finds is not news. */
    let first = true;
    /** @type {number | undefined} */
    let timer;
    /** @type {number | undefined} */
    let watch;
    /** @type {number | undefined} */
    let hiddenTimer;
    /** How the page was in the voice when it was hidden, to come back the same way. @type {Mode} */
    let away = 'none';

    /** Stop playing a voice and metering it. @param {string} key */
    function forget(key) {
        const voice = heard.get(key);
        if (!voice) return;
        heard.delete(key);
        counting.delete(key);
        voice.el.pause();
        voice.el.srcObject = null;
        voice.el.remove();
        voice.meter.stop();
    }

    /** A voice arrived from the SFU: it is played, and metered for its ring. @param {string} mid @param {MediaStreamTrack} track */
    function onTrack(mid, track) {
        const key = arriving.get(mid);
        if (!key || !audio) return;
        arriving.delete(mid);
        const stream = new MediaStream([track]);
        const el = document.createElement('audio');
        el.autoplay = true;
        el.srcObject = stream;
        el.setAttribute('aria-hidden', 'true');
        document.body.appendChild(el);
        heard.set(key, { el, meter: meter(stream, audio) });
        track.addEventListener('ended', () => forget(key));
        void el.play().catch(() => {});
    }

    /** Close all the page holds in the voice, and give the microphone back. */
    function letGo() {
        window.clearInterval(watch);
        sending?.pc.close();
        receiving?.pc.close();
        mic?.getTracks().forEach((one) => one.stop());
        myMeter?.stop();
        for (const key of [...heard.keys()]) forget(key);
        arriving.clear();
        sending = null;
        receiving = null;
        mic = null;
        myMeter = null;
        joinedUp = false;
        muted = false;
        meLive = false;
        others = others.map((one) => ({ ...one, live: false }));
    }

    /** Ask after who is in the voice: every few seconds while in it, more seldom while only looking. */
    function pace() {
        window.clearInterval(timer);
        timer = window.setInterval(() => void ask(), mode === 'none' ? VOICE.idlePollMs : VOICE.pollMs);
    }

    /** Say it to the server, which closes what it holds of this page. @param {{ hear?: boolean }} [what] */
    const tell = (what = {}) => post('/api/room/voice/leave', { code, ...what });

    /**
     * Leave the voice of the room: by hand, or because the page went away
     * from it while it was being joined.
     * @param {boolean} [quiet] nothing is said of it
     */
    async function leave(quiet = false) {
        const was = mode;
        mode = 'none';
        busy = false;
        serial++;
        letGo();
        if (was !== 'none' || !quiet) await tell();
        pace();
    }

    /** No longer of the room: the voice goes, and with it everything of it. */
    async function apart() {
        shown = false;
        await leave(true);
    }

    /** Make the hearing anew: the connection is closed, what it played goes, and the server forgets its session. */
    async function hearAnew() {
        receiving?.pc.close();
        receiving = null;
        for (const key of [...heard.keys()]) forget(key);
        await tell({ hear: true });
    }

    /**
     * Ask to hear the voices not yet heard. Refused, the hearing is made
     * anew and asked for again; refused twice, the page is told and keeps
     * what it has.
     * @param {number} mine the try of the page this belongs to
     * @returns {Promise<true | string>} true, or what went wrong
     */
    async function hearOthers(mine) {
        if (hearing || mode === 'none') return true;
        hearing = true;
        // The page may have left while this asked: read again each time.
        const out = () => mine !== serial || mode === 'none';
        try {
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    const { ok, payload } = await post('/api/room/voice/hear', { code, have: [...heard.keys()] });
                    if (!ok) {
                        if (payload?.error === 'not_a_member' || payload?.error === 'no_room') {
                            await apart();
                            return 'gone';
                        }
                        // Asked too soon after the last: the page's next asking will do, and nothing is made anew.
                        if (payload?.error === 'voice_fast') return 'voice_fast';
                        throw payload?.error ?? 'voice_failed';
                    }
                    if (out()) return true;
                    if (payload.offer) {
                        for (const one of payload.tracks ?? []) arriving.set(String(one.mid), String(one.key));
                        if (!receiving) {
                            const made = hearer(servers, onTrack);
                            receiving = { pc: made };
                            // The hearing: lost, it is made anew — this connection, and every one made after it.
                            made.addEventListener('connectionstatechange', () => {
                                if (made.connectionState === 'failed' && mine === serial) void hearAnew().then(() => hearOthers(mine));
                            });
                        }
                        const heard = receiving.pc;
                        const answer = await answerOf(heard, payload.offer);
                        // The page may have left, or the hearing been made anew, while the answer was made: this connection is closed already, and its answer goes nowhere.
                        if (out() || receiving?.pc !== heard) return true;
                        const taken = await post('/api/room/voice/answer', { code, sdp: answer.sdp });
                        if (!taken.ok) throw taken.payload?.error ?? 'voice_failed';
                    }
                    return true;
                } catch (error) {
                    const wrong = typeof error === 'string' ? error : 'voice_failed';
                    if (out() || attempt === 1) return wrong;
                    await hearAnew();
                }
            }
            return true;
        } finally {
            hearing = false;
        }
    }

    /** From moment to moment, who is speaking: a voice is loud two ticks before it is heard, and quiet four before it is not. */
    function loudness() {
        if (mode === 'speak' && myMeter && !muted) {
            const count = counting.get('me') ?? { loud: 0, quiet: 0 };
            const live = myMeter.level() > LOUD;
            count.loud = live ? count.loud + 1 : 0;
            count.quiet = live ? 0 : count.quiet + 1;
            counting.set('me', count);
            if (!meLive && count.loud >= 2) meLive = true;
            else if (meLive && count.quiet >= 4) meLive = false;
        }
        for (const one of others) {
            const voice = one.key ? heard.get(one.key) : null;
            const live = Boolean(voice && voice.meter.level() > LOUD);
            const count = counting.get(one.key ?? one.name) ?? { loud: 0, quiet: 0 };
            count.loud = live ? count.loud + 1 : 0;
            count.quiet = live ? 0 : count.quiet + 1;
            counting.set(one.key ?? one.name, count);
            one.live = one.live ? count.quiet < 4 : count.loud >= 2;
        }
    }

    /** Come into the voice: speaking, with the microphone, or only hearing. @param {Mode} want */
    async function enter(want) {
        if (busy || mode !== 'none' || !shown) return;
        busy = true;
        notice = '';
        const mine = ++serial;
        /** The page moved on while the voice was being made. */
        const over = () => mine !== serial;
        // The sound of the page is made here, under the press: a browser lets it be made there only.
        try {
            audio ??= new AudioContext();
            void audio.resume?.();
        } catch {
            audio = null;
        }
        /** @type {MediaStream | null} */
        let stream = null;
        /** @type {Awaited<ReturnType<typeof speaker>> | null} */
        let made = null;
        try {
            const { ok, payload } = await post('/api/room/voice/ice', { code });
            if (!ok) throw payload?.error ?? 'voice_failed';
            if (over()) throw 'left';
            servers = payload.iceServers ?? [];
            if (want === 'speak') {
                stream = await microphone();
                if (over()) throw 'left';
                made = await speaker(servers, stream.getAudioTracks()[0]);
                const joinedIn = await post('/api/room/voice/join', { code, sdp: made.offer.sdp, mid: made.mid });
                if (!joinedIn.ok) throw joinedIn.payload?.error ?? 'voice_failed';
                await made.pc.setRemoteDescription(joinedIn.payload.answer);
            }
            if (over()) throw 'left';
            mic = stream;
            sending = made;
            if (made && stream && audio) myMeter = meter(stream, audio, { silent: true });
            mode = want;
            pace();
            const could = await hearOthers(mine);
            if (could !== true && could !== 'voice_fast') throw could;
            if (over()) return;
            busy = false;
            window.clearInterval(watch);
            watch = window.setInterval(loudness, 120);
            if (made) {
                // The page's own connection: joined, or lost.
                made.pc.addEventListener('connectionstatechange', () => {
                    if (made?.pc.connectionState === 'failed' && mine === serial) {
                        notice = 'voice.lost';
                        void leave(true);
                    }
                });
                void joined(made.pc).then(
                    () => {
                        if (mine === serial) joinedUp = true;
                    },
                    () => {
                        if (mine !== serial) return;
                        notice = 'voice.lost';
                        void leave(true);
                    }
                );
            }
        } catch (error) {
            made?.pc.close();
            stream?.getTracks().forEach((one) => one.stop());
            if (over()) {
                // The page left while the voice was being made: nothing is kept of it.
                if (mode !== 'none') {
                    letGo();
                    mode = 'none';
                }
                await tell();
                return;
            }
            mode = 'none';
            busy = false;
            pace();
            await tell();
            notice = said(error);
        }
    }

    /** By hand: the microphone is silenced, or heard again. */
    function silence() {
        muted = !muted;
        for (const one of mic?.getTracks() ?? []) one.enabled = !muted;
        if (muted) meLive = false;
    }

    /** Ask after who is in the voice, and do what follows from it. */
    async function ask() {
        if (asking || !shown || document.hidden) return;
        asking = true;
        const { ok, payload } = await post('/api/room/voice/who', { code });
        asking = false;
        if (!shown) return;
        if (!ok) {
            if (payload?.error === 'not_a_member' || payload?.error === 'no_room') await apart();
            return;
        }
        if (payload.configured === false) {
            shown = false;
            return;
        }
        /** @type {{ key: string | null, name: string, speaking: boolean }[]} */
        const found = payload.others ?? [];
        const list = found.map((one) => ({ key: one.key ? String(one.key) : null, name: String(one.name ?? ''), speaking: Boolean(one.speaking), live: false }));
        if (first) {
            first = false;
            // A page of this player's that went before left sessions in the voice: they are let go, that the list says what is true now.
            if (payload.you) void tell();
        } else {
            const before = new Set(others.map((one) => one.key));
            for (const one of list) {
                if (one.key && !before.has(one.key)) {
                    ring('join');
                    toast(fill($t('voice.toast_join'), { name: one.name }), 'info');
                }
            }
        }
        // A voice that is no longer in the room's voice is played no more.
        const here = new Set(list.map((one) => one.key).filter(Boolean));
        for (const key of [...heard.keys()]) if (!here.has(key)) forget(key);
        others = list;
        if (mode !== 'none') void hearOthers(serial);
    }

    /** A page hidden half a minute leaves the voice, and comes back when it is shown again. */
    function visibility() {
        if (document.hidden) {
            if (mode !== 'none' && hiddenTimer === undefined) {
                hiddenTimer = window.setTimeout(() => {
                    hiddenTimer = undefined;
                    if (mode === 'none') return;
                    away = mode;
                    void leave(true);
                }, VOICE.hiddenMs);
            }
            return;
        }
        if (hiddenTimer !== undefined) {
            window.clearTimeout(hiddenTimer);
            hiddenTimer = undefined;
        }
        void ask();
        if (away !== 'none') {
            const back = away;
            away = 'none';
            void enter(back);
        }
    }

    /** The page is going away: what it holds is let go, and the last word goes with it. */
    function pageLeaving() {
        const was = mode;
        mode = 'none';
        serial++;
        letGo();
        if (was === 'none') return;
        try {
            void fetch('/api/room/voice/leave', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), keepalive: true }).catch(() => {});
        } catch {
            // The page is going: nothing more can be done.
        }
    }

    onMount(() => {
        void ask();
        pace();
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('pagehide', pageLeaving);
        return () => {
            window.clearInterval(timer);
            window.clearInterval(watch);
            window.clearTimeout(hiddenTimer);
            document.removeEventListener('visibilitychange', visibility);
            window.removeEventListener('pagehide', pageLeaving);
            // As when the page goes away (pageLeaving): what is held is let
            // go, the last word goes with it, and a try still in flight gives
            // up before it makes anything. This page of the room is gone for
            // good: nothing of the voice is shown or begun again, and the
            // sound of the page is let go with it.
            pageLeaving();
            shown = false;
            busy = false;
            audio?.close().catch(() => {});
            audio = null;
        };
    });
</script>

{#if shown}
    <section class="room-voice" aria-label={$t('voice.title')}>
        <div class="actions">
            {#if mode === 'none'}
                <button class="btn-primary small" type="button" onclick={() => enter('speak')} disabled={busy}>{busy ? '…' : $t('voice.talk')}</button>
                <button class="btn-secondary small" type="button" onclick={() => enter('hear')} disabled={busy}>{$t('voice.listen')}</button>
            {:else}
                {#if mode === 'speak'}
                    <button class="btn-secondary small" type="button" onclick={silence} disabled={busy} aria-pressed={muted}>{$t(muted ? 'voice.unmute' : 'voice.mute')}</button>
                {/if}
                <button class="btn-secondary small" type="button" onclick={() => leave()}>{$t('voice.leave')}</button>
            {/if}
        </div>
        <div class="people">
            <span class="tile" class:live={mode === 'speak' && meLive}><GameIcon icon="voice" size={30} /></span>
            {#if busy}
                <p class="state" role="status">{$t('voice.connecting')}</p>
            {:else}
                <p class="state">{$t('voice.in')}</p>
                {#if mode === 'none' && others.length === 0}
                    <p class="state dim">{$t('voice.none')}</p>
                {:else}
                    <ul class="voices">
                        {#if mode !== 'none'}
                            <li class:live={mode === 'speak' && meLive} class:muted class:quiet={mode === 'hear'}>
                                <span class="dot" aria-hidden="true"></span>
                                <span>{$t('duel.you')}{#if mode === 'speak' && muted}<small> · {$t('voice.muted')}</small>{/if}{#if mode === 'speak' && !joinedUp}<small> · {$t('voice.joining')}</small>{/if}</span>
                            </li>
                        {/if}
                        {#each others as one, at (at)}
                            <li class:live={one.live} class:quiet={!one.speaking}>
                                <span class="dot" aria-hidden="true"></span>
                                <span>{one.name}{#if !one.speaking}<small> · {$t('voice.listening')}</small>{/if}</span>
                            </li>
                        {/each}
                    </ul>
                {/if}
            {/if}
        </div>
        {#if notice}<p class="notice" role="status">{fill($t(notice), { n: VOICE.most })}</p>{/if}
    </section>
{/if}

<style>
    /* A strip of the room: the two ways in, and who is in the voice. */
    .room-voice {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem 1rem;
        margin: 0 0 1.1rem;
        padding: 0.6rem 0.9rem;
        border: 1.5px solid var(--border);
        border-radius: 18px;
        background: var(--surface-raised);
    }
    .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.45rem;
        margin: 0;
    }
    .people {
        display: flex;
        flex: 1 1 12rem;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.25rem 0.6rem;
        min-width: 0;
    }
    .tile {
        display: inline-flex;
        border-radius: 9px;
        transition: box-shadow 0.14s ease;
    }
    /* The ring that lights while a voice is speaking: the bee's gold, round the tile and round each name. */
    .tile.live {
        box-shadow: 0 0 0 3px #f7da21;
    }
    .state {
        margin: 0;
        font-size: 0.97rem;
        font-weight: 700;
    }
    .state.dim {
        color: var(--text-dim);
        font-weight: 500;
    }
    .voices {
        display: flex;
        flex-wrap: wrap;
        gap: 0.25rem 0.35rem;
        margin: 0;
        padding: 0;
        list-style: none;
    }
    .voices li {
        display: inline-flex;
        align-items: center;
        gap: 0.42rem;
        padding: 0.14rem 0.68rem 0.14rem 0.5rem;
        border-radius: 999px;
        background: var(--surface);
        font-size: 0.95rem;
        font-weight: 700;
        transition: box-shadow 0.14s ease;
    }
    .voices li small {
        color: var(--text-dim);
        font-size: 0.8rem;
        font-weight: 500;
    }
    .voices li.muted span:last-child {
        text-decoration: line-through;
        text-decoration-thickness: 1.5px;
    }
    .voices li.live {
        box-shadow: 0 0 0 2px #f7da21;
    }
    .dot {
        flex: none;
        width: 0.5rem;
        height: 0.5rem;
        border-radius: 50%;
        background: #4c7dd6;
    }
    /* One who only hears has no voice in the room's voice: their dot is a ring. */
    .voices li.quiet .dot {
        background: transparent;
        box-shadow: inset 0 0 0 1.5px var(--text-dim);
    }
    .voices li.live .dot {
        background: #c98a00;
    }
    .notice {
        flex-basis: 100%;
        margin: 0;
        color: var(--miss);
        font-size: 0.9rem;
    }
    /* A phone: one under the other, the buttons sharing the width; one alone keeps to its measure. */
    @media (max-width: 480px) {
        .room-voice {
            padding: 0.6rem 0.7rem;
        }
        .actions,
        .actions button {
            flex: 1 1 auto;
        }
        .actions button:only-child {
            flex: 0 1 auto;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .tile,
        .voices li {
            transition: none;
        }
    }
</style>
