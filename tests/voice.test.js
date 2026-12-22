// The voice of a room (src/lib/oulipo/voice-rules.js, src/lib/server/voice.js
// and realtime.js): the Worker's side of Cloudflare's SFU, asked as the
// documentation says; who is in the voice is kept for as long as their page
// asks; nobody outside the room asks anything of it; out of the room, out of
// the voice. The SFU here is a stand-in at the level of the Worker's calls.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { VOICE } from '../src/lib/oulipo/voice-rules.js';
import { answerVoice, clearVoice, hearVoice, joinVoice, leaveVoice, voiceIce, voiceWho } from '../src/lib/server/voice.js';
import { createRoom as startSneak, joinRoom as joinSneak, leaveRoom as leaveSneak } from '../src/lib/server/sneak.js';
import { createRoom as startSiege, joinRoom as joinSiege, leaveRoom as leaveSiege } from '../src/lib/server/siege.js';
import { takeOut } from '../src/lib/server/rooms.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { SqliteD1, addPrompt, addUser } from './helpers.js';

// A day safely in the past, so that nothing here depends on the real calendar.
const DAY = '2026-11-20';
const NOW = Date.parse(`${DAY}T12:00:00Z`);
const SECOND = 1000;
const GUEST_A = 'anon:11111111-1111-4111-8111-111111111111';
const GUEST_B = 'anon:22222222-2222-4222-8222-222222222222';
const GUEST_C = 'anon:33333333-3333-4333-8333-333333333333';
const MEMBER = 'member';

/** Without the SFU's app and secret, the voice is not of this Worker. */
const OFF = {};
const ON = { REALTIME_SFU_APP_ID: 'the-app', REALTIME_SFU_BEARER_TOKEN: 'the secret' };

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

/**
 * A stand-in for Cloudflare's SFU where the Worker meets it: its calls. It
 * answers as the documentation says, keeps every call it was given, and may
 * be told to refuse some.
 * @param {{ refuse?: ((path: string, body: any) => { status: number, code: string, why: string } | null) | null, servers?: unknown[] | null }} [options]
 */
function standIn({ refuse = null, servers = [{ urls: 'stun:stun.example:3478' }, { urls: 'turn:turn.example:3478', username: 'a name', credential: 'a word' }] } = {}) {
    /** @type {{ method: string, path: string, body: any, auth: string }[]} */
    const calls = [];
    let serial = 0;
    const real = globalThis.fetch;
    globalThis.fetch = async (input, init = /** @type {RequestInit} */ ({})) => {
        const path = new URL(String(input)).pathname;
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
        calls.push({ method: String(init.method), path, body, auth: String(/** @type {any} */ (init.headers)?.Authorization ?? '') });
        /** @param {number} status @param {unknown} data */
        const answer = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
        const no = refuse ? refuse(path, body) : null;
        if (no) return answer(no.status, { errorCode: no.code, errorDescription: no.why });
        if (path.endsWith('/sessions/new')) return answer(201, { sessionId: `s${++serial}` });
        const id = path.split('/').at(-3);
        if (path.endsWith('/tracks/new')) {
            if (body.sessionDescription) {
                return answer(200, { requiresImmediateRenegotiation: false, tracks: body.tracks.map((/** @type {any} */ one) => ({ mid: one.mid, trackName: one.trackName })), sessionDescription: { type: 'answer', sdp: `the answer of the SFU to ${id}` } });
            }
            return answer(200, {
                requiresImmediateRenegotiation: true,
                tracks: body.tracks.map((/** @type {any} */ one, at) => ({ sessionId: one.sessionId, trackName: one.trackName, mid: String(10 + at) })),
                sessionDescription: { type: 'offer', sdp: `the offer of the SFU to ${id}` }
            });
        }
        if (path.endsWith('/renegotiate')) return answer(200, {});
        if (path.endsWith('/tracks/close')) return answer(200, { requiresImmediateRenegotiation: false, tracks: body.tracks.map((/** @type {any} */ one) => ({ mid: one.mid })) });
        if (path.includes('/turn/keys/')) return servers ? answer(201, { iceServers: servers }) : answer(401, { errorCode: 'unauthorized', errorDescription: 'The key was not accepted.' });
        return answer(404, { errorCode: 'not_found', errorDescription: 'nothing there' });
    };
    return {
        calls,
        /** The calls of one kind: their paths and bodies. @param {string} tail */
        of: (tail) => calls.filter((one) => one.path.endsWith(tail)).map((one) => ({ path: one.path.replace('/v1/apps/the-app', ''), method: one.method, body: one.body })),
        restore: () => {
            globalThis.fetch = real;
        }
    };
}

