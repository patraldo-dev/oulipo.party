// Server flow tests: node --test tests/oulipo/
// The whole duel runs against in-memory SQLite and a scripted AI binding.
// Where the behaviour is meant to match, fr, en and es go through the same
// scenario (SCENES in ./helpers.js).
import test from 'node:test';
import assert from 'node:assert/strict';

import { analyze, countWords } from '../src/lib/oulipo/engine.js';
import { DUEL, SIDE_BET, contractName, contractPays, potFor, takesExchange, wagerScore } from '../src/lib/oulipo/duel-rules.js';
import {
    DuelError,
    duelDay,
    foldDay,
    getBoard,
    lockDuel,
    prepareDuel,
    readCurrentDuel,
    readDayDuel,
    readDraftById,
    readLatestLocked,
    readOpenRound,
    readPrompt,
    readRoundById,
    readStreak,
    readTally,
    rewriteDuel,
    roundView
} from '../src/lib/server/oulipo-duel.js';
import { runRewrite } from '../src/lib/server/oulipo-sappho.js';
import { SAPPHO_DUEL_PERSONAS, SAPPHO_MODEL, SAPPHO_PERSONAS, SAPPHO_REWRITE } from '../src/lib/server/sappho-persona.js';
import { getToday } from '../src/lib/server/day.js';
import { addPrompt, addUser, fakeAi, SCENES, SqliteD1 } from './helpers.js';
import { placeWager, readPurse } from '../src/lib/server/purse.js';

const DAY = '2026-11-23';
// Every prepare writes the round's own stimulus first, then its hidden
// piece: one scripted answer each. A stimulus is checked against the
// language it was asked in, so each language has its own fixture.
const PROMPTS = {
    en: 'Write about a door left open on the last night of winter, and what walks in.',
    es: 'Escribe sobre una puerta dejada abierta en la última noche de invierno, y lo que entra por ella.',
    fr: 'Écris sur une porte restée ouverte, la dernière nuit de l’hiver, et ce qui entre par elle.'
};
const PROMPT = PROMPTS.es;
const keysOf = (story, lang) => analyze(story, lang).types.map((type) => type.key);

async function setup(lang = 'es', scene = SCENES.es) {
    const db = new SqliteD1();
    await addUser(db, 'player');
    await addPrompt(db, DAY, lang, 'The prompt of the day');
    // Preparing the member's round writes its own stimulus in the round's
    // language, then its hidden piece: the scripted engine answers both.
    await prepareDuel(db, fakeAi([PROMPTS[lang], scene.draft]), 'player', lang, DAY);
    return db;
}

const lock = (db, overrides = {}) =>
    lockDuel(db, fakeAi(), {
        userId: 'player',
        locale: 'es',
        day: DAY,
        story: SCENES.es.story,
        ropes: keysOf(SCENES.es.story, 'es'),
        ...overrides
    });

async function rejectsCode(promise, status, code) {
    await assert.rejects(promise, (error) => {
        assert.ok(error instanceof DuelError, `expected DuelError, got ${error}`);
        assert.equal(error.status, status);
        assert.equal(error.code, code);
        return true;
    });
}

const wordsAt = (text, spans) => spans.map((span) => text.slice(span.start, span.end));

// ── The hidden draft ───────────────────────────────────────────────────

test('prepare makes a round with its own hidden piece, and reuses the one being written', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    const ai = fakeAi([PROMPTS.es, 'Her hidden piece, about rain.']);
    const first = await prepareDuel(db, ai, 'player', 'es', DAY);
    assert.equal(first.prompt.text, PROMPTS.es);
    assert.equal(typeof first.prompt.id, 'string');
    assert.equal(first.draftReady, true);
    assert.deepEqual(Object.keys(first).sort(), ['draftReady', 'duel', 'prompt', 'roundId']);
    assert.deepEqual(first.duel, { no: 1, mine: 0, his: 0, rounds: 0, decided: false, winner: null, exchanges: [] }, 'the day’s duel, unplayed');
    assert.ok(!JSON.stringify(first).includes('hidden piece'), 'the draft must not leak before locking');

    // Preparing again keeps the round already being written: no second piece.
    const second = await prepareDuel(db, fakeAi(), 'player', 'es', DAY);
    assert.equal(second.roundId, first.roundId);
    assert.equal(ai.calls.length, 3, 'the reused round writes nothing new: one to write, one to proofread');
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_drafts')[0].n, 1);
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'writing'`)[0].n, 1);

    // Another member's round is another hidden piece, against the same prompt.
    await addUser(db, 'other');
    await prepareDuel(db, fakeAi(['Escribe sobre la lluvia que llegó al fin, después de un largo verano seco.', 'Rain fell all night, and the morning road shone like a river.']), 'other', 'es', DAY);
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM daily_prompts')[0].n, 2, 'a stimulus per round');
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_drafts')[0].n, 2);
    const pieces = db.rows('SELECT content FROM oulipo_duel_drafts').map((row) => row.content);
    assert.notEqual(pieces[0], pieces[1], 'no two rounds share a hidden piece');
});

test('prepare has the day\'s prompt written first, then asks Sappho with her own voice', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    const ai = fakeAi([PROMPTS.fr, '  His piece for the prompt.  ']);
    await prepareDuel(db, ai, 'player', 'fr', DAY);
    assert.equal(ai.calls[0].model, '@cf/mistralai/mistral-small-3.1-24b-instruct', 'the prompt generator');
    assert.equal(ai.calls[1].model, '@cf/openai/gpt-oss-120b', 'then its proofreader');
    assert.equal(ai.calls[2].model, SAPPHO_MODEL);
    assert.equal(ai.calls[2].input.max_tokens, DUEL.maxDraftTokens);
    assert.equal(ai.calls[2].input.messages[0].content, SAPPHO_DUEL_PERSONAS.fr);
    assert.equal(ai.calls[2].input.messages[1].content, 'Prompt: ' + PROMPTS.fr + '\n\nWrite your response:');
    assert.equal(db.rows('SELECT content FROM oulipo_duel_drafts')[0].content, 'His piece for the prompt.', 'trimmed');
    const keptPrompt = db.rows('SELECT prompt_text FROM daily_prompts WHERE round_id IS NOT NULL')[0].prompt_text;
    assert.equal(keptPrompt, PROMPTS.fr);
});

test('three players arriving at once get one prompt and a piece each', async () => {
    const db = new SqliteD1();
    for (const who of ['ana', 'bo', 'cy']) await addUser(db, who);
    // Which request receives which answer depends on timing, so every answer
    // must be usable as either the prompt or a piece.
    const lines = ['one', 'two', 'three', 'four', 'five', 'six'].map(
        (n) => `Turn ${n}: a long enough answer for whatever is being asked.`
    );
    const ai = fakeAi(lines);
    const results = await Promise.all([
        prepareDuel(db, ai, 'ana', 'en', DAY),
        prepareDuel(db, ai, 'bo', 'en', DAY),
        prepareDuel(db, ai, 'cy', 'en', DAY)
    ]);
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM daily_prompts')[0].n, 3, 'a stimulus per round');
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_drafts')[0].n, 3, 'a piece per round');
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'writing'`)[0].n, 3);
    assert.ok(results.every((result) => result.draftReady));
    const kept = db.rows('SELECT prompt_text FROM daily_prompts')[0].prompt_text;
    // Each round carries its own stimulus now, and knows it.
    const prompts = results.map((result) => result.prompt.text);
    assert.ok(prompts.every((text) => text.length > 0), 'every round knows its stimulus');
    assert.equal(new Set(prompts).size, 3, 'no two rounds share a stimulus');
    // Three rounds, three distinct pieces of theirs.
    const rounds = db.rows('SELECT draft_id FROM oulipo_duel_rounds').map((row) => row.draft_id);
    assert.equal(new Set(rounds).size, 3, 'no round shares its piece');
});

