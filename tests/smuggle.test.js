// Unit and server-flow tests for Smuggle (inflection matching, deterministic
// 5-word picking, 3-color reveal segments, blind detective parsing/scoring,
// daily caching, validation gates, and board ranking).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    SMUGGLE,
    checkSubmission,
    matchSmuggleWords,
    pickFiveWords,
    scoreGuesses,
    smuggleSegments,
    wordsMatch
} from '../src/lib/oulipo/smuggle-rules.js';
import { cleanNote, parseDetectiveAnswer } from '../src/lib/server/smuggle-gulliver.js';
import {
    claimAnonymousSmuggle,
    ensureSmuggleDay,
    getSmuggleBoard,
    publicDayView,
    readSmuggleEntry,
    submitSmuggle
} from '../src/lib/server/smuggle.js';
import { SqliteD1, addUser, fakeAi } from './helpers.js';

const EN_PROMPT = 'The ferry is delayed by fog, and the only open counter sells lukewarm soup.';
const EN_DRAFT =
    'A damp stillness draped the terminal while travellers lingered beside frosted glass. ' +
    'Behind the aluminum counter, a sympathetic clerk ladled pale broth into paper cups, ' +
    'offering quiet solace to anyone shivering near the turnstile. Somewhere beyond the breakwater, ' +
    'a distant horn echoed through obscuring mist as gulls circled an empty bollard. ' +
    'An elderly violinist approached the bench, tightening a brass clasp on his case before humming ' +
    'a melody shrouded in patience and salt air.';

const ES_PROMPT = 'Encuentras una llave pegada debajo del tercer escalón de una casa que dejaste atrás.';
const ES_DRAFT =
    'La madera crujía bajo mis botas mientras el polvo flotaba en la penumbra del zaguán. ' +
    'Una linterna oxidada descansaba sobre la barandilla junto a un cuaderno manchado de humedad. ' +
    'Caminando despacio por el pasillo estrecho, recordé la campana del patio y la brisa salada ' +
    'que atravesaba las persianas cada otoño. Al girar la cerradura, un murmullo tibio pareció ' +
    'despertar los retratos dormidos detrás del espejo.';

const FR_PROMPT = 'Un inconnu oublie un parapluie sur le siège voisin alors que les portes du train se ferment.';
const FR_DRAFT =
    'Le wagon glissait lentement le long du quai désert sous une pluie fine et obstinée. ' +
    'Une lanterne tremblait près du guichet tandis qu’un voyageur murmurait une chanson ancienne. ' +
    'La poignée de cuivre gardait encore la chaleur d’une main pressée, et la doublure écarlate ' +
    'rappelait un théâtre oublié au bord du fleuve. Au loin, une cloche résonnait dans la brume ' +
    'épaisse qui enveloppait les faubourgs silencieux.';

describe('smuggle-rules: inflection-aware matching across en/es/fr', () => {
    it('matches English regular and irregular verb inflections without false short merges', () => {
        assert.equal(wordsMatch('hover', 'hovering', 'en'), true);
        assert.equal(wordsMatch('whispered', 'whispering', 'en'), true);
        assert.equal(wordsMatch('passed', 'pass', 'en'), true);
        assert.equal(wordsMatch('rewrite', 'rewriting', 'en'), true);
        assert.equal(wordsMatch('stopped', 'stopping', 'en'), true);
        assert.equal(wordsMatch('carried', 'carry', 'en'), true);
        assert.equal(wordsMatch('obscuring', 'obscured', 'en'), true);
        assert.equal(wordsMatch('went', 'go', 'en'), true);
        assert.equal(wordsMatch('hop', 'hope', 'en'), false);
        assert.equal(wordsMatch('hop', 'hoping', 'en'), false);
    });

    it('matches Spanish verb forms and accents', () => {
        assert.equal(wordsMatch('caminar', 'caminando', 'es'), true);
        assert.equal(wordsMatch('susurró', 'susurrando', 'es'), true);
        assert.equal(wordsMatch('querida', 'querer', 'es'), true);
        assert.equal(wordsMatch('linterna', 'linternas', 'es'), true);
    });

    it('matches French verb forms and accents', () => {
        assert.equal(wordsMatch('murmurer', 'murmurait', 'fr'), true);
        assert.equal(wordsMatch('murmuré', 'murmurant', 'fr'), true);
        assert.equal(wordsMatch('allé', 'aller', 'fr'), true);
        assert.equal(wordsMatch('lanterne', 'lanternes', 'fr'), true);
    });
});