/** A room of Sneakle with a guest, two more guests and a member in it. */
async function room() {
    const db = new SqliteD1();
    addUser(db, MEMBER, { name: 'Mara' });
    addPrompt(db, DAY, 'en', 'You find an old map in a drawer, and one street on it is missing.');
    const started = await startSneak(db, { userId: GUEST_A, locale: 'en', day: DAY });
    for (const who of [GUEST_B, GUEST_C, MEMBER]) await joinSneak(db, { userId: who, code: started.code, day: DAY });
    return { db, code: started.code };
}

/** The name a guest goes by in what `who` said, by the key they speak under. @param {{ others: { key: string | null, name: string }[] }} who @param {string} key */
const who_others_name = (who, key) => who.others.find((one) => one.key === key)?.name ?? '';

/** What the room's voice keeps of one player. @param {InstanceType<typeof SqliteD1>} db @param {string} userId */
const rowOf = (db, userId) => db.rows('SELECT speak_session, speak_mid, hear_session, seen_at FROM room_voice WHERE user_id = ?', userId).map((row) => ({ ...row }))[0] ?? null;

describe('the voice is of this Worker', () => {
    it('only when the SFU of Cloudflare has its app and its secret here', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            const who = await voiceWho(db, OFF, { userId: GUEST_A, code, now: NOW });
            assert.equal(who.configured, false);
            await refuses(voiceIce(db, OFF, { userId: GUEST_A, code, now: NOW }), 503, 'voice_off');
            await refuses(joinVoice(db, OFF, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW }), 503, 'voice_off');
            await refuses(hearVoice(db, OFF, { userId: GUEST_A, code, now: NOW }), 503, 'voice_off');
            await refuses(answerVoice(db, OFF, { userId: GUEST_A, code, sdp: 'v=0 answer', now: NOW }), 503, 'voice_off');
            assert.equal(sfu.calls.length, 0, 'the SFU is asked nothing');
        } finally {
            sfu.restore();
        }
    });

    it('is asked of nobody outside the room', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            for (const ask of [
                voiceWho(db, ON, { userId: 'stranger', code, now: NOW }),
                voiceIce(db, ON, { userId: 'stranger', code, now: NOW }),
                joinVoice(db, ON, { userId: 'stranger', code, sdp: 'v=0 offer', mid: '0', now: NOW }),
                hearVoice(db, ON, { userId: 'stranger', code, now: NOW }),
                answerVoice(db, ON, { userId: 'stranger', code, sdp: 'v=0 answer', now: NOW })
            ]) await refuses(ask, 403, 'not_a_member');
            await refuses(joinVoice(db, ON, { userId: GUEST_A, code: 'ZZZZZ', sdp: 'v=0 offer', mid: '0', now: NOW }), 404, 'no_room');
            await refuses(joinVoice(db, ON, { userId: GUEST_A, code: 'not-a-code', sdp: 'v=0 offer', mid: '0', now: NOW }), 404, 'no_room');
            assert.equal(sfu.calls.length, 0);
        } finally {
            sfu.restore();
        }
    });
});