test('prepare fails cleanly when Sappho cannot write', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    await rejectsCode(prepareDuel(db, fakeAi(['']), 'player', 'es', DAY), 503, 'prompt_failed');
    // The open round is retried: its stimulus is asked for again, and fails
    // the same way, until an attempt gets all the way to the piece.
    await rejectsCode(prepareDuel(db, fakeAi([new Error('gateway down')]), 'player', 'es', DAY), 503, 'prompt_failed');
    await rejectsCode(prepareDuel(db, fakeAi([PROMPT, '']), 'player', 'es', DAY), 503, 'draft_failed');
    // The open round keeps the stimulus it won; a later attempt needs only
    // the piece, and the round is the member's to come back to.
    const recovered = await prepareDuel(db, fakeAi([SCENES.es.draft]), 'player', 'es', DAY);
    assert.equal(recovered.draftReady, true);
    await rejectsCode(prepareDuel(db, null, 'player', 'es', DAY), 503, 'no_engine');
    await rejectsCode(prepareDuel(db, fakeAi(['x']), 'player', 'de', DAY), 400, 'bad_language');
    // The recovered round carries the piece it finally received.
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_drafts')[0].n, 1);
});

// ── Locking ────────────────────────────────────────────────────────────

test('lock and rewrite run the same way in fr, en and es', async () => {
    for (const [lang, scene] of Object.entries(SCENES)) {
        const db = new SqliteD1();
        await addUser(db, `player-${lang}`);
        await prepareDuel(db, fakeAi([PROMPTS[lang], scene.draft]), `player-${lang}`, lang, DAY);
        const view = await lockDuel(db, fakeAi(), {
            userId: `player-${lang}`,
            locale: lang,
            day: DAY,
            story: scene.story,
            ropes: scene.ropes
        });
        assert.equal(view.locale, lang);
        assert.equal(view.policy.verbs, 'strict', lang);
        // lighthouse / gulls / lamp / father and their equivalents: three are in the draft, the gulls are not.
        assert.deepEqual(
            view.ropes.map((rope) => rope.hit),
            [true, false, true, true],
            lang
        );
        assert.equal(view.hits, 3, lang);
        assert.equal(view.misses, 1, lang);
        // The points: the pot is the piece, a hit pays pot ÷ sent, and the
        // craft grade — able, since the engine answered dry — moves nothing.
        const pot = potFor(countWords(scene.story));
        assert.equal(view.pot, pot, lang);
        assert.equal(view.craft, 1, lang);
        assert.equal(view.score, Math.round((3 * pot) / 4), lang);
        assert.ok(Math.abs(view.pays - pot / 4) < 1e-12, lang);
        assert.equal(view.contractName, 0, lang);
        assert.equal(view.ropeCount, 4, lang);
        assert.equal(view.draft.text, scene.draft, lang);
        assert.ok(view.draft.spans.length >= 3 && view.draft.spans.length <= 6, `${lang}: ${view.draft.spans.length}`);
        assert.deepEqual(view.rewrite, { status: 'pending', attempts: 0, violations: [], text: '', spans: [] }, lang);
        assert.equal(view.tier, 0, lang);
        // Settled at the lock: three hits, under the five that take an exchange.
        assert.deepEqual(view.duel, {
            no: 1,
            mine: 0,
            his: 1,
            rounds: 1,
            decided: false,
            winner: null,
            exchanges: [{ outcome: 'him', marks: '🟢🔴🟢🟢' }]
        }, lang);

        const ai = fakeAi([scene.rewrite]);
        const after = await rewriteDuel(db, ai, { userId: `player-${lang}`, day: DAY });
        assert.equal(after.rewrite.status, 'clean', lang);
        assert.equal(after.rewrite.attempts, 1, lang);
        assert.equal(after.rewrite.text, scene.rewrite, lang);
        assert.deepEqual(after.rewrite.spans, [], lang);
        assert.equal(ai.calls.length, 1, lang);
        assert.equal(ai.calls[0].input.messages[0].content.startsWith(SAPPHO_DUEL_PERSONAS[lang]), true, lang);
        assert.ok(ai.calls[0].input.messages[1].content.includes(scene.draft), `${lang}: the piece travels with the request`);
        // His clean rewrite is the consequence shown; it takes nothing and
        // gives nothing back.
        assert.deepEqual(after.duel, view.duel, lang);
    }
});

test('lock reveals the draft with every sent word marked at its position', async () => {
    const db = await setup();
    const view = await lock(db, { ropes: ['guardiana', 'padre'] });
    assert.deepEqual(wordsAt(view.draft.text, view.draft.spans), ['guardiana', 'padre']);
    assert.deepEqual(
        view.ropes.map((rope) => ({ key: rope.key, forms: rope.forms, draftForms: rope.draftForms })),
        [
            { key: 'guardiana', forms: ['guardiana'], draftForms: ['guardiana'] },
            { key: 'padre', forms: ['padre'], draftForms: ['padre'] }
        ]
    );
    const stored = await readLatestLocked(db, 'player', DAY);
    assert.equal(stored.story, SCENES.es.story);
    assert.equal(stored.policy, '{"verbs":"strict"}');
    assert.equal(stored.rewrite_status, 'pending');
    assert.deepEqual(JSON.parse(stored.ropes).map((rope) => rope.key), ['guardiana', 'padre']);
    const seen = await roundView(db, stored, await readDraftById(db, String(stored.draft_id)));
    assert.equal(seen.id, view.id);
});

test('lock refuses stories outside the limits', async () => {
    const db = await setup();
    const words = (n) => Array.from({ length: n }, (_, i) => `palabra${i}`).join(' ');
    await rejectsCode(lock(db, { story: '' }), 400, 'story_missing');
    await rejectsCode(lock(db, { story: '   ' }), 400, 'story_missing');
    await rejectsCode(lock(db, { story: null }), 400, 'story_missing');
    await rejectsCode(lock(db, { story: words(DUEL.minStoryWords - 1) }), 400, 'story_too_short');
    await rejectsCode(lock(db, { story: words(DUEL.maxStoryWords + 1) }), 400, 'story_too_long');
    await rejectsCode(lock(db, { story: 'a'.repeat(DUEL.maxStoryChars + 1) }), 400, 'story_too_long');
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 0);
});

test('lock accepts a story exactly at the limits', async () => {
    const db = await setup();
    await addUser(db, 'other');
    const filler = (n) => Array.from({ length: n }, () => 'palabra').join(' ');
    const shortest = await lock(db, { story: `guardiana padre ${filler(DUEL.minStoryWords - 2)}`, ropes: ['padre'] });
    assert.equal(shortest.story.split(' ').length, DUEL.minStoryWords);
    const longest = await lockDuel(db, fakeAi([PROMPT, SCENES.es.draft]), {
        userId: 'other',
        locale: 'es',
        day: DAY,
        story: `padre ${filler(DUEL.maxStoryWords - 1)}`,
        ropes: ['padre']
    });
    assert.equal(longest.story.split(' ').length, DUEL.maxStoryWords);
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 2);
});

test('lock re-checks every rope against the story on the server', async () => {
    const db = await setup();
    await rejectsCode(lock(db, { ropes: [] }), 400, 'ropes_missing');
    await rejectsCode(lock(db, { ropes: 'padre' }), 400, 'ropes_missing');
    await rejectsCode(lock(db, { ropes: ['the'] }), 400, 'rope_not_in_story'); // a function word
    await rejectsCode(lock(db, { ropes: ['mar'] }), 400, 'rope_not_in_story'); // under four letters
    await rejectsCode(lock(db, { ropes: ['gaviotas'] }), 400, 'rope_not_in_story'); // a surface form, not its key
    await rejectsCode(lock(db, { ropes: ['miraba'] }), 400, 'rope_not_in_story'); // only in the draft
    await rejectsCode(lock(db, { ropes: ['GUARDIANA'] }), 400, 'rope_not_in_story'); // never folded by the client
    await rejectsCode(lock(db, { ropes: ['padre', 7, null, ''] }), 400, 'rope_not_in_story');
    await rejectsCode(lock(db, { ropes: ["padre' OR 1=1 --"] }), 400, 'rope_not_in_story');
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 0);
});

test('the pot is the piece, and the pay falls in inverse proportion', () => {
    // One point of pot per fifteen words written, never below two.
    assert.deepEqual([29, 30, 45, 75, 150, 300].map((n) => potFor(n)), [2, 2, 3, 5, 10, 20]);
    // A hit pays the pot divided by the words sent.
    assert.equal(contractPays(1, 20), 20);
    assert.equal(contractPays(4, 20), 5);
    assert.ok(Math.abs(contractPays(9, 20) - 20 / 9) < 1e-12);
    assert.equal(contractPays(20, 20), 1);
    assert.ok(Math.abs(contractPays(95, 20) - 20 / 95) < 1e-12, 'the whole piece can go, a word at a time worth almost nothing');
    // The names label the dial's regions: 0 moon shot, 1 bold wager,
    // 2 steady hand, 3 full cord, 4 wide net, 5 the whole rigging.
    assert.deepEqual(
        [1, 4, 5, 8, 9, 14, 15, 20, 21, 40, 41, 150].map((n) => contractName(n)),
        [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]
    );
});

