// The chat of a room (src/lib/oulipo/chat-rules.js, src/lib/server/chat.js):
// plain text only; read and written by whoever is in the room and nobody
// else; a pace on writing; gone when the room has been quiet a quarter of an
// hour, and each night whatever the rooms gone quiet left.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CHAT, chatText } from '../src/lib/oulipo/chat-rules.js';
import { chatSince, clearChats, sayInRoom } from '../src/lib/server/chat.js';
import { createRoom as startSneak, joinRoom as joinSneak } from '../src/lib/server/sneak.js';
import { createRoom as startSiege, joinRoom as joinSiege } from '../src/lib/server/siege.js';
import { createRoom as startBasta, joinRoom as joinBasta } from '../src/lib/server/basta-room.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { POST as sayRoute } from '../src/routes/api/room/chat/+server.js';
import { POST as sinceRoute } from '../src/routes/api/room/chat/since/+server.js';
import { SqliteD1, addPrompt, addUser } from './helpers.js';

// A day safely in the past, so that nothing here depends on the real calendar.
const DAY = '2026-11-20';
const NOW = Date.parse(`${DAY}T12:00:00Z`);
const MINUTE = 60_000;
const GUEST_A = 'anon:11111111-1111-4111-8111-111111111111';
const GUEST_B = 'anon:22222222-2222-4222-8222-222222222222';

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

/** A room of Sneakle with a guest, another guest and a member in it. */
async function room() {
    const db = new SqliteD1();
    addUser(db, 'member', { name: 'Mara' });
    addPrompt(db, DAY, 'en', 'You find an old map in a drawer, and one street on it is missing.');
    const started = await startSneak(db, { userId: GUEST_A, locale: 'en', day: DAY });
    await joinSneak(db, { userId: GUEST_B, code: started.code, day: DAY });
    await joinSneak(db, { userId: 'member', code: started.code, day: DAY });
    return { db, code: started.code };
}

describe('a message as it is kept', () => {
    it('is letters, digits and the marks of a sentence; nothing a page could take for a link, a tag or a mark-up', () => {
        assert.equal(chatText('  Hola, ¿vamos   a la otra ronda?  '), 'Hola, ¿vamos a la otra ronda?');
        assert.equal(chatText('¡Dale! — «Va» “que yo” l’abro…'), '¡Dale! — «Va» “que yo” l’abro…');
        assert.equal(chatText('<b>todo</b> en <script>alert(1)</script>'), 'b todo b en script alert(1) script');
        assert.equal(chatText('mira https://oulipo.party/sneakle @ana #ronda {x}'), 'mira https: oulipo.party sneakle ana ronda x');
        assert.equal(chatText('una\nlínea\totra'), 'una línea otra');
        assert.equal(chatText('x'.repeat(CHAT.maxChars + 40)).length, CHAT.maxChars);
        assert.equal(chatText(null), '');
        assert.equal(chatText('  <>  '), '');
    });
});