describe('coming into the voice', () => {
    it('speaking: the page\'s offer goes to a session of its own, with the mid of its track, and the SFU\'s answer comes back', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            const joined = await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 the offer of the page', mid: '0', now: NOW });
            assert.deepEqual(sfu.of('/sessions/new'), [{ path: '/sessions/new', method: 'POST', body: null }]);
            assert.deepEqual(joined, { answer: { type: 'answer', sdp: `the answer of the SFU to ${joined.key}` }, key: joined.key });
            assert.equal(sfu.calls.every((one) => one.auth === 'Bearer the secret'), true, 'every call carries the app\'s secret');
            assert.deepEqual(sfu.of('/tracks/new'), [
                {
                    path: `/sessions/${joined.key}/tracks/new`,
                    method: 'POST',
                    body: { sessionDescription: { type: 'offer', sdp: 'v=0 the offer of the page' }, tracks: [{ location: 'local', mid: '0', trackName: 'audio' }] }
                }
            ]);
            assert.deepEqual(rowOf(db, GUEST_A), { speak_session: joined.key, speak_mid: '0', hear_session: null, seen_at: new Date(NOW).toISOString() });
        } finally {
            sfu.restore();
        }
    });

    it('speaking again, the microphone of the page gone before is closed, and the room hears the new one', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            const first = await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            const second = await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 another offer', mid: '0', now: NOW + 2 * SECOND });
            assert.notEqual(second.key, first.key);
            assert.deepEqual(sfu.of('/tracks/close'), [{ path: `/sessions/${first.key}/tracks/close`, method: 'PUT', body: { tracks: [{ mid: '0' }], force: true } }]);
            assert.deepEqual(rowOf(db, GUEST_A), { speak_session: second.key, speak_mid: '0', hear_session: null, seen_at: new Date(NOW + 2 * SECOND).toISOString() });
        } finally {
            sfu.restore();
        }
    });

    it('hearing: the voices not yet had are asked of a session of the page\'s own, and the SFU\'s offer comes back with the mid of each', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            const ana = await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            const dee = await joinVoice(db, ON, { userId: MEMBER, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            const asked = sfu.calls.length;
            const heard = await hearVoice(db, ON, { userId: GUEST_B, code, have: [], now: NOW + 2 * SECOND });
            const hearSession = `/sessions/${String(rowOf(db, GUEST_B)?.hear_session)}/tracks/new`;
            assert.deepEqual(sfu.calls.slice(asked).map((one) => one.path.replace('/v1/apps/the-app', '')), ['/sessions/new', hearSession]);
            assert.deepEqual(sfu.of('/tracks/new').at(-1)?.body, { tracks: [{ location: 'remote', sessionId: ana.key, trackName: 'audio' }, { location: 'remote', sessionId: dee.key, trackName: 'audio' }] });
            assert.deepEqual(heard.tracks, [{ key: ana.key, mid: '10' }, { key: dee.key, mid: '11' }]);
            assert.equal(heard.offer?.type, 'offer');
            // What the page has already, it is not given again; and the SFU is not asked.
            const before = sfu.calls.length;
            assert.deepEqual(await hearVoice(db, ON, { userId: GUEST_B, code, have: [ana.key, dee.key], now: NOW + 3 * SECOND }), { offer: null, tracks: [] });
            assert.equal(sfu.calls.length, before);
            // Someone else comes in speaking: asked of the same hear session, that one alone.
            const cy = await joinVoice(db, ON, { userId: GUEST_C, code, sdp: 'v=0 offer', mid: '0', now: NOW + 4 * SECOND });
            const more = await hearVoice(db, ON, { userId: GUEST_B, code, have: [ana.key, dee.key], now: NOW + 5 * SECOND });
            assert.deepEqual(sfu.of('/tracks/new').at(-1), { path: hearSession, method: 'POST', body: { tracks: [{ location: 'remote', sessionId: cy.key, trackName: 'audio' }] } });
            assert.deepEqual(more.tracks, [{ key: cy.key, mid: '10' }]);
            assert.equal(rowOf(db, GUEST_B)?.hear_session, hearSession.split('/').at(-3), 'the hear session stays');
        } finally {
            sfu.restore();
        }
    });

    it('hearing while speaking keeps the microphone: the two sessions are the page\'s together', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            await hearVoice(db, ON, { userId: GUEST_A, code, have: [], now: NOW + 2 * SECOND });
            const mine = rowOf(db, GUEST_A);
            assert.ok(mine?.speak_session && mine?.hear_session && mine.speak_session !== mine.hear_session);
            assert.equal(mine.speak_mid, '0');
            const who = await voiceWho(db, ON, { userId: GUEST_A, code, now: NOW + 3 * SECOND });
            assert.deepEqual(who.you, { speaking: true, hearing: true });
            assert.match(String(who.others[0]?.key), /^s\d+$/);
            assert.equal(who.others[0]?.key, rowOf(db, GUEST_B)?.speak_session, 'a speaker is known by the session it speaks under');
            assert.match(String(who.others[0]?.name), /^Guest [A-Z2-9]{4}$/);
            assert.equal(who.others[0]?.speaking, true);
            assert.equal(who.others.length, 1, 'nobody else is in the voice');
        } finally {
            sfu.restore();
        }
    });

    it('the page\'s answer goes to the SFU under the page\'s hear session, and under nothing else', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await refuses(answerVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 answer', now: NOW }), 409, 'nothing_to_answer');
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await hearVoice(db, ON, { userId: GUEST_B, code, now: NOW + SECOND });
            const before = sfu.calls.length;
            assert.deepEqual(await answerVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 the answer of the page', now: NOW + 2 * SECOND }), { ok: true });
            assert.deepEqual(sfu.calls.slice(before).map((one) => [one.method, one.path.replace('/v1/apps/the-app', ''), one.body]), [['PUT', `/sessions/${rowOf(db, GUEST_B)?.hear_session}/renegotiate`, { sessionDescription: { type: 'answer', sdp: 'v=0 the answer of the page' } }]]);
        } finally {
            sfu.restore();
        }
    });

    it('a page that repeats itself does not spend the SFU\'s calls', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await refuses(joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW + VOICE.paceMs - 1 }), 429, 'voice_fast');
            assert.equal(sfu.calls.length, 2, 'the SFU was asked twice: the session and the track');
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW + VOICE.paceMs });
        } finally {
            sfu.restore();
        }
    });

    it('a page that comes in speaking asks to hear the next moment, and is not told to wait; hearing twice in a breath is', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: MEMBER, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            const asked = sfu.calls.length;
            const heard = await hearVoice(db, ON, { userId: GUEST_A, code, now: NOW + SECOND + 300 });
            assert.equal(heard.tracks.length, 1, 'the other speaker is asked for');
            assert.equal(sfu.calls.length, asked + 2, 'a session and the asking');
            await refuses(hearVoice(db, ON, { userId: GUEST_A, code, now: NOW + SECOND + 300 + VOICE.paceMs - 1 }), 429, 'voice_fast');
        } finally {
            sfu.restore();
        }
    });

    it('an offer with nothing in it is refused before the SFU is asked', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            for (const [sdp, mid] of [['', '0'], ['v=0', ''], [undefined, '0'], [null, null]]) await refuses(joinVoice(db, ON, { userId: GUEST_A, code, sdp, mid, now: NOW }), 400, 'bad_offer');
            assert.equal(sfu.calls.length, 0);
        } finally {
            sfu.restore();
        }
    });

    it('a room\'s voice holds eight, and a page gone from it does not count', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            for (let i = 1; i <= VOICE.most; i++) {
                await db.prepare('INSERT INTO room_voice (game, room_code, user_id, speak_session, speak_mid, seen_at) VALUES (?, ?, ?, ?, ?, ?)').bind('sneak', code, `gone:${i}`, `gone-session-${i}`, '0', new Date(NOW - i * SECOND).toISOString()).run();
            }
            await refuses(joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW }), 409, 'voice_full');
            await refuses(hearVoice(db, ON, { userId: GUEST_A, code, now: NOW }), 409, 'voice_full');
            assert.equal(sfu.calls.length, 0);
            // A minute later none of them asked: the voice is empty again, and there is room.
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW + VOICE.awayMs + SECOND });
            assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_voice')[0].n, 1);
        } finally {
            sfu.restore();
        }
    });
});