describe('smuggle-rules: pickFiveWords, scoring, and 3-color segments', () => {
    it('picks 5 distinctive non-prompt words deterministically for en, es, fr', () => {
        for (const [lang, prompt, draft] of [
            ['en', EN_PROMPT, EN_DRAFT],
            ['es', ES_PROMPT, ES_DRAFT],
            ['fr', FR_PROMPT, FR_DRAFT]
        ]) {
            const a = pickFiveWords(draft, prompt, lang, `2026-12-03:${lang}`);
            const b = pickFiveWords(draft, prompt, lang, `2026-12-03:${lang}`);
            assert.deepEqual(a, b);
            assert.equal(a.length, SMUGGLE.wordCount);
            assert.equal(new Set(a).size, SMUGGLE.wordCount);
            // None of the picked words may match a word already in the prompt.
            const promptMatches = matchSmuggleWords(prompt, a, lang);
            assert.ok(
                promptMatches.every((m) => !m.found),
                `${lang}: picked a prompt word: ${JSON.stringify(promptMatches)}`
            );
        }
    });

    it('filters hallucinated guesses, scores hits/decoys, and produces non-overlapping segments', () => {
        const story =
            'Beside the shrouded pier, a sympathetic baker poured tea while obscuring clouds hid the lantern. ' +
            'Two gulls approached the velvet awning, seeking solace from the harbour gale.';
        const targets = ['shrouded', 'sympathetic', 'obscuring', 'approached', 'solace'];
        const scored = scoreGuesses(
            story,
            targets,
            ['sympathetic', 'velvet', 'solace', 'hallucinated_word', 'lantern', 'awning'],
            'en'
        );
        assert.deepEqual(scored.spotted, ['sympathetic', 'solace']);
        assert.deepEqual(scored.smuggledWords, ['shrouded', 'obscuring', 'approached']);
        assert.deepEqual(scored.decoys, ['velvet', 'lantern', 'awning']);
        assert.equal(scored.smuggled, 3);
        assert.equal(scored.spottedCount, 2);
        assert.ok(!scored.guesses.includes('hallucinated_word'));

        const segs = smuggleSegments(story, scored.smuggledWords, scored.spotted, scored.decoys, 'en');
        // Joining every segment reproduces the full story verbatim.
        assert.equal(segs.map((s) => s.text).join(''), story);
        const byKind = (kind) => segs.filter((s) => s.kind === kind).map((s) => s.text.toLowerCase());
        assert.deepEqual(byKind('caught'), ['sympathetic', 'solace']);
        assert.deepEqual(byKind('smuggled'), ['shrouded', 'obscuring', 'approached']);
        assert.deepEqual(byKind('decoy'), ['lantern', 'velvet', 'awning']);
    });
});

describe('smuggle-gulliver: parseDetectiveAnswer and cleanNote', () => {
    it('parses strict JSON, fenced JSON, and bare arrays gracefully', () => {
        const a = parseDetectiveAnswer('{"guesses": ["velvet", "solace"], "note": "  \\"Velvet felt theatrical.\\" "}');
        assert.deepEqual(a.guesses, ['velvet', 'solace']);
        assert.equal(a.note, 'Velvet felt theatrical.');

        const b = parseDetectiveAnswer('```json\n{"guesses": ["Lantern", "Bollard"]}\n```');
        assert.deepEqual(b.guesses, ['lantern', 'bollard']);
        assert.equal(b.note, '');

        const c = parseDetectiveAnswer('["alpha", "beta", "gamma"]');
        assert.deepEqual(c.guesses, ['alpha', 'beta', 'gamma']);
        assert.equal(c.note, '');
    });

    it('cleans speaker prefixes, quotes, suffixes, and accidental JSON wrappers', () => {
        assert.equal(
            cleanNote('Gulliver: "I stared right at compass while the rest walked past me." — Gulliver'),
            'I stared right at compass while the rest walked past me.'
        );
        assert.equal(cleanNote('{"note": "Caught one, fell for two."}'), 'Caught one, fell for two.');
        assert.equal(cleanNote('{"guesses": ["only"]}'), '');
    });
});

