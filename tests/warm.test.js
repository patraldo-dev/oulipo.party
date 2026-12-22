// The night's warming (src/lib/server/warm.js, asked for by the road
// POST /api/warm): the Worker's clock alone is answered — a request that came
// in from the world, wearing anything Cloudflare sets on it or saying
// whatever it likes, is not, and nothing runs; a second lock set on the
// Worker is carried by the clock's call and by nobody else's; and the
// cleaning it ends with takes only what the rooms gone quiet left.
// node --test tests/warm.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { SqliteD1 } from './helpers.js';
import { duelDay } from '../src/lib/server/oulipo-duel.js';
import { answerTheNight, fromTheClock } from '../src/lib/server/warm.js';

const SITE = 'https://oulipo.party';
/** The small hours of a day, when the clock calls. */
const NIGHT = Date.parse('2026-12-21T06:07:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SECOND = 1000;
const A = 'anon:11111111-1111-4111-8111-111111111111';
const B = 'anon:22222222-2222-4222-8222-222222222222';
/** What Cloudflare sets on a request it carries in. */
const EDGE = { 'cf-connecting-ip': '203.0.113.7', 'cf-ray': '9f1a2b3c4d5e6f7a-GDL', 'cf-visitor': '{"scheme":"https"}', 'x-forwarded-for': '203.0.113.7', 'x-forwarded-proto': 'https', 'cdn-loop': 'cloudflare' };
/** What the edge knows of a request it carries in. */
const CF = { colo: 'GDL', country: 'MX', city: 'Guadalajara' };

/** The call the clock makes: in-process, and bare. @param {Record<string, string>} [extra] */
const ofTheClock = (extra = {}) => new Request(`${SITE}/api/warm`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', ...extra } });

/**
 * A call from the world, with the origin the site itself would send.
 * @param {{ headers?: Record<string, string>, cf?: object }} [how]
 */
const ofTheWorld = ({ headers = EDGE, cf = CF } = {}) => {
    const request = new Request(`${SITE}/api/warm`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', ...headers } });
    Object.defineProperty(request, 'cf', { value: cf, configurable: true });
    return request;
};

/** The night's work with no model to write with says so for every page: a test has no use of it. @param {() => Promise<unknown>} work */
async function quietly(work) {
    const said = console.error;
    console.error = () => {};
    try {
        return await work();
    } finally {
        console.error = said;
    }
}

/** A database at nightfall: a room gone quiet hours ago, a room still saying things, and a page in each that was in the voice. */
async function nightfall() {
    const db = new SqliteD1();
    const at = (moment) => new Date(moment).toISOString();
    const say = (code, who, text, moment) => db.prepare('INSERT INTO room_chat (game, room_code, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').bind('sneakle', code, who, text, at(moment)).run();
    const asked = (code, moment) => db.prepare('INSERT INTO room_chat_rooms (game, room_code, asked_at) VALUES (?, ?, ?)').bind('sneakle', code, at(moment)).run();
    const inTheVoice = (code, who, moment) => db.prepare('INSERT INTO room_voice (game, room_code, user_id, seen_at) VALUES (?, ?, ?, ?)').bind('sneakle', code, who, at(moment)).run();
    await say('QUIET', A, 'Nos vemos mañana', NIGHT - 3 * HOUR);
    await say('QUIET', B, 'Hasta la próxima', NIGHT - 2 * HOUR);
    await asked('QUIET', NIGHT - 2 * HOUR);
    await inTheVoice('QUIET', A, NIGHT - 4 * HOUR);
    await say('LIVE', A, '¿Otra ronda?', NIGHT - 2 * HOUR);
    await say('LIVE', B, 'Dale', NIGHT - MINUTE);
    await asked('LIVE', NIGHT - MINUTE);
    await inTheVoice('LIVE', B, NIGHT - 10 * SECOND);
    return db;
}

describe('who may ask for the warming', () => {
    it('the clock, asking in-process and bare, is answered', () => {
        assert.equal(fromTheClock(ofTheClock(), undefined, undefined), true);
        assert.equal(fromTheClock(ofTheClock(), null, {}), true);
        // A lock set to nothing is no lock.
        assert.equal(fromTheClock(ofTheClock(), undefined, { WARM_SECRET: '' }), true);
    });

    it('a request that came in from the world is not, whatever else it says', () => {
        assert.equal(fromTheClock(ofTheWorld(), CF, undefined), false);
        // The headers alone, as when the `cf` object is not handed on.
        assert.equal(fromTheClock(ofTheWorld(), undefined, undefined), false);
        // The `cf` object alone.
        assert.equal(fromTheClock(ofTheWorld({ headers: {} }), CF, undefined), false);
        // Without a lock set, a header that carries one changes nothing for the world.
        assert.equal(fromTheClock(ofTheWorld({ headers: { ...EDGE, 'x-warm-secret': 'anything' } }), CF, undefined), false);
    });

    it('each mark of the edge is enough alone, and one sent to look like the world only has a call refused', () => {
        for (const name of ['cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cf-worker', 'cf-ipcountry', 'cf-ew-via', 'cdn-loop', 'x-forwarded-for', 'x-real-ip', 'true-client-ip', 'cf-pseudo-ipv4']) {
            assert.equal(fromTheClock(ofTheWorld({ headers: { [name]: 'x' } }), undefined, undefined), false, name);
        }
        assert.equal(fromTheClock(ofTheClock({ 'x-forwarded-for': '127.0.0.1' }), undefined, undefined), false);
    });

    it('a second lock set on the Worker is carried by the clock, and by nobody else', () => {
        const env = { WARM_SECRET: 'a long and quiet word' };
        assert.equal(fromTheClock(ofTheClock(), undefined, env), false);
        assert.equal(fromTheClock(ofTheClock({ 'x-warm-secret': 'a long and quiet worD' }), undefined, env), false);
        assert.equal(fromTheClock(ofTheClock({ 'x-warm-secret': 'a long and quiet word' }), undefined, env), true);
        assert.equal(fromTheClock(ofTheClock({ 'x-warm-secret': 'a long and quiet  word' }), undefined, env), false);
        assert.equal(fromTheClock(ofTheWorld({ headers: { ...EDGE, 'x-warm-secret': 'a long and quiet word' } }), CF, env), false);
    });
});

describe('the night', () => {
    it('asked by the world: nothing is answered and nothing runs', async () => {
        const db = await nightfall();
        const answer = await answerTheNight({ request: ofTheWorld(), db, ai: null, assets: null, now: NIGHT });
        assert.equal(answer.status, 404);
        assert.deepEqual(answer.body, { error: 'not_found' });
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat')[0].n, 4);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_chat_rooms')[0].n, 2);
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM room_voice')[0].n, 2);
    });

    it('asked by the clock: the night runs to its cleaning, and takes only what the rooms gone quiet left', async () => {
        const db = await nightfall();
        const answer = await quietly(() => answerTheNight({ request: ofTheClock(), db, ai: null, assets: null, now: NIGHT }));
        assert.equal(answer.status, 200);
        const body = /** @type {any} */ (answer.body);
        assert.equal(body.day, duelDay());
        assert.deepEqual(Object.keys(body.pages), ['en', 'es', 'fr']);
        assert.ok(String(body.miroir).startsWith('without '), String(body.miroir));
        assert.ok(String(body.ruleta).startsWith('without '), String(body.ruleta));
        assert.deepEqual(body.pruned, { clocks: 0, counters: 0, guests: 0, chats: 2, voices: 1 });
        assert.deepEqual(
            db.rows('SELECT room_code FROM room_chat ORDER BY id').map((one) => one.room_code),
            ['LIVE', 'LIVE']
        );
        assert.deepEqual(
            db.rows('SELECT room_code FROM room_chat_rooms ORDER BY room_code').map((one) => one.room_code),
            ['LIVE']
        );
        assert.deepEqual(
            db.rows('SELECT room_code FROM room_voice').map((one) => one.room_code),
            ['LIVE']
        );
    });
});