describe('who is in the voice', () => {
    it('is kept while their page asks, and no longer: a minute of silence and they are out', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            const joined = await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: MEMBER, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            const mara = rowOf(db, MEMBER)?.speak_session ?? '';
            const seen = await voiceWho(db, ON, { userId: GUEST_B, code, now: NOW + 2 * SECOND });
            // A guest goes by the name the room gives them, which is had from the row and not guessed.
            const who = { ...seen, others: seen.others.map((one) => ({ ...one, name: one.key === joined.key ? who_others_name(seen, joined.key) : one.name })) };
            assert.match(String(who_others_name(seen, joined.key)), /^Guest [A-Z2-9]{4}$/);
            assert.deepEqual(who, {
                configured: true,
                you: null,
                others: [
                    { key: joined.key, name: who_others_name(who, joined.key), speaking: true },
                    { key: String(mara), name: 'Mara', speaking: true }
                ]
            });
            // Only a player's own asking writes their row down: Bo's asking touched neither.
            assert.equal(rowOf(db, GUEST_A)?.seen_at, new Date(NOW).toISOString());
            assert.equal(rowOf(db, MEMBER)?.seen_at, new Date(NOW + SECOND).toISOString());
            // Ana's page asks again within the minute, as a page in the voice does every few seconds; the member's does not.
            await voiceWho(db, ON, { userId: GUEST_A, code, now: NOW + 30 * SECOND });
            // Just short of a minute since the member's page asked: still in the voice.
            const late = NOW + SECOND + VOICE.awayMs - 1;
            assert.deepEqual((await voiceWho(db, ON, { userId: GUEST_A, code, now: late })).others.map((one) => one.name), ['Mara']);
            // A minute and more: gone, and the row with them.
            const after = NOW + SECOND + VOICE.awayMs + SECOND;
            assert.deepEqual(await voiceWho(db, ON, { userId: GUEST_A, code, now: after }), { configured: true, you: { speaking: true, hearing: false }, others: [] });
            assert.equal(rowOf(db, MEMBER), null);
            assert.equal(sfu.of('/tracks/close').length, 0, 'the SFU is not asked to close what a page left: nothing more comes from that page');
        } finally {
            sfu.restore();
        }
    });

    it('is named as the room names them', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: GUEST_C, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            const who = await voiceWho(db, ON, { userId: GUEST_B, code, now: NOW + SECOND });
            assert.match(String(who.others[0]?.name), /^Guest [A-Z2-9]{4}$/);
        } finally {
            sfu.restore();
        }
    });
});