test('a perfect round scores the pot, whatever the craft grade', () => {
    // 4 hits at ×5 and 95 hits at 20/95 land on the same 20. The grade is his
    // read of the piece and nothing else: no writer is priced by a machine.
    assert.equal(wagerScore(4, 4, 20), 20);
    assert.equal(wagerScore(95, 95, 20), 20);
    assert.equal(wagerScore(3, 4, 2), 2, 'a thin piece plays for a thin pot');
    assert.equal(wagerScore(0, 30, 10), 0, 'a miss costs nothing but its slot');
});

test('a word of the stimulus is his already: it cannot be sent', async () => {
    const db = await setup();
    // The round's stimulus is the Spanish fixture; a piece that uses one of
    // its words cannot send it, however it was picked.
    const story = `Cada invierno la puerta del jardín se atasca, y me apoyo en ella con toda la cadera hasta que cede. ` +
        `Más allá espera el frío, paciente como un acreedor, y aun así cruzo. ` +
        `Quedarse pesa más que la escarcha, y la mañana me pide moverme antes de que la luz decida nada.`;
    assert.equal(keysOf(story, 'es').includes('puerta'), true, 'the fixture story must contain a stimulus word for this test to mean anything');
    await rejectsCode(lock(db, { story, ropes: ['puerta'] }), 400, 'prompt_word');
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 0);
});

test('the whole piece can be sent: no cap, and the pay shrinks in proportion', async () => {
    const db = await setup();
    const keys = keysOf(SCENES.es.story, 'es');
    assert.ok(keys.length > 20, 'the fixture has more keys than the old cap, for this test to mean anything');
    const view = await lock(db, { ropes: keys });
    assert.equal(view.ropeCount, keys.length);
    assert.equal(view.contractName, 4, 'a send of thirty is the wide net');
    const pot = potFor(countWords(SCENES.es.story));
    assert.ok(Math.abs(view.pays - pot / keys.length) < 1e-12);
    assert.equal(view.score, Math.round(view.hits * (pot / keys.length)));
    const stored = await readLatestLocked(db, 'player', DAY);
    assert.equal(stored.score, view.score);
});

test('misses cost nothing but their slot, and the ledger remembers every word', async () => {
    const db = await setup();
    // 'gaviota' is not in her draft: one miss, sent alone, scores zero — the
    // old scoring would have charged −1. Three words is the moon shot.
    const view = await lock(db, { ropes: ['guardiana', 'gaviota', 'padre'] });
    assert.equal(view.hits, 2);
    assert.equal(view.misses, 1);
    const pot = potFor(countWords(SCENES.es.story));
    const pays = contractPays(3, pot);
    assert.equal(view.score, Math.round((2 * pot) / 3), 'two hits at the moon shot’s share of the pot');
    assert.equal(view.contractName, 0);
    const ledger = db
        .rows('SELECT word_key, band, hit, contract, pays FROM duel_ledger ORDER BY word_key')
        .map((row) => ({ word_key: row.word_key, band: row.band, hit: row.hit, contract: row.contract, pays: Number(row.pays) }));
    assert.deepEqual(ledger, [
        { word_key: 'gaviota', band: 'other', hit: 0, contract: 3, pays },
        { word_key: 'guardiana', band: 'other', hit: 1, contract: 3, pays },
        { word_key: 'padre', band: 'other', hit: 1, contract: 3, pays }
    ]);
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM duel_ledger')[0].n, 3);
});

// ── The day's duel, and duels played again ─────────────────────────────

/** Settle the latest locked exchange with four passes that all keep a word of his choosing. */
const pin = (db, lines) => rewriteUntilSettled(db, fakeAi(lines));