describe('the chat of a room', () => {
    it('is read and written by whoever is in the room, and by nobody else', async () => {
        const { db, code } = await room();
        await refuses(chatSince(db, { userId: 'stranger', code, now: NOW }), 403, 'not_a_member');
        await refuses(sayInRoom(db, { userId: 'stranger', code, text: 'Hola', now: NOW }), 403, 'not_a_member');
        await refuses(sayInRoom(db, { userId: GUEST_A, code: 'ZZZZZ', text: 'Hola', now: NOW }), 404, 'no_room');
        await refuses(sayInRoom(db, { userId: GUEST_A, code: 'no-es-un-codigo', text: 'Hola', now: NOW }), 404, 'no_room');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 0, 'nothing was kept of what was refused');
    });

    it('carries what was said, in its order, with who said it', async () => {
        const { db, code } = await room();
        let now = NOW;
        const said = await sayInRoom(db, { userId: GUEST_A, code, text: '¿Abrimos otra ronda?', now });
        assert.deepEqual(said.messages.map((one) => [one.text, one.mine]), [['¿Abrimos otra ronda?', true]]);
        assert.ok(said.last > 0);
        assert.equal(said.messages[0].at, new Date(now).toISOString());
        now += CHAT.paceMs;
        await sayInRoom(db, { userId: 'member', code, text: 'Dale, yo la abro.', now });
        // Only what came after the first message, as another guest sees it.
        const seen = await chatSince(db, { userId: GUEST_B, code, after: said.last, now });
        assert.deepEqual(
            seen.messages.map((one) => [one.name, one.text, one.mine]),
            [['Mara', 'Dale, yo la abro.', false]]
        );
        // From the beginning: both, in order; the guest under the name the room gives them; a member under their own.
        const all = await chatSince(db, { userId: 'member', code, after: 0, now });
        assert.deepEqual(all.messages.map((one) => one.text), ['¿Abrimos otra ronda?', 'Dale, yo la abro.']);
        assert.match(String(all.messages[0].name), /^Guest [A-Z2-9]{4}$/);
        assert.deepEqual(all.messages.map((one) => one.mine), [false, true]);
        assert.equal(all.last, seen.last);
    });

    it('is written a message and a half apart at least, and thirty times a minute at most', async () => {
        const { db, code } = await room();
        let now = NOW;
        await sayInRoom(db, { userId: GUEST_A, code, text: 'Uno', now });
        await refuses(sayInRoom(db, { userId: GUEST_A, code, text: 'Dos', now: now + CHAT.paceMs - 1 }), 429, 'chat_fast');
        // Another player writes at once, untroubled.
        assert.equal((await sayInRoom(db, { userId: GUEST_B, code, text: 'Yo también', now })).messages.length, 2);
        now += CHAT.paceMs;
        assert.equal((await sayInRoom(db, { userId: GUEST_A, code, text: 'Dos', now })).messages.length, 3);
        // The minute fills up.
        for (let i = 3; i <= CHAT.perMinute; i++) {
            now += CHAT.paceMs;
            await sayInRoom(db, { userId: GUEST_A, code, text: `Mensaje ${i}`, now });
        }
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat WHERE user_id = ?', GUEST_A)[0].n, CHAT.perMinute);
        await refuses(sayInRoom(db, { userId: GUEST_A, code, text: 'Demasiado', now: now + CHAT.paceMs }), 429, 'chat_fast');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, CHAT.perMinute + 1, 'a refused message is not kept');
        // A minute after the first of them, there is room again.
        now += CHAT.paceMs + MINUTE;
        assert.equal((await sayInRoom(db, { userId: GUEST_A, code, text: 'Otra vez', now })).messages.length, CHAT.perMinute + 2);
    });

    it('takes nothing that is not text', async () => {
        const { db, code } = await room();
        for (const text of ['', '   ', '<>', null, undefined]) await refuses(sayInRoom(db, { userId: GUEST_A, code, text, now: NOW }), 400, 'chat_empty');
    });

    it('goes when the room has been quiet a quarter of an hour, and not before', async () => {
        const { db, code } = await room();
        let now = NOW;
        await sayInRoom(db, { userId: GUEST_A, code, text: '¿Hay alguien?', now });
        const askedAt = () => db.rows('SELECT asked_at FROM room_chat_rooms')[0].asked_at;
        assert.equal(askedAt(), new Date(now).toISOString(), 'the first asking is written down');
        // The moment of the last asking is written down now and then, not at every ask.
        now += 10_000;
        await chatSince(db, { userId: GUEST_B, code, now });
        assert.equal(askedAt(), new Date(NOW).toISOString());
        // A quarter of an hour less a minute since anybody asked: still there.
        now = NOW + 14 * MINUTE;
        assert.equal((await chatSince(db, { userId: GUEST_A, code, now })).messages.length, 1);
        const lastAsk = now;
        // A quarter of an hour since anybody asked: gone, and the next message starts a new chat.
        now = lastAsk + 15 * MINUTE;
        assert.deepEqual(await chatSince(db, { userId: GUEST_A, code, now }), { messages: [], last: 0 });
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 0);
        assert.equal(askedAt(), new Date(now).toISOString());
        now += CHAT.paceMs;
        assert.equal((await sayInRoom(db, { userId: GUEST_A, code, text: '¿Volvió alguien?', now })).messages.length, 1);
    });

    it('is in every room that has several players, and a code is the room it names', async () => {
        const db = new SqliteD1();
        addPrompt(db, DAY, 'en', 'You find an old map in a drawer, and one street on it is missing.');
        const siege = await startSiege(db, { userId: GUEST_A, locale: 'en', day: DAY });
        await joinSiege(db, { userId: GUEST_B, code: siege.code, day: DAY });
        const basta = await startBasta(db, { userId: GUEST_A, locale: 'en', day: DAY });
        await sayInRoom(db, { userId: GUEST_A, code: siege.code, text: 'Ready?', now: NOW });
        await sayInRoom(db, { userId: GUEST_A, code: basta.code, text: 'Letra y categoría', now: NOW });
        assert.deepEqual(
            db.rows('SELECT game, text FROM room_chat ORDER BY id').map((row) => ({ ...row })),
            [
                { game: 'siege', text: 'Ready?' },
                { game: 'basta', text: 'Letra y categoría' }
            ]
        );
        assert.equal((await chatSince(db, { userId: GUEST_B, code: siege.code, now: NOW })).messages.length, 1);
        // Bo is in the siege room and not in the Basta one.
        await refuses(chatSince(db, { userId: GUEST_B, code: basta.code, now: NOW }), 403, 'not_a_member');
        await refuses(sayInRoom(db, { userId: GUEST_B, code: basta.code, text: '¿Puedo?', now: NOW }), 403, 'not_a_member');
    });

    it('each night, whatever the rooms gone quiet left goes', async () => {
        const { db, code } = await room();
        await sayInRoom(db, { userId: GUEST_A, code, text: 'Uno', now: NOW });
        await sayInRoom(db, { userId: GUEST_B, code, text: 'Dos', now: NOW });
        await chatSince(db, { userId: GUEST_A, code, now: NOW });
        assert.equal(await clearChats(db, NOW + CHAT.quietMinutes * MINUTE + 1), 2);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat_rooms')[0].n, 0);
    });

    it('a room still saying things at night keeps its chat, whole', async () => {
        const { db, code } = await room();
        const evening = NOW + 2 * 60 * MINUTE;
        await sayInRoom(db, { userId: GUEST_A, code, text: 'Uno', now: evening - 20 * MINUTE });
        await sayInRoom(db, { userId: GUEST_B, code, text: 'Dos', now: evening - 10 * MINUTE });
        await chatSince(db, { userId: GUEST_A, code, now: evening });
        assert.equal(await clearChats(db, evening + MINUTE), 0);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 2);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat_rooms')[0].n, 1);
    });

    it('is asked for as the pages ask', async () => {
        const { db, code } = await room();
        /** As a page asks a route: a player at a local address. @param {typeof sayRoute} route @param {string} path @param {Record<string, unknown>} body @param {string} [who] */
        const ask = (route, path, body, who = GUEST_A) =>
            route({
                locals: { db, user: { id: who } },
                cookies: { get: () => undefined },
                request: new Request(`http://127.0.0.1:8788${path}`, { method: 'POST', headers: { origin: 'http://127.0.0.1:8788', 'content-type': 'application/json' }, body: JSON.stringify(body) }),
                url: new URL(`http://127.0.0.1:8788${path}`)
            });
        const said = await ask(sayRoute, '/api/room/chat', { code, text: 'Por la ruta', after: 0 });
        assert.equal(said.status, 200);
        assert.deepEqual((await said.json()).messages.map((one) => [one.text, one.mine]), [['Por la ruta', true]]);
        const since = await ask(sinceRoute, '/api/room/chat/since', { code, after: 0 }, GUEST_B);
        assert.equal((await since.json()).messages.length, 1);
        const fast = await ask(sayRoute, '/api/room/chat', { code, text: 'Otra' });
        assert.equal(fast.status, 429);
        assert.equal((await fast.json()).error, 'chat_fast');
        const nothing = await ask(sayRoute, '/api/room/chat', { code, text: '   ' });
        assert.equal(nothing.status, 400);
        const outsider = await ask(sinceRoute, '/api/room/chat/since', { code, after: 0 }, 'stranger');
        assert.equal(outsider.status, 403);
    });
});