describe('leaving the voice', () => {
    it('the row goes, the microphone is closed in the SFU without a negotiation, and the others hear nothing more', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            const joined = await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            await hearVoice(db, ON, { userId: GUEST_A, code, now: NOW + 2 * SECOND });
            const before = sfu.calls.length;
            assert.deepEqual(await leaveVoice(db, ON, { userId: GUEST_A, code, now: NOW + 3 * SECOND }), { ok: true });
            assert.deepEqual(sfu.calls.slice(before).map((one) => [one.method, one.path.replace('/v1/apps/the-app', ''), one.body]), [['PUT', `/sessions/${joined.key}/tracks/close`, { tracks: [{ mid: '0' }], force: true }]]);
            assert.equal(rowOf(db, GUEST_A), null);
            assert.deepEqual((await voiceWho(db, ON, { userId: GUEST_B, code, now: NOW + 4 * SECOND })).others, []);
            // Leaving again asks nothing.
            const again = sfu.calls.length;
            assert.deepEqual(await leaveVoice(db, ON, { userId: GUEST_A, code, now: NOW + 5 * SECOND }), { ok: true });
            assert.equal(sfu.calls.length, again);
        } finally {
            sfu.restore();
        }
    });

    it('the hearing alone may be let go, and the microphone stays', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            const joined = await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            await hearVoice(db, ON, { userId: GUEST_A, code, now: NOW + 2 * SECOND });
            const before = sfu.calls.length;
            await leaveVoice(db, ON, { userId: GUEST_A, code, hear: true, now: NOW + 3 * SECOND });
            assert.equal(sfu.calls.length, before, 'the SFU is asked nothing: the page closes what it held');
            assert.deepEqual(rowOf(db, GUEST_A), { speak_session: joined.key, speak_mid: '0', hear_session: null, seen_at: new Date(NOW + 3 * SECOND).toISOString() });
            // One who only hears, and lets the hearing go, is out of the voice.
            await leaveVoice(db, ON, { userId: GUEST_A, code, now: NOW + 4 * SECOND });
            await hearVoice(db, ON, { userId: GUEST_A, code, have: [], now: NOW + 6 * SECOND });
            assert.ok(rowOf(db, GUEST_A)?.hear_session);
            await leaveVoice(db, ON, { userId: GUEST_A, code, hear: true, now: NOW + 7 * SECOND });
            assert.equal(rowOf(db, GUEST_A), null);
        } finally {
            sfu.restore();
        }
    });

    it('whoever leaves the room, or is taken out of it, is out of its voice at once', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            await joinVoice(db, ON, { userId: GUEST_C, code, sdp: 'v=0 offer', mid: '0', now: NOW + 2 * SECOND });
            // Bo leaves the room by the door: out of the voice, though the door asks for nobody's sessions.
            await leaveSneak(db, { userId: GUEST_B, code, day: DAY });
            assert.equal(rowOf(db, GUEST_B), null);
            // Whoever runs the room takes Cleo out.
            await takeOut(db, db.rows('SELECT * FROM sneak_rooms WHERE code = ?', code)[0], { userId: GUEST_A, target: GUEST_C });
            assert.equal(rowOf(db, GUEST_C), null);
            assert.ok(rowOf(db, GUEST_A), 'whoever stayed keeps the voice');
            // And a room of Siege the same.
            const siege = await startSiege(db, { userId: MEMBER, locale: 'en', day: DAY });
            await joinSiege(db, { userId: GUEST_B, code: siege.code, day: DAY });
            await joinVoice(db, ON, { userId: GUEST_B, code: siege.code, sdp: 'v=0 offer', mid: '0', now: NOW + 10 * SECOND });
            assert.equal(db.rows('SELECT game FROM room_voice WHERE user_id = ?', GUEST_B)[0].game, 'siege');
            await leaveSiege(db, { userId: GUEST_B, code: siege.code, day: DAY });
            assert.equal(rowOf(db, GUEST_B), null);
        } finally {
            sfu.restore();
        }
    });

    it('whoever was taken out of the room may still leave its voice', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await db.prepare('DELETE FROM sneak_members WHERE user_id = ?').bind(GUEST_B).run();
            await refuses(voiceWho(db, ON, { userId: GUEST_B, code, now: NOW + SECOND }), 403, 'not_a_member');
            assert.deepEqual(await leaveVoice(db, ON, { userId: GUEST_B, code, now: NOW + SECOND }), { ok: true });
            assert.equal(rowOf(db, GUEST_B), null);
        } finally {
            sfu.restore();
        }
    });
});