test('five of his words take an exchange; fewer leave it his', async () => {
    assert.equal(DUEL.pinHits, 5);
    assert.deepEqual([4, 5, 9].map((hits) => takesExchange(hits)), [false, true, true]);
    const db = await setup();
    // The fixture piece shares seven content words with the fixture story:
    // guardiana, faro, llegó, niebla, lámpara, agua, padre (mar is too short
    // to count).
    const full = await lock(db);
    assert.equal(full.hits, 7, 'the whole story sent lands every shared word');
    assert.equal(full.duel.exchanges[0].outcome, 'you');
    // Four of them, hit: one short.
    const thin = new SqliteD1();
    await addUser(thin, 'player');
    await prepareDuel(thin, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    const view = await lockDuel(thin, fakeAi(), { userId: 'player', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre', 'faro', 'niebla', 'agua'] });
    assert.equal(view.hits, 4);
    assert.equal(view.duel.exchanges[0].outcome, 'him', 'four hits: his');
});

test('a day folds by the rules and stops at two: a round found beyond that is not counted', () => {
    const day = (hits) => foldDay(hits.map((n) => ({ hits: n, marks: '' })));
    const shape = ({ mine, his, rounds, decided, winner }) => ({ mine, his, rounds, decided, winner });
    assert.deepEqual(shape(day([])), { mine: 0, his: 0, rounds: 0, decided: false, winner: null });
    assert.deepEqual(shape(day([7, 1])), { mine: 1, his: 1, rounds: 2, decided: false, winner: null }, 'split, open');
    assert.deepEqual(shape(day([1, 7, 1])), { mine: 1, his: 2, rounds: 3, decided: true, winner: 'him' }, 'the third decides it');
    // Won at two: a third round beside it — only an older day's rules leave
    // one — is no exchange of this day.
    const won = day([7, 7, 7, 1]);
    assert.deepEqual(shape(won), { mine: 2, his: 0, rounds: 2, decided: true, winner: 'you' });
    assert.deepEqual(
        won.exchanges.map((exchange) => exchange.outcome),
        ['you', 'you']
    );
    assert.deepEqual(shape(day([1, 1])), { mine: 0, his: 2, rounds: 2, decided: true, winner: 'him' });
});

test('a day is first to two: two exchanges under five hits and the day is his', async () => {
    const db = await setup();
    const first = await lock(db, { ropes: ['padre'] });
    assert.deepEqual([first.duel.his, first.duel.decided], [1, false], 'one his, the day open');
    // The next exchange opens at once: nothing waits for his rewrite.
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    const second = await lock(db, { ropes: ['padre'] });
    assert.deepEqual([second.duel.his, second.duel.decided, second.duel.winner], [2, true, 'him'], 'two his: the day is his');
    assert.deepEqual(await readDayDuel(db, 'player', DAY), {
        mine: 0,
        his: 2,
        rounds: 2,
        decided: true,
        winner: 'him',
        exchanges: [
            { outcome: 'him', marks: '🟢' },
            { outcome: 'him', marks: '🟢' }
        ]
    });
    // The day's duel stays as it is, and a lock never opens another one.
    await rejectsCode(lock(db, { ropes: ['padre'] }), 409, 'duel_decided');
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_rounds')[0].n, 2, 'a third exchange is never even prepared');
    // Asked for, another duel opens: saved, and not the day's.
    const again = await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    assert.equal(db.rows(`SELECT duel_no FROM oulipo_duel_rounds WHERE id = '${again.roundId}'`)[0].duel_no, 2);
    assert.equal((await readDayDuel(db, 'player', DAY)).his, 2, 'the day is still the first duel');
    // Tomorrow is another duel.
    await prepareDuel(
        db,
        fakeAi(['Escribe sobre una promesa hecha de noche, y lo que quedó de ella al alba.', SCENES.es.draft]),
        'player',
        'es',
        '2026-11-24'
    );
    assert.deepEqual(await readDayDuel(db, 'player', '2026-11-24'), {
        mine: 0,
        his: 0,
        rounds: 0,
        decided: false,
        winner: null,
        exchanges: []
    });
});

test('two exchanges of five or more take the day before a third is played', async () => {
    const db = await setup();
    const first = await lock(db);
    const marks = first.ropes.map((rope) => (rope.hit ? '🟢' : '🔴')).join('');
    assert.deepEqual(first.duel.exchanges, [{ outcome: 'you', marks }], 'the marks follow the words, hits green');
    // His rewrite cannot take the exchange back, whichever way it goes.
    const views = await pin(db, ['La guardiana miraba el mar.', 'La guardiana esperó.', 'La guardiana volvió.', 'La guardiana estaba.']);
    assert.equal(views.at(-1).rewrite.status, 'escaped');
    assert.deepEqual(views.at(-1).duel, first.duel, 'the day stands as it stood at the lock');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    const second = await lock(db);
    assert.deepEqual([second.duel.mine, second.duel.his, second.duel.rounds], [2, 0, 2]);
    const duel = await readDayDuel(db, 'player', DAY);
    assert.deepEqual(
        { mine: duel.mine, his: duel.his, rounds: duel.rounds, decided: duel.decided, winner: duel.winner },
        { mine: 2, his: 0, rounds: 2, decided: true, winner: 'you' }
    );
    assert.deepEqual(
        duel.exchanges.map((exchange) => exchange.outcome),
        ['you', 'you']
    );
    assert.equal((await readCurrentDuel(db, 'player', DAY)).no, 1, 'until another is asked for, the day’s duel is the one under way');
});

test('one apiece, and the third exchange decides it', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    await lock(db);
    let duel = await readDayDuel(db, 'player', DAY);
    assert.deepEqual([duel.mine, duel.his, duel.rounds, duel.decided], [1, 1, 2, false], 'split, and still open');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    const third = await lock(db, { ropes: ['padre', 'faro', 'niebla', 'agua'] });
    assert.equal(third.hits, 4, 'four: one short');
    duel = await readDayDuel(db, 'player', DAY);
    assert.deepEqual([duel.mine, duel.his, duel.rounds, duel.decided, duel.winner], [1, 2, 3, true, 'him']);
    assert.deepEqual(
        duel.exchanges.map((exchange) => exchange.outcome),
        ['him', 'you', 'him']
    );
    // Three exchanges are the most a duel holds; asked for, another opens.
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 3);
    const again = await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    assert.notEqual(again.roundId, third.id);
    assert.equal((await readCurrentDuel(db, 'player', DAY)).no, 2, 'the third exchange decided the day’s duel: this one is another');
});

test('a duel played again the same day is saved and does not score: the first stays the day’s', async () => {
    const db = await setup();
    // The day's duel, taken two exchanges to none.
    await lock(db);
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    await lock(db);
    const day = await readDayDuel(db, 'player', DAY);
    assert.deepEqual([day.mine, day.his, day.decided], [2, 0, true]);
    const purse = await readPurse(db, 'player');
    const tally = await readTally(db, 'player');

    // Asked for: another duel, with a stimulus and a hidden piece of its own.
    const again = await prepareDuel(db, fakeAi([PROMPTS.es, SCENES.es.draft]), 'player', 'es', DAY);
    assert.deepEqual(again.duel, { no: 2, mine: 0, his: 0, rounds: 0, decided: false, winner: null, exchanges: [] }, 'the answer says another duel is under way, from naught');
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_drafts')[0].n, 3, 'a third hidden piece, written for the third exchange');
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM daily_prompts WHERE round_id IS NOT NULL')[0].n, 3, 'and a third stimulus');
    assert.deepEqual(await readCurrentDuel(db, 'player', DAY), { no: 2, mine: 0, his: 0, rounds: 0, decided: false, winner: null, exchanges: [] });

    // Every word sent, so that a word of this round's can pin him below.
    const third = await lock(db);
    assert.deepEqual([third.duel.no, third.duel.mine, third.duel.his, third.duel.rounds], [2, 1, 0, 1], 'the exchange belongs to the second duel');
    assert.deepEqual(await readDayDuel(db, 'player', DAY), day, 'the day is still the first duel, as it stood');
    assert.equal(third.purse, null, 'nothing banks, so no balance is carried back');
    assert.equal(await readPurse(db, 'player'), purse);
    assert.deepEqual(await readTally(db, 'player'), tally, 'and the tally does not move');

    // His rewrite may be pinned all the same: the dividend is measured, and never paid.
    const views = await pin(db, ['La guardiana miraba el mar.', 'La guardiana esperó.', 'La guardiana volvió.', 'La guardiana estaba.']);
    assert.equal(views.at(-1).rewrite.status, 'escaped');
    assert.ok(Number(db.rows(`SELECT hostage_bonus FROM oulipo_duel_rounds WHERE id = '${third.id}'`)[0].hostage_bonus) > 0, 'measured');
    assert.equal(await readPurse(db, 'player'), purse, 'not paid');
    assert.equal(views.at(-1).duel.no, 2);

    // The ledger keeps every sent word, the replay's among them.
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM duel_ledger')[0].n, db.rows('SELECT SUM(rope_count) AS n FROM oulipo_duel_rounds')[0].n);
    // The board counts the first duel alone.
    assert.deepEqual(
        (await getBoard(db, 'es', DAY, { userId: 'player' })).map((row) => [row.taken, row.lost, row.rounds]),
        [[2, 0, 2]]
    );
});

test('the day’s longest day: no exchange opens past thirty, and tomorrow is another day', async () => {
    assert.equal(DUEL.roundsPerDay, 30);
    const db = await setup();
    // Every exchange lost by one word: each duel lasts two.
    for (let exchange = 0; exchange < DUEL.roundsPerDay; exchange++) {
        await prepareDuel(db, fakeAi([PROMPTS.es, SCENES.es.draft]), 'player', 'es', DAY);
        await lock(db, { ropes: ['padre'] });
    }
    assert.deepEqual(
        [db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, (await readCurrentDuel(db, 'player', DAY)).no],
        [30, 15],
        'fifteen duels of two exchanges'
    );
    await rejectsCode(prepareDuel(db, fakeAi([PROMPTS.es, SCENES.es.draft]), 'player', 'es', DAY), 429, 'round_limit');
    assert.equal((await readDayDuel(db, 'player', DAY)).his, 2, 'the day is still the first duel');
    assert.equal((await prepareDuel(db, fakeAi([PROMPTS.es, SCENES.es.draft]), 'player', 'es', '2026-11-24')).draftReady, true, 'tomorrow opens');
});

test('the next exchange opens at once after a lock', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    // His rewrite has not been asked for; the next exchange opens all the same.
    assert.equal((await readLatestLocked(db, 'player', DAY)).rewrite_status, 'pending');
    const next = await prepareDuel(db, fakeAi([PROMPT, 'Otra pieza del faro, otra vez.']), 'player', 'es', DAY);
    assert.equal(next.draftReady, true);
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_drafts')[0].n, 2);
});