describe('smuggle server flow', () => {
    /** Build a valid 55-word piece containing every target word (with an inflected verb!). */
    function buildPiece(words) {
        return (
            `We waited by the rain-slicked dock while the clerk stacked chipped mugs behind the warm counter. ` +
            `The first word slipped in softly with ${words[0]}, followed by a neighbour mentioning ${words[1]} ` +
            `near the quiet ticket window. Someone folded a damp newspaper beside ${words[2]} and tapped a brass ` +
            `compass on the bench, speaking of ${words[3]} before the ferry bell echoed across ${words[4]} and the dark water.`
        );
    }

    it('caches one daily puzzle per language and never leaks gulliver_piece in publicDayView', async () => {
        const db = new SqliteD1();
        const ai = fakeAi([EN_PROMPT, EN_DRAFT]);
        const row1 = await ensureSmuggleDay(db, ai, '2026-12-03', 'en');
        const row2 = await ensureSmuggleDay(db, ai, '2026-12-03', 'en');
        assert.equal(row1.id, row2.id);
        // Only prompt + proofread + draft ran once; second call hit the cache.
        assert.equal(ai.calls.length, 3);

        const view = publicDayView(row1);
        assert.equal(view.prompt, EN_PROMPT);
        assert.equal(view.words.length, 5);
        assert.equal('gulliverPiece' in view, false);
        assert.equal('gulliver_piece' in view, false);
    });

    it('validates story length, required words, and duplicate submissions', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1', { username: 'alice', name: 'Alice' });
        const ai = fakeAi([EN_PROMPT, EN_DRAFT]);
        const dayRow = await ensureSmuggleDay(db, ai, '2026-12-03', 'en');
        const words = JSON.parse(dayRow.words);

        await assert.rejects(
            () => submitSmuggle(db, ai, { userId: 'u1', locale: 'en', day: '2026-12-03', story: 'Too short.' }),
            (err) => err.code === 'story_too_short' && err.status === 400
        );

        const tooLong = Array.from({ length: 160 }, (_, i) => `word${i}`).join(' ');
        await assert.rejects(
            () => submitSmuggle(db, ai, { userId: 'u1', locale: 'en', day: '2026-12-03', story: tooLong }),
            (err) => err.code === 'story_too_long' && err.status === 400
        );

        const missingOne = buildPiece([...words.slice(0, 4), 'ordinary']);
        await assert.rejects(
            () => submitSmuggle(db, ai, { userId: 'u1', locale: 'en', day: '2026-12-03', story: missingOne }),
            (err) => err.code === 'words_missing' && err.status === 400
        );
    });

    it('runs blind detective, stores reveal, ranks board by smuggled then tightness, and respects opt-out', async () => {
        const db = new SqliteD1();
        await addUser(db, 'u1', { username: 'alice', name: 'Alice', onBoard: 1 });
        await addUser(db, 'u2', { username: 'bob', name: 'Bob', onBoard: 1 });
        await addUser(db, 'u3', { username: 'carol', name: 'Carol', onBoard: 0 });

        const dayAi = fakeAi([EN_PROMPT, EN_DRAFT]);
        const dayRow = await ensureSmuggleDay(db, dayAi, '2026-12-03', 'en');
        const words = JSON.parse(dayRow.words);

        // Alice writes a tighter piece (~58w); Gulliver spots 1 of 5 and falls for "compass", "chipped", "ticket".
        const aliceStory = buildPiece(words);
        assert.equal(checkSubmission(aliceStory, words, 'en').ready, true);
        const aliceAi = fakeAi([
            JSON.stringify({ guesses: [words[0], 'compass', 'chipped', 'ticket', 'nonexistent'] }),
            'I kept eyeing that brass compass while four of your real words strolled right past me.'
        ]);
        const aliceEntry = await submitSmuggle(db, aliceAi, {
            userId: 'u1',
            locale: 'en',
            day: '2026-12-03',
            story: aliceStory
        });

        // Confirm call 1 was genuinely blind, while call 2 saw the exact scored outcome.
        assert.equal(aliceAi.calls.length, 2);
        const detPrompt = aliceAi.calls[0].input.messages.map((m) => m.content).join('\n');
        assert.equal(detPrompt.includes(EN_DRAFT), false);
        assert.equal(detPrompt.includes('Secret words that slipped past you'), false);
        const reactPrompt = aliceAi.calls[1].input.messages.map((m) => m.content).join('\n');
        assert.match(reactPrompt, /4 of 5 smuggled past you/);
        assert.ok(reactPrompt.includes(words[0]));
        assert.ok(reactPrompt.includes('compass'));

        assert.equal(aliceEntry.smuggled, 4);
        assert.equal(aliceEntry.spottedCount, 1);
        assert.deepEqual(aliceEntry.spotted, [words[0]]);
        assert.deepEqual(aliceEntry.decoys, ['compass', 'chipped', 'ticket']);
        assert.equal(aliceEntry.gulliverPiece, EN_DRAFT);
        assert.match(aliceEntry.note, /compass/);

        // Reloading the same day returns the exact stored entry.
        const reloaded = await readSmuggleEntry(db, 'u1', '2026-12-03', 'en');
        assert.deepEqual(reloaded, aliceEntry);

        // Second submission the same day is refused cleanly with 409.
        await assert.rejects(
            () => submitSmuggle(db, aliceAi, { userId: 'u1', locale: 'en', day: '2026-12-03', story: aliceStory }),
            (err) => err.code === 'already_submitted' && err.status === 409
        );

        // Bob also gets 4/5 smuggled, but with a LONGER piece — Alice should rank ahead of Bob.
        // Also proves a failing reaction call never fails the round.
        const bobStory =
            aliceStory +
            ' Meanwhile the rain kept drumming softly on the corrugated tin roof above the quiet benches and empty lockers.';
        const bobAi = fakeAi([
            JSON.stringify({ guesses: [words[1], 'lockers', 'benches', 'compass', 'ticket'] }),
            new Error('reaction timed out')
        ]);
        const bobEntry = await submitSmuggle(db, bobAi, { userId: 'u2', locale: 'en', day: '2026-12-03', story: bobStory });
        assert.equal(bobEntry.smuggled, 4);
        assert.equal(bobEntry.note, '');

        // Carol gets 5/5 smuggled, but opted out of the scoreboard — must never appear on the board.
        const carolAi = fakeAi([
            JSON.stringify({ guesses: ['compass', 'chipped', 'ticket', 'mugs', 'bench'] }),
            'Clean sweep — I spent the whole time staring at chipped mugs.'
        ]);
        await submitSmuggle(db, carolAi, { userId: 'u3', locale: 'en', day: '2026-12-03', story: aliceStory });

        const board = await getSmuggleBoard(db, 'en', '2026-12-03', { userId: 'u2' });
        assert.equal(board.length, 2);
        assert.equal(board[0].name, 'Alice');
        assert.equal(board[0].mine, false);
        assert.equal(board[1].name, 'Bob');
        assert.equal(board[1].mine, true);
        assert.ok(board[0].wordCount < board[1].wordCount);
    });

    it('lets anonymous guests play, excludes them from the board, caps per-IP attempts, and transfers on sign-up', async () => {
        const db = new SqliteD1();
        await addUser(db, 'new_member', { username: 'dana', name: 'Dana', onBoard: 1 });
        await addUser(db, 'existing', { username: 'eli', name: 'Eli', onBoard: 1 });

        const dayAi = fakeAi([EN_PROMPT, EN_DRAFT]);
        const dayRow = await ensureSmuggleDay(db, dayAi, '2026-12-03', 'en');
        const words = JSON.parse(dayRow.words);
        const story = buildPiece(words);

        // Anonymous guest plays with zero account — never appears on board, kept on reload, blocked from 2nd submit.
        const guestId = 'anon:11111111-1111-4111-8111-111111111111';
        const ipHash = 'deadbeefhash';
        const guestAi = fakeAi([
            JSON.stringify({ guesses: [words[0], 'compass', 'ticket', 'mugs', 'bench'] }),
            'That compass threw me right off the trail.'
        ]);
        const entry = await submitSmuggle(db, guestAi, {
            userId: guestId,
            locale: 'en',
            day: '2026-12-03',
            story,
            anonymousIpHash: ipHash
        });
        assert.equal(entry.smuggled, 4);
        assert.deepEqual(await readSmuggleEntry(db, guestId, '2026-12-03', 'en'), entry);
        assert.deepEqual(await getSmuggleBoard(db, 'en', '2026-12-03'), []);

        await assert.rejects(
            () => submitSmuggle(db, guestAi, { userId: guestId, locale: 'en', day: '2026-12-03', story, anonymousIpHash: ipHash }),
            (err) => err.code === 'already_submitted' && err.status === 409
        );

        // When the guest signs up as Dana, their entry moves onto Dana's account and appears on the board!
        const claimed = await claimAnonymousSmuggle(db, guestId, 'new_member');
        assert.equal(claimed, 1);
        assert.equal(await readSmuggleEntry(db, guestId, '2026-12-03', 'en'), null);
        assert.equal((await readSmuggleEntry(db, 'new_member', '2026-12-03', 'en'))?.id, entry.id);
        const board = await getSmuggleBoard(db, 'en', '2026-12-03', { userId: 'new_member' });
        assert.equal(board.length, 1);
        assert.equal(board[0].name, 'Dana');
        assert.equal(board[0].mine, true);

        // If an existing member already played today, claiming a duplicate guest entry keeps the member's own entry cleanly.
        const eliAi = fakeAi([JSON.stringify({ guesses: ['compass', 'ticket', 'mugs', 'bench', 'dock'] }), 'Clean sweep!']);
        const eliEntry = await submitSmuggle(db, eliAi, { userId: 'existing', locale: 'en', day: '2026-12-03', story });
        const guest2 = 'anon:22222222-2222-4222-8222-222222222222';
        await submitSmuggle(db, fakeAi([JSON.stringify({ guesses: words }), 'Caught all five today.']), {
            userId: guest2,
            locale: 'en',
            day: '2026-12-03',
            story,
            anonymousIpHash: ipHash
        });
        assert.equal(await claimAnonymousSmuggle(db, guest2, 'existing'), 0);
        assert.equal((await readSmuggleEntry(db, 'existing', '2026-12-03', 'en'))?.id, eliEntry.id);

        // Exhaust the remaining IP slots (2 already used on ipHash, limit is 6) → 7th attempt returns terse 429 detective_failed.
        for (let i = 3; i <= SMUGGLE.anonDailyIpLimit; i++) {
            await submitSmuggle(db, fakeAi([JSON.stringify({ guesses: ['compass'] }), 'Fell for compass.']), {
                userId: `anon:${i}0000000-0000-4000-8000-000000000000`,
                locale: 'en',
                day: '2026-12-03',
                story,
                anonymousIpHash: ipHash
            });
        }
        await assert.rejects(
            () =>
                submitSmuggle(db, fakeAi([JSON.stringify({ guesses: ['compass'] }), 'Blocked.']), {
                    userId: 'anon:99999999-9999-4999-8999-999999999999',
                    locale: 'en',
                    day: '2026-12-03',
                    story,
                    anonymousIpHash: ipHash
                }),
            (err) => err.code === 'detective_failed' && err.status === 429
        );
    });
});