describe('the SFU refuses, or cannot be reached', () => {
    it('a microphone the SFU will not take is not kept, and the page is told to try again', async () => {
        const { db, code } = await room();
        const sfu = standIn({ refuse: (path) => (path.endsWith('/tracks/new') ? { status: 400, code: 'invalid_session_description', why: 'SDP cannot be accepted' } : null) });
        try {
            await refuses(joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW }), 503, 'voice_failed');
            assert.equal(rowOf(db, GUEST_A), null);
            assert.equal((await voiceWho(db, ON, { userId: GUEST_A, code, now: NOW + SECOND })).you, null);
        } finally {
            sfu.restore();
        }
    });

    it('a hear session the SFU refuses is let go of, that the page makes a new one', async () => {
        const { db, code } = await room();
        let refuse = false;
        const sfu = standIn({ refuse: (path, body) => (refuse && path.endsWith('/tracks/new') && !body?.sessionDescription ? { status: 406, code: 'invalid_request', why: 'another negotiation is under way' } : null) });
        try {
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await hearVoice(db, ON, { userId: GUEST_B, code, now: NOW + 2 * SECOND });
            assert.ok(rowOf(db, GUEST_B)?.hear_session);
            await joinVoice(db, ON, { userId: MEMBER, code, sdp: 'v=0 offer', mid: '0', now: NOW + 3 * SECOND });
            refuse = true;
            await refuses(hearVoice(db, ON, { userId: GUEST_B, code, have: [rowOf(db, GUEST_A)?.speak_session], now: NOW + 5 * SECOND }), 503, 'voice_failed');
            assert.equal(rowOf(db, GUEST_B)?.hear_session, null);
            assert.ok(rowOf(db, GUEST_B)?.speak_session === null, 'a page that only hears keeps no microphone');
        } finally {
            sfu.restore();
        }
    });

    it('an answer the SFU will not take leaves the hear session of no use', async () => {
        const { db, code } = await room();
        const sfu = standIn({ refuse: (path) => (path.endsWith('/renegotiate') ? { status: 400, code: 'invalid_session_description', why: 'the answer cannot be replayed' } : null) });
        try {
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await hearVoice(db, ON, { userId: GUEST_B, code, now: NOW + 2 * SECOND });
            await refuses(answerVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 answer', now: NOW + 3 * SECOND }), 503, 'voice_failed');
            assert.equal(rowOf(db, GUEST_B)?.hear_session, null);
        } finally {
            sfu.restore();
        }
    });

    it('out of reach: nothing is kept, and the page is told to try again', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            globalThis.fetch = async () => {
                throw new Error('the SFU did not answer');
            };
            await refuses(joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW }), 503, 'voice_failed');
            assert.equal(rowOf(db, GUEST_A), null);
        } finally {
            sfu.restore();
        }
    });
});