test('the wall: every word locked today is forbidden in every later rewrite', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    await lock(db, { ropes: ['guardiana', 'gaviota'] });
    // Round two sent 'guardiana' and 'gaviota'; round one's 'padre' stands on
    // the wall with them, and he is told so in every pass.
    const ai = fakeAi(['El padre miraba el mar.', 'El padre esperó.', 'El padre volvió.', 'El padre estaba.']);
    const views = await rewriteUntilSettled(db, ai);
    assert.equal(ai.calls.length, DUEL.rewriteAttempts);
    for (const call of ai.calls) {
        const texts = call.input.messages.map((message) => message.content);
        for (const text of texts) assert.ok(text.includes('guardiana, gaviotas, padre'), text.slice(0, 160));
    }
    assert.deepEqual(views.at(-1).rewrite.violations, ['padre'], 'a word of the first exchange still holds him');
    assert.equal(views.at(-1).rewrite.status, 'escaped');
    // The exchange was settled at the lock: one hit, his, and his failed
    // rewrite takes nothing back.
    assert.deepEqual(
        views.at(-1).duel.exchanges.map((exchange) => exchange.outcome),
        ['him', 'him']
    );
    assert.equal((await readLatestLocked(db, 'player', DAY)).hostage_bonus, 0, 'a word of the first exchange pays this round no dividend');

    // A word of this round, still in his rewrite when he cannot get free, pays it.
    const again = await setup();
    await lock(again, { ropes: ['padre'] });
    await rewriteDuel(again, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    await prepareDuel(again, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    const before = await readPurse(again, 'player');
    await lock(again, { ropes: ['guardiana'] });
    await pin(again, ['La guardiana y su padre.', 'Su padre y la guardiana.', 'La guardiana, el padre.', 'El padre, la guardiana.']);
    const row = await readLatestLocked(again, 'player', DAY);
    assert.deepEqual(JSON.parse(row.rewrite_violations), ['guardiana', 'padre']);
    assert.equal(row.hostage_bonus, SIDE_BET.jailbreakPays, 'one word of this round holds him: one dividend');
    assert.equal(await readPurse(again, 'player'), before + row.score + SIDE_BET.jailbreakPays);
});

test('the tally counts every round and every point, over every day', async () => {
    const db = await setup();
    assert.deepEqual(await readTally(db, 'player'), { rounds: 0, points: 0 });
    const one = await lock(db, { ropes: ['padre'] });
    await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    await prepareDuel(
        db,
        fakeAi(['Escribe sobre una promesa hecha de noche, y lo que quedó de ella al alba.', SCENES.es.draft]),
        'player',
        'es',
        '2026-11-24'
    );
    const two = await lockDuel(db, fakeAi(), { userId: 'player', locale: 'es', day: '2026-11-24', story: SCENES.es.story, ropes: ['guardiana', 'gaviota'] });
    assert.deepEqual(await readTally(db, 'player'), { rounds: 2, points: one.score + two.score });
});

test('the craft grade reads one digit, and falls back to able on nonsense', async () => {
    const db = await setup();
    const vivid = await lockDuel(db, fakeAi(['2']), {
        userId: 'player', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre']
    });
    assert.equal(vivid.craft, 2);
    const pot = potFor(countWords(SCENES.es.story));
    assert.equal(vivid.score, pot, 'one hit, the whole pot: vivid is his read, and moves nothing');

    const db2 = new SqliteD1();
    await addUser(db2, 'player');
    await prepareDuel(db2, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    const plain = await lockDuel(db2, fakeAi(['the model wrote a paragraph instead']), {
        userId: 'player', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre']
    });
    assert.equal(plain.craft, 1, 'no digit in the answer grades as able');
    const db3 = new SqliteD1();
    await addUser(db3, 'player');
    await prepareDuel(db3, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    const failed = await lockDuel(db3, fakeAi([new Error('gateway down')]), {
        userId: 'player', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre']
    });
    assert.equal(failed.craft, 1, 'a model that throws never punishes the writer');
});

test('a side bet wins or loses by the hidden piece, and the purse carries it', async () => {
    const db = await setup();
    // 'guardiana' is in her piece. Two stakes on the same word, opposite
    // sides: exactly one of them can win, and the piece decides which.
    assert.equal(await readPurse(db, 'player'), SIDE_BET.startPurse, 'a new purse is seeded');
    await placeWager(db, {
        roundId: String((await readOpenRound(db, 'player', DAY)).id), userId: 'player', locale: 'es', day: DAY,
        wordKey: 'guardiana', wordForm: 'guardiana', side: 'uses', stake: 2, odds: SIDE_BET.usesPays
    });
    await placeWager(db, {
        roundId: String((await readOpenRound(db, 'player', DAY)).id), userId: 'player', locale: 'es', day: DAY,
        wordKey: 'guardiana', wordForm: 'guardiana', side: 'absent', stake: 4, odds: SIDE_BET.absentPays
    });
    assert.equal(await readPurse(db, 'player'), SIDE_BET.startPurse - 6, 'stakes are charged as they are placed');

    const view = await lock(db, { ropes: ['padre'] });
    const wagered = view.wagers;
    assert.equal(wagered.length, 2);
    const won = wagered.find((wager) => wager.side === 'uses');
    const lost = wagered.find((wager) => wager.side === 'absent');
    assert.equal(won.status, 'won', 'she used it: the uses side collects');
    assert.equal(won.payout, 2 * SIDE_BET.usesPays);
    assert.equal(lost.status, 'lost', 'she used it: the absent side loses its stake');
    assert.equal(lost.payout, 0);
    const pot = potFor(countWords(SCENES.es.story));
    const expected = SIDE_BET.startPurse - 6 + pot + 2 * SIDE_BET.usesPays;
    assert.equal(view.purse, expected, 'the round banks its score and the wager pays out');
    assert.equal(await readPurse(db, 'player'), expected);
});

test('a round walked away from refunds its stakes', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    await placeWager(db, {
        roundId: String((await readOpenRound(db, 'player', DAY)).id), userId: 'player', locale: 'es', day: DAY,
        wordKey: 'guardiana', wordForm: 'guardiana', side: 'uses', stake: 3, odds: SIDE_BET.usesPays
    });
    assert.equal(await readPurse(db, 'player'), SIDE_BET.startPurse - 3);
    // A new day: the abandoned round is voided, the stake comes home.
    await prepareDuel(db, fakeAi(['Escribe sobre una promesa hecha de noche, y lo que quedó de ella al alba.', SCENES.es.draft]), 'player', 'es', '2026-11-24');
    assert.equal(await readPurse(db, 'player'), SIDE_BET.startPurse, 'the stake was refunded');
    const old = db.rows(`SELECT status FROM duel_wagers`)[0].status;
    assert.equal(old, 'void');
});

test('words still holding him when he is pinned pay the dividend', async () => {
    const db = await setup();
    const before = await readPurse(db, 'player');
    await lock(db, { ropes: ['guardiana', 'gaviota', 'padre'] });
    const views = await rewriteUntilSettled(db, fakeAi([
        'La guardiana llamó a su padre.',
        'La guardiana esperó.',
        'La guardiana volvió.',
        'La guardiana estaba.'
    ]));
    const last = views.at(-1).rewrite;
    assert.equal(last.status, 'escaped');
    assert.deepEqual(last.violations, ['guardiana'], 'the best pass kept one of the words sent — a hit, so it pays');
    const stored = await readLatestLocked(db, 'player', DAY);
    assert.equal(stored.hostage_bonus, SIDE_BET.jailbreakPays);
    assert.equal(await readPurse(db, 'player'), before + stored.score + SIDE_BET.jailbreakPays);
});

test('the streak counts consecutive days, ending today or yesterday', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    assert.equal(await readStreak(db, 'player', DAY), 0);
    // Two days back to back, none today: the streak holds.
    await addPrompt(db, '2026-11-22', 'es', 'P1.');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', '2026-11-22');
    await lockDuel(db, fakeAi(), { userId: 'player', locale: 'es', day: '2026-11-22', story: SCENES.es.story, ropes: ['padre'] });
    await addPrompt(db, '2026-11-23', 'es', 'P2.');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', DAY);
    await lockDuel(db, fakeAi(), { userId: 'player', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre'] });
    assert.equal(await readStreak(db, 'player', DAY), 2);
    // A gap breaks it.
    await addPrompt(db, '2026-11-20', 'es', 'P0.');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'player', 'es', '2026-11-20');
    await lockDuel(db, fakeAi(), { userId: 'player', locale: 'es', day: '2026-11-20', story: SCENES.es.story, ropes: ['padre'] });
    assert.equal(await readStreak(db, 'player', DAY), 2, 'the older day is beyond the gap');
});

test('one exchange ends, another begins: every round its own piece', async () => {
    const db = await setup('es');
    const first = await lock(db, { ropes: ['padre'] });
    await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    const second = await lockDuel(db, fakeAi([PROMPT, SCENES.es.draft]), {
        userId: 'player',
        locale: 'es',
        day: DAY,
        story: SCENES.es.story,
        ropes: ['padre']
    });
    assert.notEqual(second.id, first.id, 'a second lock is a second round, not a refusal');
    const drafts = db
        .rows('SELECT d.id FROM oulipo_duel_drafts d JOIN oulipo_duel_rounds r ON r.draft_id = d.id ORDER BY d.id')
        .map((row) => row.id);
    assert.equal(drafts.length, 2);
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 2);
    // Each round keeps the piece it was judged against.
    const one = await readRoundById(db, String(first.id));
    const two = await readRoundById(db, String(second.id));
    assert.notEqual(one.draft_id, two.draft_id);
    // Another player locks the same day; another day, the same player.
    await addUser(db, 'other');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'other', 'es', DAY);
    await lockDuel(db, fakeAi(), { userId: 'other', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre'] });
    await prepareDuel(db, fakeAi(['Escribe sobre una promesa hecha de noche, y lo que quedó de ella al alba.', SCENES.es.draft]), 'player', 'es', '2026-11-24');
    await lockDuel(db, fakeAi(), { userId: 'player', locale: 'es', day: '2026-11-24', story: SCENES.es.story, ropes: ['padre'] });
    assert.equal(db.rows('SELECT COUNT(*) AS n FROM oulipo_duel_rounds')[0].n, 4);
    assert.equal((await readLatestLocked(db, 'player', DAY)).id, second.id);
});

test('a word he wrote in round one echoes into round two and pays again', async () => {
    const db = await setup('es');
    // Round one: his piece is 'La guardiana del faro miraba el mar…' —
    // 'guardiana' is in it, and the lock reveals the piece.
    const first = await lock(db, { ropes: ['padre'] });
    await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    // Round two: a fresh piece, which still carries 'guardiana' — he repeats
    // himself — and the writer weaves the revealed word back in.
    await prepareDuel(db, fakeAi([PROMPT, 'La guardiana volvió al mar con la niebla.']), 'player', 'es', DAY);
    const second = await lockDuel(db, fakeAi(), {
        userId: 'player', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['guardiana', 'faro']
    });
    assert.equal(second.echoHits, 1, 'guardiana hit, and he had written it before');
    assert.equal(second.echoBonus, SIDE_BET.echoPays);
    const pot = potFor(countWords(SCENES.es.story));
    // Two words sent share the pot; the echoing hit adds its bonus on top.
    assert.equal(second.score, Math.round(pot / 2) + SIDE_BET.echoPays);
    // The ledger names every word he had written before as an echo candidate —
    // faro was in round one's piece too, though it missed this time.
    const bands = db
        .rows(`SELECT word_key, band FROM duel_ledger WHERE round_id = ? ORDER BY word_key`, second.id)
        .map((row) => [row.word_key, row.band]);
    assert.deepEqual(bands, [['faro', 'echo'], ['guardiana', 'echo']]);
    // The first round's round had no earlier piece to echo from.
    assert.equal(first.echoHits, 0);
    assert.equal(first.echoBonus, 0);
});

test('the same round cannot be locked twice, even asked at once', async () => {
    const db = await setup('es');
    const ask = () =>
        lockDuel(db, fakeAi(), {
            userId: 'player',
            locale: 'es',
            day: DAY,
            story: SCENES.es.story,
            ropes: ['padre']
        });
    const [winner, loser] = await Promise.allSettled([ask(), ask()]);
    const won = [winner, loser].filter((r) => r.status === 'fulfilled');
    const lost = [winner, loser].filter((r) => r.status === 'rejected');
    assert.equal(won.length, 1, 'exactly one of two racing locks scores');
    assert.equal(lost.length, 1);
    assert.equal(lost[0].reason.code, 'already_locked');
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 1);
});

test('lock does not score when the draft cannot be written', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    await addPrompt(db, DAY, 'es', 'Prompt.');
    // Without a scripted engine, the stimulus itself cannot be written.
    await rejectsCode(lock(db), 503, 'prompt_failed');
    assert.equal(db.rows(`SELECT COUNT(*) AS n FROM oulipo_duel_rounds WHERE status = 'locked'`)[0].n, 0);
});