describe('a room gone quiet, and two asks in one breath', () => {
    it('loses what was said before the quiet, and keeps a word that landed as the quiet was read', async () => {
        const { db, code } = await room();
        await sayInRoom(db, { userId: GUEST_A, code, text: 'Antes del silencio', now: NOW - 20 * MINUTE });
        const game = String(db.rows('SELECT game FROM sneak_rooms WHERE code = ?', code)[0].game);
        // Said just now, between the reading of the quiet and its taking.
        await db
            .prepare('INSERT INTO room_chat (game, room_code, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)')
            .bind(game, code, GUEST_B, 'Dicha al leer el silencio', new Date(NOW).toISOString())
            .run();
        const seen = await chatSince(db, { userId: 'member', code, now: NOW });
        assert.deepEqual(
            seen.messages.map((one) => one.text),
            ['Dicha al leer el silencio']
        );
    });

    it('keeps its pace where the line is written: two asks in one breath make one line', async () => {
        const { db, code } = await room();
        const first = sayInRoom(db, { userId: GUEST_A, code, text: 'Una', now: NOW });
        const second = sayInRoom(db, { userId: GUEST_A, code, text: 'Y otra', now: NOW }).catch((error) => error);
        const [one, two] = await Promise.all([first, second]);
        assert.deepEqual(
            one.messages.map((line) => line.text),
            ['Una']
        );
        assert.ok(two instanceof DuelError && two.status === 429 && two.code === 'chat_fast', 'the second is told to wait');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 1);
    });
});
