// Gulliver as the arbiter of a Sneakle round's reading
// (src/lib/server/sneak-gulliver.js, challengeSneak in
// src/lib/server/sneak.js): a reader brings a piece to him, he rules on
// whether it answers the round's stimulus and on nothing else, a piece he
// takes from the round earns nobody anything and counts as read by everybody,
// and whoever brought it gains or loses by his ruling.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { SAPPHO_MODEL } from '../src/lib/server/sappho-persona.js';
import { challengeVerdict, readRuling } from '../src/lib/server/sneak-gulliver.js';
import { DuelError } from '../src/lib/server/oulipo-duel.js';
import { challengeSneak, createRoom, guessSneak, joinRoom, lockSneak, prepareSneak, stateOf } from '../src/lib/server/sneak.js';
import { SNEAK } from '../src/lib/oulipo/sneak-rules.js';
import { pickFiveWords } from '../src/lib/oulipo/smuggle-rules.js';
import { SqliteD1, addUser, fakeAi } from './helpers.js';

// A day safely in the past, so that nothing here depends on the real calendar.
const DAY = '2026-11-20';
const STIMULUS = 'You find an old map in a drawer, and one street on it is missing.';
/** Gulliver's hidden piece: rich enough to deal from. */
const PIECE =
    'The lighthouse keeper poured lukewarm coffee into a chipped enamel mug and watched the fog swallow the harbor. ' +
    'Somewhere beneath the water, a sunken trawler held its rusted secrets, and the buoy moaned against the kelp. ' +
    'She opened a weathered logbook, its pages soft with salt, and read about a winter storm that shattered the lantern glass. ' +
    'A curlew wandered across the shingle, probing the wrack for crabs, indifferent to her melancholy. ' +
    'When twilight deepened, she climbed the spiral staircase, lit the wick, and listened to the machinery hum. ' +
    'The beam swept across the headland, touching a derelict cottage, a tangle of blackthorn, a deserted cove.';