test("the duel keeps the site's day: the date in Mexico City", () => {
    assert.equal(duelDay(), getToday());
    assert.match(duelDay(), /^\d{4}-\d{2}-\d{2}$/);
});

// ── The rewrite ────────────────────────────────────────────────────────

const settled = (view) => view.rewrite.status === 'clean' || view.rewrite.status === 'escaped';

/** Ask for the rewrite until it settles. Returns every answer, in order. */
async function rewriteUntilSettled(db, ai) {
    const views = [];
    for (let request = 0; request < 12; request++) {
        const view = await rewriteDuel(db, ai, { userId: 'player', day: DAY });
        views.push(view);
        if (settled(view)) return views;
    }
    throw new Error('the rewrite never settled');
}

test('the rewrite forbids every sent word, hits and misses alike', async () => {
    const db = await setup();
    await lock(db, { ropes: ['guardiana', 'gaviota', 'padre'] });
    const ai = fakeAi(['Miraba el faro desde la torre.']);
    const view = await rewriteDuel(db, ai, { userId: 'player', day: DAY });
    assert.equal(ai.calls.length, 1);
    assert.equal(ai.calls[0].model, SAPPHO_MODEL);
    assert.equal(ai.calls[0].input.max_tokens, DUEL.maxRewriteTokens);
    const [system, task] = ai.calls[0].input.messages.map((message) => message.content);
    assert.ok(system.startsWith(SAPPHO_DUEL_PERSONAS.es), 'her own voice carries the rule');
    assert.ok(system.includes('guardiana, gaviotas, padre'));
    assert.ok(task.includes(SCENES.es.draft), 'she rewrites her own piece');
    assert.ok(task.includes('guardiana, gaviotas, padre'), 'misses are forbidden too');
    assert.deepEqual(view.rewrite, {
        status: 'clean',
        attempts: 1,
        violations: [],
        text: 'Miraba el faro desde la torre.',
        spans: []
    });
    const stored = await readLatestLocked(db, 'player', DAY);
    assert.equal(stored.rewrite_status, 'clean');
    assert.equal(stored.rewrite_attempts, 1);
    assert.equal(stored.rewrite_slipped, null);
});

test('every pass is a whole request, one pass per request, and progress is kept between them', async () => {
    const db = await setup();
    await lock(db, { ropes: ['guardiana', 'gaviota', 'padre'] });
    const ai = fakeAi([
        'La guardiana miraba el faro.', // keeps a forbidden word
        'Otra vez la guardiana.', // and again
        'Miraba el faro desde la torre.' // clean
    ]);
    const ask = () => rewriteDuel(db, ai, { userId: 'player', day: DAY });

    const first = await ask();
    assert.equal(ai.calls.length, 1, 'a request is one pass');
    assert.equal(first.rewrite.status, 'pending', 'not finished');
    assert.equal(first.rewrite.attempts, 1);
    assert.equal(first.rewrite.text, 'La guardiana miraba el faro.', 'the best so far is kept');
    let stored = await readLatestLocked(db, 'player', DAY);
    assert.equal(stored.rewrite_status, 'pending', 'the pen is given back between passes');
    assert.equal(stored.rewrite_slipped, '["guardiana"]');

    const second = await ask();
    assert.equal(ai.calls.length, 2);
    assert.equal(second.rewrite.status, 'pending');
    assert.equal(second.rewrite.attempts, 2);
    const third = await ask();
    assert.equal(third.rewrite.status, 'clean');
    assert.equal(third.rewrite.attempts, 3);
    assert.equal(third.rewrite.text, 'Miraba el faro desde la torre.');
    stored = await readLatestLocked(db, 'player', DAY);
    assert.equal(stored.rewrite_attempts, 3);
    assert.equal(stored.rewrite_slipped, null);

    // Each pass stands on its own: the piece, the whole list, and from the
    // second pass on the words that got through the last time.
    for (const [index, call] of ai.calls.entries()) {
        assert.equal(call.input.messages.length, 2, `pass ${index + 1}: system and user, no history`);
        const [system, task] = call.input.messages.map((message) => message.content);
        assert.ok(system.includes('guardiana, gaviotas, padre'), `pass ${index + 1}: the rule lists every word`);
        assert.ok(task.includes(SCENES.es.draft), `pass ${index + 1}: the piece travels with the request`);
        assert.ok(task.includes('guardiana, gaviotas, padre'), `pass ${index + 1}: the task lists every word`);
        assert.equal(task.includes('intento anterior'), index > 0, `pass ${index + 1}: only a retry mentions the last one`);
    }
    assert.ok(ai.calls[1].input.messages[1].content.includes('guardiana'), 'the retry names what got through');
    assert.equal((await ask()).rewrite.status, 'clean', 'a settled rewrite is simply returned');
    assert.equal(ai.calls.length, 3, 'and costs no further pass');
});