describe('the servers of the voice', () => {
    it('with a TURN key, the list of the SFU is handed on as it is, under the key and not the app', async () => {
        const { db, code } = await room();
        const servers = [{ urls: ['stun:stun.example:3478'] }, { urls: ['turn:turn.example:3478?transport=udp'], username: 'a name', credential: 'a word' }];
        const sfu = standIn({ servers });
        try {
            const env = { ...ON, TURN_KEY_ID: 'key-one', TURN_KEY_API_TOKEN: 'the key' };
            const first = await voiceIce(db, env, { userId: GUEST_A, code, now: NOW });
            assert.deepEqual(first, { iceServers: servers });
            const call = sfu.calls[0];
            assert.equal(call.path, '/v1/turn/keys/key-one/credentials/generate-ice-servers');
            assert.equal(call.auth, 'Bearer the key');
            assert.deepEqual(call.body, { ttl: VOICE.ttlSeconds });
            // Asked for once in a while: the same key gives the same servers without asking again.
            await voiceIce(db, env, { userId: GUEST_B, code, now: NOW + SECOND });
            assert.equal(sfu.calls.length, 1);
            await voiceIce(db, env, { userId: GUEST_B, code, now: NOW + VOICE.ttlSeconds * 500 });
            assert.equal(sfu.calls.length, 2);
        } finally {
            sfu.restore();
        }
    });

    it('without a TURN key, STUN alone; a key that gives none, STUN alone', async () => {
        const { db, code } = await room();
        const sfu = standIn({ servers: null });
        try {
            const alone = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
            assert.deepEqual(await voiceIce(db, ON, { userId: GUEST_A, code, now: NOW }), { iceServers: alone });
            assert.deepEqual(await voiceIce(db, { ...ON, TURN_KEY_ID: 'key-two', TURN_KEY_API_TOKEN: 'the key' }, { userId: GUEST_A, code, now: NOW + SECOND }), { iceServers: alone });
            assert.equal(sfu.calls.length, 1, 'only the key was asked');
        } finally {
            sfu.restore();
        }
    });
});

describe('the night', () => {
    it('empties the voice of the rooms gone quiet', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            assert.equal(await clearVoice(db, NOW + VOICE.awayMs + 2 * SECOND), 2);
            assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_voice')[0].n, 0);
        } finally {
            sfu.restore();
        }
    });

    it('leaves a call going on at night where it is', async () => {
        const { db, code } = await room();
        const sfu = standIn();
        try {
            await joinVoice(db, ON, { userId: GUEST_A, code, sdp: 'v=0 offer', mid: '0', now: NOW });
            await joinVoice(db, ON, { userId: GUEST_B, code, sdp: 'v=0 offer', mid: '0', now: NOW + SECOND });
            // A's page keeps asking after the voice; B's has stopped.
            await voiceWho(db, ON, { userId: GUEST_A, code, now: NOW + 30 * SECOND });
            assert.equal(await clearVoice(db, NOW + 70 * SECOND), 1);
            const left = db.rows('SELECT user_id FROM room_voice');
            assert.equal(left.length, 1);
            assert.equal(String(left[0].user_id), GUEST_A);
        } finally {
            sfu.restore();
        }
    });
});