/** Words in every piece below that Gulliver's piece never holds: safe to pick as bait. */
const BAIT = ['compass', 'ferry', 'bell'];
/** A piece of the right length holding the five words it is given. @param {string[]} words */
const pieceFor = (words) =>
    (
        `We waited by the rain-slicked dock while the clerk stacked mugs behind the warm counter. ` +
        `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
        `near the quiet ticket window, where tickets had sold out. Someone folded a damp newspaper beside ` +
        `${words[2]} and tapped a brass compass on the bench, speaking of ${words[3]} before the ferry bell ` +
        `echoed across ${words[4]} and the dark water.`
    ).trim();
const PLAYERS = ['ana', 'bo', 'cleo'];

/** @param {Promise<unknown>} promise @param {number} status @param {string} code */
async function refuses(promise, status, code) {
    await assert.rejects(promise, (error) => error instanceof DuelError && error.status === status && error.code === code);
}

/** The room with its players, its words, and the day's page. */
async function opened() {
    const db = new SqliteD1();
    for (const id of PLAYERS) addUser(db, id, { name: id.toUpperCase() });
    await db
        .prepare('INSERT INTO smuggle_days (id, locale, smuggle_date, prompt_text, gulliver_piece, words, model) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(`day-en-${DAY}`, 'en', DAY, STIMULUS, PIECE, JSON.stringify(pickFiveWords(PIECE, STIMULUS, 'en')), 'test')
        .run();
    const started = await createRoom(db, { userId: 'ana', locale: 'en', day: DAY });
    for (const id of PLAYERS.slice(1)) await joinRoom(db, { userId: id, code: started.code, day: DAY });
    const words = {};
    for (const id of PLAYERS) words[id] = (await prepareSneak(db, fakeAi(), { userId: id, code: started.code, day: DAY })).words;
    const roundId = String((await stateOf(db, 'ana', started.code, DAY)).roundId);
    return { db, code: started.code, roundId, words };
}

/** A room of Sneakle with three players, still writing. */
async function writing() {
    const opened_ = await opened();
    return { ...opened_, lock: (/** @type {string} */ id) => lockSneak(opened_.db, { userId: id, code: opened_.code, day: DAY, story: pieceFor(opened_.words[id]) }) };
}

/** The same with every piece locked, and the round open for reading. */
async function reading() {
    const { db, code, roundId, words, lock } = await writing();
    for (const id of PLAYERS) await lock(id);
    assert.equal((await stateOf(db, 'cleo', code, DAY)).status, 'guessing');
    return { db, code, roundId, words };
}

describe('what Gulliver answers', () => {
    it('is read from whatever shape he writes, and is nothing without a flag', () => {
        assert.deepEqual(readRuling('{"answers":false,"why":"It goes on about a dock."}'), { answers: false, why: 'It goes on about a dock.' });
        assert.deepEqual(readRuling('```json\n{"answers":true,"why":"It follows the map."}\n```'), { answers: true, why: 'It follows the map.' });
        assert.deepEqual(readRuling('{"ok":false}'), { answers: false, why: '' });
        assert.deepEqual(readRuling('Gulliver: {"fits": true, "reason": " The drawer opens on it. "}\nThanks'), { answers: true, why: 'The drawer opens on it.' });
        assert.equal(readRuling('{"why":"nothing"}'), null);
        assert.equal(readRuling('I cannot say.'), null);
        assert.equal(readRuling(''), null);
    });

    it('is one sentence, long enough to end where it ends, and cut at a word when it runs on', () => {
        const said = 'The piece describes a scene with no mention of a locket, a grandmother, or any related memory.';
        assert.equal(readRuling(JSON.stringify({ answers: false, why: said })).why, said);
        const long = readRuling(JSON.stringify({ answers: false, why: 'word '.repeat(60) })).why;
        assert.ok(long.length <= 161 && long.endsWith('…') && /^word( word)*…$/.test(long), long);
    });

    it('asks the quick model, in the language of the round, for one thing only: whether the piece answers the stimulus', async () => {
        for (const [locale, word, silence] of [
            ['en', 'stimulus', 'quality'],
            ['es', 'estímulo', 'calidad'],
            ['fr', 'stimulus', 'qualité']
        ]) {
            const ai = fakeAi([JSON.stringify({ answers: true, why: '…' })]);
            const ruling = await challengeVerdict(ai, locale, { stimulus: STIMULUS, piece: 'The drawer sticks, and the map inside names a street I know.' });
            assert.deepEqual(ruling, { answers: true, why: '…' });
            assert.equal(ai.calls.length, 1);
            const call = ai.calls[0];
            assert.equal(call.model, SAPPHO_MODEL);
            assert.equal(call.input.temperature, 0);
            const [system, user] = call.input.messages;
            assert.ok(system.content.includes(word), `${locale}: told what he rules on`);
            assert.ok(system.content.includes(silence), `${locale}: told what is not his to say`);
            assert.ok(user.content.includes(STIMULUS) && user.content.includes('The drawer sticks'), 'given the stimulus and the piece');
        }
    });

    it('is null when he cannot be read; a call that fails passes its failure on', async () => {
        const texts = { stimulus: STIMULUS, piece: 'A piece.' };
        assert.equal(await challengeVerdict(fakeAi(['I cannot say.']), 'en', texts), null);
        assert.equal(await challengeVerdict(fakeAi(['']), 'en', texts), null);
        await assert.rejects(challengeVerdict(fakeAi([new Error('the model is resting')]), 'en', texts), /resting/);
    });
});

describe('a piece brought to Gulliver', () => {
    const OUT = () => fakeAi([JSON.stringify({ answers: false, why: 'It goes on about a dock and never meets the map.' })]);
    const IN = () => fakeAi([JSON.stringify({ answers: true, why: 'The missing street is where the map is folded.' })]);
    /** @param {SqliteD1} db @param {ReturnType<typeof fakeAi>} ai @param {string} userId @param {string} code @param {string} target */
    const bring = (db, ai, userId, code, target) => challengeSneak(db, ai, { userId, code, day: DAY, target });

    it('is refused before the round is open for reading, and by a stranger', async () => {
        const { db, code, lock } = await writing();
        await lock('ana');
        await lock('bo');
        assert.equal((await stateOf(db, 'cleo', code, DAY)).status, 'writing', 'Cleo is still to lock');
        await refuses(bring(db, fakeAi(), 'ana', code, 'bo'), 409, 'not_yet');
        await refuses(bring(db, fakeAi(), 'cleo', code, 'bo'), 409, 'not_yet');
        await refuses(bring(db, fakeAi(), 'stranger', code, 'bo'), 403, 'not_a_member');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM sneak_challenges')[0].n, 0, 'nothing was kept of what was refused');
    });

    it('is refused on one’s own piece, and on what is not there to bring', async () => {
        const { db, code } = await reading();
        await refuses(bring(db, fakeAi(), 'ana', code, 'ana'), 400, 'own_piece');
        await refuses(bring(db, fakeAi(), 'ana', code, 'nobody'), 404, 'no_piece');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM sneak_challenges')[0].n, 0, 'nothing was kept of what was refused');
    });

    it('Gulliver takes from the round: it earns nobody anything, counts as read by everybody, and whoever brought it gains 2', async () => {
        const { db, code, roundId, words } = await reading();
        assert.equal((await stateOf(db, 'ana', code, DAY)).canChallenge, true);
        // Cleo has read Ana's piece; she lacks only Bo's, which is about to be taken from the round.
        await guessSneak(db, { userId: 'cleo', code, day: DAY, target: 'ana', words: [words.ana[0], ...BAIT, 'bench'] });
        let view = await bring(db, OUT(), 'ana', code, 'bo');
        assert.deepEqual(
            db.rows('SELECT verdict, why FROM sneak_challenges WHERE round_id = ?', roundId).map((row) => ({ ...row })),
            [{ verdict: 'out', why: 'It goes on about a dock and never meets the map.' }]
        );
        assert.equal(db.rows('SELECT bonus FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0].bonus, SNEAK.challengeWon);
        const piece = view.pieces.find((one) => one.userId === 'bo');
        assert.deepEqual([piece.voided, piece.challenge.verdict, piece.challenge.mine, piece.challenge.by], [true, 'out', true, 'ANA']);
        assert.equal(view.canChallenge, false, 'once each');
        assert.deepEqual(
            view.challenges.map((one) => [one.target, one.challenger, one.verdict, one.mine]),
            [['bo', 'ana', 'out', true]]
        );
        assert.ok(db.rows("SELECT guessed_at FROM sneak_entries WHERE round_id = ? AND user_id = 'cleo'", roundId)[0].guessed_at, 'Cleo, who lacked only the taken piece, is done reading');
        assert.equal(db.rows("SELECT guessed_at FROM sneak_entries WHERE round_id = ? AND user_id = 'bo'", roundId)[0].guessed_at, null, 'Bo, whose piece it was, still reads the others’');

        // Nobody reads what was taken, and it is not brought again.
        await refuses(guessSneak(db, { userId: 'ana', code, day: DAY, target: 'bo', words: [words.bo[0], ...BAIT, 'bench'] }), 409, 'piece_taken');
        await refuses(bring(db, fakeAi(), 'cleo', code, 'bo'), 409, 'piece_taken');
        // Ana and Bo each lack one piece to read; Bo's last read ends the round.
        await guessSneak(db, { userId: 'ana', code, day: DAY, target: 'cleo', words: [words.cleo[1], ...BAIT, 'bench'] });
        assert.ok(db.rows("SELECT guessed_at FROM sneak_entries WHERE round_id = ? AND user_id = 'ana'", roundId)[0].guessed_at, 'Ana is done reading');
        await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'cleo', words: [words.cleo[0], ...BAIT, 'bench'] });
        assert.equal(db.rows("SELECT guessed_at FROM sneak_entries WHERE round_id = ? AND user_id = 'bo'", roundId)[0].guessed_at, null, 'Bo still has Ana’s to read');
        view = await guessSneak(db, { userId: 'bo', code, day: DAY, target: 'ana', words: [words.ana[1], ...BAIT, 'bench'] });
        assert.equal(view.status, 'resolved');

        // The taken piece earned nobody anything; the 2 stands with what Ana's words earned, and is kept.
        assert.equal(view.result.mine.bonus, 0, 'Bo brought nothing');
        const taken = view.result.pieces.find((one) => one.userId === 'bo');
        assert.deepEqual([taken.voided, taken.smuggled, taken.reads.every((read) => read.points === 0)], [true, [], true]);
        assert.deepEqual([taken.challenge.by, taken.challenge.mine, taken.challenge.verdict], ['ANA', false, 'out'], 'Bo sees the ruling on his own piece, and who brought it');
        const row = view.result.table.find((one) => one.userId === 'ana');
        assert.equal(row.bonus, SNEAK.challengeWon);
        assert.equal(row.score, row.smuggled + row.caught + SNEAK.challengeWon);
        assert.equal(db.rows('SELECT score FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0].score, row.score, 'and so it is kept');
        // Ana sees her own ruling as hers; and nobody brings anything to a round that is over.
        const ana = await stateOf(db, 'ana', code, DAY);
        assert.deepEqual([ana.result.mine.bonus, ana.result.pieces.find((one) => one.userId === 'bo').challenge.mine, ana.canChallenge], [SNEAK.challengeWon, true, false]);
        await refuses(bring(db, fakeAi(), 'cleo', code, 'ana'), 409, 'already_resolved');
    });

    it('Gulliver lets it stand: it stays to be read, and whoever brought it loses 1', async () => {
        const { db, code, roundId, words } = await reading();
        let view = await bring(db, IN(), 'ana', code, 'bo');
        const piece = view.pieces.find((one) => one.userId === 'bo');
        assert.deepEqual([piece.voided, piece.challenge.verdict, piece.challenge.by, piece.guessed], [false, 'in', 'ANA', false]);
        assert.equal(view.canChallenge, false, 'once each');
        assert.equal(db.rows('SELECT bonus FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0].bonus, SNEAK.challengeLost);
        // Once each: Ana may not bring another; a piece is brought once, by whoever asks.
        await refuses(bring(db, fakeAi(), 'ana', code, 'cleo'), 409, 'already_challenged');
        await refuses(bring(db, fakeAi(), 'cleo', code, 'bo'), 409, 'already_ruled');
        assert.equal((await bring(db, IN(), 'bo', code, 'cleo')).challenges.length, 2, 'Bo may still bring Cleo’s');
        assert.equal(db.rows('SELECT bonus FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'bo')[0].bonus, SNEAK.challengeLost);

        // The round is read as any round is: three pieces each, for two of the three.
        const pick = (/** @type {string} */ id) => [words[id][0], ...BAIT, 'bench'];
        for (const [reader, targets] of [
            ['ana', ['bo', 'cleo']],
            ['bo', ['ana', 'cleo']],
            ['cleo', ['ana', 'bo']]
        ]) {
            for (const target of targets) view = await guessSneak(db, { userId: reader, code, day: DAY, target, words: pick(target) });
        }
        assert.equal(view.status, 'resolved');
        assert.equal(view.result.mine.bonus, 0, 'Cleo brought nothing');
        assert.equal(view.result.mine.score, view.result.mine.smuggled + view.result.mine.caught);
        for (const id of ['ana', 'bo']) {
            const row = view.result.table.find((one) => one.userId === id);
            assert.equal(row.bonus, SNEAK.challengeLost, `${id}: the 1 it cost stands with what the words earned`);
            assert.equal(db.rows('SELECT score FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, id)[0].score, row.score, 'and so it is kept');
        }
        // Cleo's view: both pieces that were brought are ruled on, and hers was not.
        assert.deepEqual(
            view.result.pieces.map((one) => one.challenge?.verdict ?? null),
            [null, 'in', 'in']
        );
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM sneak_challenges WHERE round_id = ?', roundId)[0].n, 2, 'both rulings are kept with the round');
    });

    it('costs nothing when Gulliver does not answer, and the reader may try again', async () => {
        const { db, code, roundId } = await reading();
        await refuses(bring(db, fakeAi([new Error('the model is resting')]), 'ana', code, 'bo'), 503, 'verdict_failed');
        await refuses(bring(db, fakeAi(['I cannot say.']), 'ana', code, 'bo'), 503, 'verdict_failed');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM sneak_challenges')[0].n, 0, 'nothing is kept of a call that came to nothing');
        assert.equal(db.rows('SELECT bonus FROM sneak_entries WHERE round_id = ? AND user_id = ?', roundId, 'ana')[0].bonus, 0);
        assert.equal((await bring(db, OUT(), 'ana', code, 'bo')).challenges.length, 1, 'and the next one is answered');
    });

    it('keeps the round open while Gulliver thinks, and lets it go when a call never came back', async () => {
        const { db, code, roundId, words } = await reading();
        // Ana's challenge is before Gulliver, its call still away.
        await db
            .prepare("INSERT INTO sneak_challenges (round_id, challenger, target, verdict, why, created_at) VALUES (?, 'ana', 'bo', 'pending', '', datetime('now'))")
            .bind(roundId)
            .run();
        const pick = (/** @type {string} */ id) => [words[id][0], ...BAIT, 'bench'];
        for (const [reader, targets] of [
            ['ana', ['bo', 'cleo']],
            ['bo', ['ana', 'cleo']],
            ['cleo', ['ana', 'bo']]
        ]) {
            for (const target of targets) await guessSneak(db, { userId: reader, code, day: DAY, target, words: pick(target) });
        }
        assert.equal((await stateOf(db, 'cleo', code, DAY)).status, 'guessing', 'everybody has read, and the round waits for the ruling');

        // The call never came back: a minute later it is forgotten, and the round ends.
        await db.prepare("UPDATE sneak_challenges SET created_at = datetime('now', '-61 seconds') WHERE round_id = ?").bind(roundId).run();
        const view = await stateOf(db, 'cleo', code, DAY);
        assert.equal(view.status, 'resolved');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM sneak_challenges')[0].n, 0, 'and nothing is kept of it');
        assert.deepEqual(view.challenges, []);
    });
});