test('a pass that follows a closed tab picks up where the last one stopped', async () => {
    const db = await setup();
    await lock(db, { ropes: ['guardiana', 'padre'] });
    await rewriteDuel(db, fakeAi(['La guardiana llamó a su padre.']), { userId: 'player', day: DAY });
    // Nothing is held in memory between requests: a new one reads the round.
    const later = fakeAi(['La guardiana esperó.', 'Miraba el faro.']);
    await rewriteDuel(db, later, { userId: 'player', day: DAY });
    const note = later.calls[0].input.messages[1].content;
    assert.ok(note.includes(SCENES.es.draft) && note.includes('guardiana, padre'), 'still a whole request');
    assert.ok(note.includes('guardiana') && note.includes('padre') && note.includes('intento anterior'), 'and told what slipped before');
    const views = await rewriteUntilSettled(db, later);
    assert.equal(views.at(-1).rewrite.attempts, 3);
});

test('the rewrite catches another form of a sent word', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    await addPrompt(db, DAY, 'es', 'The prompt of the day');
    await prepareDuel(db, fakeAi([PROMPT, 'Una casa en la colina.']), 'player', 'es', DAY);
    await lockDuel(db, fakeAi(), {
        userId: 'player',
        locale: 'es',
        day: DAY,
        story: `Mi casa tiene tejas rojas ${'palabra '.repeat(DUEL.minStoryWords).trim()}`,
        ropes: ['casa']
    });
    const ai = fakeAi(['Vi unas casas.', 'Vi una colina.']);
    const views = await rewriteUntilSettled(db, ai);
    assert.equal(ai.calls.length, 2, 'the plural was caught and retried');
    assert.ok(ai.calls[1].input.messages[1].content.includes('casas'));
    assert.deepEqual(
        views.map((view) => [view.rewrite.status, view.rewrite.attempts]),
        [['pending', 1], ['clean', 2]]
    );
    assert.equal(views.at(-1).rewrite.text, 'Vi una colina.');
});

test('the rewrite keeps the best pass and reports what escaped', async () => {
    const db = await setup();
    await lock(db, { ropes: ['guardiana', 'padre', 'gaviota'] });
    const ai = fakeAi([
        'La guardiana, su padre y las gaviotas.', // three left
        'La guardiana llamó a su padre.', // two left
        'Las gaviotas cruzaron el cielo.', // one left
        'El padre miró las gaviotas y la guardiana.' // three again
    ]);
    const views = await rewriteUntilSettled(db, ai);
    assert.equal(ai.calls.length, DUEL.rewriteAttempts, 'one call per request, up to the limit');
    assert.deepEqual(
        views.map((view) => view.rewrite.status),
        ['pending', 'pending', 'pending', 'escaped']
    );
    const last = views.at(-1).rewrite;
    assert.equal(last.attempts, 4);
    assert.equal(last.text, 'Las gaviotas cruzaron el cielo.');
    assert.deepEqual(last.violations, ['gaviotas']);
    assert.deepEqual(wordsAt(last.text, last.spans), ['gaviotas']);
    assert.equal((await readLatestLocked(db, 'player', DAY)).rewrite_violations, '["gaviotas"]');
    assert.equal((await readLatestLocked(db, 'player', DAY)).rewrite_slipped, null);
});

test('a silent engine never uses up a pass, and the player can ask again', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    const original = console.error;
    console.error = () => {};
    try {
        // Four requests, one call each: empty, a thrown error, empty, blank.
        const ai = fakeAi(['', new Error('gateway down'), '', '   ']);
        for (let request = 0; request < 4; request++) {
            await rejectsCode(rewriteDuel(db, ai, { userId: 'player', day: DAY }), 503, 'rewrite_failed');
            assert.equal(ai.calls.length, request + 1, 'a request is one call, never a loop');
            const stored = await readLatestLocked(db, 'player', DAY);
            assert.equal(stored.rewrite_status, 'pending', 'the round is not held');
            assert.equal(stored.rewrite_attempts, 0, 'and no pass was spent');
        }
    } finally {
        console.error = original;
    }
    const view = await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    assert.deepEqual([view.rewrite.status, view.rewrite.attempts], ['clean', 1]);
});

test('an empty pass after a real one counts as a pass and keeps what she wrote', async () => {
    const db = await setup();
    await lock(db, { ropes: ['guardiana', 'padre'] });
    const original = console.error;
    console.error = () => {};
    try {
        const ai = fakeAi(['La guardiana miraba el faro.', '', 'Miraba el faro.']);
        const ask = () => rewriteDuel(db, ai, { userId: 'player', day: DAY });
        const first = await ask();
        const second = await ask();
        assert.deepEqual([first.rewrite.attempts, second.rewrite.attempts], [1, 2]);
        assert.equal(second.rewrite.text, 'La guardiana miraba el faro.', 'the best so far is kept through the empty pass');
        assert.equal((await readLatestLocked(db, 'player', DAY)).rewrite_slipped, '["guardiana"]', 'and so is what the next pass must avoid');
        const third = await ask();
        assert.deepEqual([third.rewrite.status, third.rewrite.attempts], ['clean', 3]);
    } finally {
        console.error = original;
    }
});

test('runRewrite works without a database and stops at the first clean pass', async () => {
    const ai = fakeAi(['A prose piece.', 'Clean now.', 'Never asked.']);
    const outcome = await runRewrite(ai, 'en', 'A piece of prose.', ['prose'], {
        policy: { verbs: 'strict' },
        bannedKeys: ['prose']
    });
    assert.deepEqual(outcome, { content: 'Clean now.', violations: [], attempts: 2 });
    assert.equal(ai.calls.length, 2, 'the third answer is never requested');
    const [system, task] = ai.calls[0].input.messages.map((message) => message.content);
    assert.ok(system.startsWith(SAPPHO_DUEL_PERSONAS.en), 'her own voice carries the rule');
    assert.ok(system.includes('prose'));
    assert.ok(task.includes('A piece of prose.') && task.includes('prose'));
    const retry = ai.calls[1].input.messages[1].content;
    assert.ok(retry.includes('A piece of prose.') && retry.includes('previous attempt'), 'a retry is a whole request too');
    // One script per language, with the same three parts.
    for (const lang of ['en', 'es', 'fr']) {
        assert.deepEqual(Object.keys(SAPPHO_REWRITE[lang]), ['rule', 'task', 'retryNote'], lang);
    }
});

test('the rewrite happens once however many tabs ask', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    const lines = ['Otra versión del texto.', 'Otra más, sin nada.', 'Una tercera.'];
    const answers = lines.map((line) => fakeAi([line]));
    const quick = { pause: async () => {} };
    const views = await Promise.all(
        answers.map((ai) => rewriteDuel(db, ai, { userId: 'player', day: DAY, ...quick }))
    );
    // Exactly one tab made the pass; the others were told where things stand.
    const holder = answers.findIndex((ai) => ai.calls.length > 0);
    assert.ok(holder >= 0 && answers.filter((ai) => ai.calls.length > 0).length === 1, 'only one tab generates');
    for (const view of views) assert.ok(settled(view) || view.rewrite.status === 'writing', view.rewrite.status);
    assert.equal(views[holder].rewrite.text, lines[holder], 'whoever held the pen wrote it');
    // Afterwards the answer is read back, with no engine needed at all.
    const after = await rewriteDuel(db, null, { userId: 'player', day: DAY });
    assert.equal(after.rewrite.status, 'clean');
    assert.equal(after.rewrite.text, lines[holder]);
});

test('a request that loses the claim reports where things stand, and a hung claim can be taken over', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    // A round left claimed by a request that died a minute ago is still the holder's...
    await db
        .prepare("UPDATE oulipo_duel_rounds SET rewrite_status = 'writing', updated_at = datetime('now', '-1 minute') WHERE user_id = 'player'")
        .bind()
        .run();
    const loser = await rewriteDuel(db, fakeAi(['Never used.']), { userId: 'player', day: DAY, pause: async () => {} });
    assert.equal(loser.rewrite.status, 'writing', 'still being written by someone else');
    assert.equal(loser.rewrite.text, '');
    // ...but a claim older than five minutes may be taken over.
    await db
        .prepare("UPDATE oulipo_duel_rounds SET updated_at = datetime('now', '-6 minutes') WHERE user_id = 'player'")
        .bind()
        .run();
    const taker = await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    assert.equal(taker.rewrite.status, 'clean');
    assert.equal(taker.rewrite.text, SCENES.es.rewrite);
});

test('a broken engine never leaves a round claimed', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    await rejectsCode(rewriteDuel(db, null, { userId: 'player', day: DAY }), 503, 'no_engine');
    assert.equal((await readLatestLocked(db, 'player', DAY)).rewrite_status, 'pending');
    const view = await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    assert.equal(view.rewrite.status, 'clean');
});

test('a rewrite needs a locked duel', async () => {
    const db = new SqliteD1();
    await addUser(db, 'player');
    await rejectsCode(rewriteDuel(db, fakeAi(), { userId: 'player', day: DAY }), 404, 'no_round');
});

// ── Sappho's voice ─────────────────────────────────────────────────────

test("the duel asks Sappho for a shorter piece without touching her daily voice", () => {
    const starts = { en: 'Keep it between', es: 'Manténla entre', fr: 'Garde-la entre' };
    /** The persona without its sentence about length. */
    const voiceOnly = (persona, start) => {
        const at = persona.indexOf(start);
        assert.ok(at > 0, `no length sentence at "${start}"`);
        return persona.slice(0, at) + persona.slice(persona.indexOf('. ', at) + 1);
    };
    for (const [lang, start] of Object.entries(starts)) {
        const daily = SAPPHO_PERSONAS[lang];
        const duel = SAPPHO_DUEL_PERSONAS[lang];
        assert.match(daily, /250/, `${lang}: the daily length is the one she has always been given`);
        assert.match(duel, /180/, `${lang}: the duel asks for less`);
        assert.ok(!duel.includes('250'), lang);
        assert.equal(voiceOnly(duel, start), voiceOnly(daily, start), `${lang}: the same voice either way`);
    }
});

// ── The day's board ────────────────────────────────────────────────────

test('the board is the day\'s duel: exchanges taken, then fewest lost, then hits, then whoever got there first', async () => {
    const db = new SqliteD1();
    for (const id of ['pia', 'bo', 'ana', 'rio', 'cy', 'di', 'eve']) await addUser(db, id, { username: id });
    await addUser(db, 'shy', { username: 'shy', onBoard: 0 });
    await addPrompt(db, DAY, 'es', 'The prompt of the day');
    // The fixture piece shares seven content words with the fixture story: the
    // whole story sent takes the exchange (7 of his words), one word does not.
    const WHOLE = keysOf(SCENES.es.story, 'es');
    const FOUR = ['padre', 'faro', 'niebla', 'agua'];
    const play = async (id, ropes) => {
        await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), id, 'es', DAY);
        return lockDuel(db, fakeAi(), { userId: id, locale: 'es', day: DAY, story: SCENES.es.story, ropes });
    };
    await play('pia', WHOLE);
    await play('pia', WHOLE); // 2–0: the day won
    await play('bo', WHOLE); // 1–0
    await play('ana', ['padre']);
    await play('ana', WHOLE); // 1–1, seven hits in all
    await play('rio', ['padre']); // 0–1
    await play('cy', WHOLE); // 1–0, after bo
    await play('di', WHOLE); // 1–0, after cy — but see below
    await play('eve', FOUR);
    await play('eve', WHOLE); // 1–1 too, with more hits than ana
    await play('shy', WHOLE); // asked not to be shown
    // di reached 1–0 an hour before anyone else locked: ahead of bo and cy,
    // who reached the same standing later.
    await db.prepare("UPDATE oulipo_duel_rounds SET locked_at = datetime('now', '-1 hour') WHERE user_id = 'di'").bind().run();

    // A third round found beside pia's won day — only an older day's rules
    // could leave one — is not an exchange of it: no 3–0 on the board.
    await db
        .prepare(
            `INSERT INTO oulipo_duel_rounds
               (id, user_id, locale, duel_date, draft_id, story, policy, ropes, rope_count,
                story_types, hits, misses, score, muzzle_pct, draft_tokens, status, locked_at)
             SELECT 'legacy-round', user_id, locale, duel_date, draft_id, story, policy, ropes, rope_count,
                    story_types, 7, 0, score, muzzle_pct, draft_tokens, 'locked', datetime('now')
               FROM oulipo_duel_rounds WHERE user_id = 'pia' ORDER BY locked_at DESC, rowid DESC LIMIT 1`
        )
        .bind()
        .run();

    const board = await getBoard(db, 'es', DAY, { userId: 'pia' });
    assert.deepEqual(
        board.map((row) => [row.name, `${row.taken}–${row.lost}`, row.rounds, row.hits, row.mine]),
        [
            ['pia', '2–0', 2, 14, true],
            ['di', '1–0', 1, 7, false],
            ['bo', '1–0', 1, 7, false],
            ['cy', '1–0', 1, 7, false],
            ['eve', '1–1', 2, 11, false],
            ['ana', '1–1', 2, 8, false],
            ['rio', '0–1', 1, 1, false]
        ]
    );
    // A row is the day's duel and nothing else: the points are not on the board.
    assert.deepEqual(Object.keys(board[0]).sort(), ['clocks', 'hits', 'id', 'lost', 'mine', 'name', 'rounds', 'taken']);
    assert.deepEqual(
        board.map((row) => row.clocks),
        board.map(() => []),
        'nothing was written under the clock here'
    );
    assert.equal(board[0].id, 'pia', 'a member stands once, under their id');
    assert.ok(!JSON.stringify(board).includes('shy'), 'an opt-out is an opt-out');
    assert.equal((await getBoard(db, 'es', DAY, { userId: 'bo' })).find((row) => row.mine).name, 'bo');
    // The board is per language and per day.
    assert.deepEqual(await getBoard(db, 'fr', DAY), []);
    assert.deepEqual(await getBoard(db, 'es', '2026-11-25'), []);
    assert.deepEqual(await getBoard(db, 'de', DAY), []);
    // A member who changes their mind appears again, where their day puts them.
    await db.prepare('UPDATE "user" SET show_in_scoreboard = 1 WHERE id = ?').bind('shy').run();
    const after = (await getBoard(db, 'es', DAY)).map((row) => `${row.name}:${row.taken}–${row.lost}`);
    assert.deepEqual(after, ['pia:2–0', 'di:1–0', 'bo:1–0', 'cy:1–0', 'shy:1–0', 'eve:1–1', 'ana:1–1', 'rio:0–1']);
});

test('a board that cannot be read is empty rather than indiscreet', async () => {
    const db = new SqliteD1();
    await addPrompt(db, DAY, 'es', 'The prompt of the day');
    await prepareDuel(db, fakeAi([PROMPT, SCENES.es.draft]), 'ana', 'es', DAY);
    db.db.exec('DROP TABLE "user"');
    await lockDuel(db, fakeAi(), { userId: 'ana', locale: 'es', day: DAY, story: SCENES.es.story, ropes: ['padre'] });
    const original = console.error;
    console.error = () => {};
    try {
        assert.deepEqual(await getBoard(db, 'es', DAY), []);
    } finally {
        console.error = original;
    }
});

test('a request that loses the claim is told the winner answer, and a hung claim can be taken over', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    // A round left claimed by a request that died a minute ago is still the winner's...
    await db.prepare("UPDATE oulipo_duel_rounds SET rewrite_status = 'writing', updated_at = datetime('now', '-1 minute') WHERE user_id = 'player'").bind().run();
    const loser = await rewriteDuel(db, fakeAi(['Never used.']), {
        userId: 'player',
        day: DAY,
        pause: async () => {},
        waitRounds: 3
    });
    assert.equal(loser.rewrite.status, 'writing', 'still being written by someone else');
    assert.equal(loser.rewrite.text, '');
    assert.equal(db.rows('SELECT rewrite_violations FROM oulipo_duel_rounds')[0].rewrite_violations, null);
    // ...but a claim older than five minutes may be taken over.
    await db.prepare("UPDATE oulipo_duel_rounds SET updated_at = datetime('now', '-6 minutes') WHERE user_id = 'player'").bind().run();
    const taker = await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    assert.equal(taker.rewrite.status, 'clean');
    assert.equal(taker.rewrite.text, SCENES.es.rewrite);
});

test('a broken engine never leaves a round claimed', async () => {
    const db = await setup();
    await lock(db, { ropes: ['padre'] });
    await rejectsCode(rewriteDuel(db, null, { userId: 'player', day: DAY }), 503, 'no_engine');
    assert.equal((await readLatestLocked(db, 'player', DAY)).rewrite_status, 'pending');
    const view = await rewriteDuel(db, fakeAi([SCENES.es.rewrite]), { userId: 'player', day: DAY });
    assert.equal(view.rewrite.status, 'clean');
});
