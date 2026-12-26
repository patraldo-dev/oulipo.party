// Unit and server-flow tests for Basta: the day's letter and its cycle,
// accents, ligatures and ñ, the sheet as code reads it, the points of a table,
// Gulliver's JSON read in the shapes a model gives, the day's sheet written
// once and never handed out, the referee, the table of eight, guests and
// their cap, the board, and a guest's round moving on sign-in; the same for
// each of the variants of the second wall, which the code tells apart; and
// the rounds played again since 2026-12-16 — another letter and a sheet of
// Gulliver's for a player who closed the day's round, kept and scoring
// nothing, bounded in a day, carried onto an account.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import {
    ALPHABETS,
    BASTA,
    CATEGORIES,
    FULL_SHEET,
    LIVE_VARIANTS,
    VARIANTS,
    alphabetOf,
    checkSheet,
    cleanAnswer,
    containsLetter,
    dailyLetter,
    endsWithLetter,
    firstLetters,
    forbiddenLetter,
    fullSheet,
    keyOf,
    letterCount,
    linesOf,
    namedVariant,
    pointsFor,
    replayLetter,
    scoreSheet,
    secondsOf,
    startsWithLetter,
    totalOf,
    variantOf,
    wordKey
} from '../src/lib/oulipo/basta-rules.js';
import { cleanWhy, parseSheet, parseVerdicts, playPrompt, readVerdict, refereePrompt } from '../src/lib/server/basta-gulliver.js';
import { SAPPHO_MODEL, THINKING_MODEL } from '../src/lib/server/sappho-persona.js';
import {
    bastaDayStatus,
    bastaStatus,
    claimAnonymousBasta,
    claimAnonymousBastaReplays,
    ensureBastaDay,
    getBastaBoard,
    prepareBastaReplay,
    readBastaDay,
    readBastaEntry,
    submitBasta,
    submitBastaReplay
} from '../src/lib/server/basta.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { SqliteD1, addUser, fakeAi } from './helpers.js';

const DAY = '2026-12-11';
/** The date that is `number` whole days after the epoch. @param {number} number */
const dateOf = (number) => new Date(number * 86400000).toISOString().slice(0, 10);
/** A guest's id, as the cookie makes one. */
const guest = () => `anon:${crypto.randomUUID()}`;

/** Gulliver's scripted sheet for `letter`: a word a category, all beginning with it. @param {string} letter @param {number} [index] */
function sheetWords(letter, index = 0) {
    const tails = ['ame', 'imal', 'ruit', 'lace', 'hing'];
    return Object.fromEntries(CATEGORIES.map(({ id }, i) => [id, `${letter}${tails[i]}${index || ''}`]));
}
/** A sheet of `count` answers that all stand, as Gulliver's verdicts come. @param {number} count */
const allStand = (count) => JSON.stringify({ v: Array.from({ length: count }, () => ({ ok: true })) });
/** A word that begins with another letter than `letter`. @param {string} letter */
const elsewhere = (letter) => (letter === 'Z' ? 'Aardvark' : 'Zebra');

/** The day's row for `(DAY, locale, variant)`, written as Gulliver's sheet would have it. @param {ReturnType<typeof SqliteD1>} db @param {string} locale @param {string} [letter] @param {Record<string, string>} [sheet] @param {string} [variant] */
function addDay(db, locale, letter = dailyLetter(DAY, locale), sheet = sheetWords(letter), variant = 'classico') {
    db.prepare('INSERT INTO basta_days (id, locale, basta_date, letter, answers, model, variant) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(`day-${locale}-${variant}`, locale, DAY, letter, JSON.stringify(sheet), 'test', variant)
        .run();
    return letter;
}
/** Days since the epoch, of a date as YYYY-MM-DD. @param {string} day */
const numberOf = (day) => Math.round(Date.parse(`${day}T00:00:00Z`) / 86400000);
/** The first day from `start` whose letter is `letter` in `variant` and `locale`. @param {string} locale @param {string} variant @param {string} letter @param {string} [start] */
function dayOfLetter(locale, variant, letter, start = DAY) {
    const from = numberOf(start);
    for (let i = 0; i < 400; i++) {
        const day = dateOf(from + i);
        if (dailyLetter(day, locale, variant) === letter) return day;
    }
    throw new Error(`no day gives ${letter} to ${variant} in ${locale}`);
}
/** Gulliver’s words for a sheet of `variant` on a day of `letter`, each following the variant’s rule. @param {string} variant @param {string} letter */
function sheetFor(variant, letter) {
    switch (variant) {
        case 'relampago': {
            const all = sheetWords(letter);
            return { name: all.name, animal: all.animal, thing: all.thing };
        }
        // No E in any of them, and no A either: they stand on a day whose letter is E, when A is the one held.
        case 'sin-e':
            return { name: `${letter}ino`, animal: `${letter}onor`, fruit: `${letter}ojo`, place: `${letter}ugo`, thing: `${letter}izo` };
        case 'literario':
            return { hero: `${letter}licia`, verb: `${letter}mar`, five: `${letter}migo`, tongue: `${letter}lemán`, big: `${letter}utobús` };
        case 'al-reves':
            return { name: `ba${letter}`, animal: `bo${letter}`, fruit: `bu${letter}`, place: `bi${letter}`, thing: `be${letter}` };
        default:
            return sheetWords(letter);
    }
}

describe('basta-rules: the letter of the day', () => {
    it('gives the same letter to everyone who asks for the same day and language', () => {
        for (const locale of ['en', 'es', 'fr']) {
            assert.equal(dailyLetter(DAY, /** @type {'en'} */ (locale)), dailyLetter(DAY, /** @type {'en'} */ (locale)));
        }
    });

    it('gives a letter of the language, and each of them once in every cycle', () => {
        for (const [locale, alphabet] of Object.entries(ALPHABETS)) {
            const n = alphabet.length;
            for (const start of [0, n * 20000, n * 20440]) {
                const given = Array.from({ length: n }, (_, i) => dailyLetter(dateOf(start + i), /** @type {'en'} */ (locale)));
                assert.deepEqual([...given].sort(), [...alphabet].sort(), `${locale}: the cycle from day ${start} is not the whole alphabet once`);
            }
        }
    });

    it('leaves out the letters a category cannot answer', () => {
        assert.ok(!ALPHABETS.es.includes('Ñ') && !ALPHABETS.es.includes('W') && !ALPHABETS.es.includes('X'));
        assert.ok(!ALPHABETS.en.includes('X'));
        assert.ok(!ALPHABETS.fr.includes('W') && !ALPHABETS.fr.includes('X'));
    });
});

describe('basta-rules: the first letter of an answer', () => {
    it('folds accents, counts a ligature as both its letters, and keeps ñ apart from n', () => {
        assert.deepEqual(firstLetters('Árbol'), ['a']);
        assert.deepEqual(firstLetters('Ébano'), ['e']);
        assert.deepEqual(firstLetters('méxico'), ['m']);
        assert.deepEqual(firstLetters('Çedille'), ['c']);
        assert.deepEqual(firstLetters('Æble'), ['a', 'e']);
        assert.deepEqual(firstLetters('Œuf'), ['o', 'e']);
        assert.deepEqual(firstLetters('Ñandú'), ['ñ']);
        assert.deepEqual(firstLetters(''), []);
        assert.deepEqual(firstLetters(null), []);
    });

    it('says whether an answer begins with the letter', () => {
        assert.equal(startsWithLetter('Árbol', 'A'), true);
        assert.equal(startsWithLetter('arbol', 'Á'), true);
        assert.equal(startsWithLetter('Árbol', 'E'), false);
        assert.equal(startsWithLetter('  Mango ', 'm'), true);
        assert.equal(startsWithLetter('Nueva York', 'N'), true);
        assert.equal(startsWithLetter('Ñandú', 'N'), false);
        assert.equal(startsWithLetter('Æble', 'E'), true);
        assert.equal(startsWithLetter('Œuf', 'O'), true);
        assert.equal(startsWithLetter('Mesa', ''), false);
        assert.equal(startsWithLetter('', 'M'), false);
    });

    it('keeps an answer as letters, digits, apostrophes and spaces, within the length allowed', () => {
        assert.equal(cleanAnswer('  Nueva   York '), 'Nueva York');
        assert.equal(cleanAnswer('México, D.F.!'), 'México D F');
        assert.equal(cleanAnswer("Côte d'Ivoire"), "Côte d'Ivoire");
        assert.equal(cleanAnswer('x'.repeat(60)).length, BASTA.maxChars);
        assert.equal(cleanAnswer(null), '');
        assert.equal(cleanAnswer(42), '42');
    });

    it('takes two spellings of a word as one, and a simple plural as its singular', () => {
        assert.equal(wordKey('Manzanas'), wordKey('manzana'));
        assert.equal(wordKey('México'), wordKey('MEXICO'));
        assert.equal(wordKey('Nueva-York'), wordKey('nueva york'));
        assert.equal(wordKey('kiwis'), 'kiwi');
        assert.equal(wordKey('rios'), 'rios');
    });
});

describe('basta-rules: the variants on the second wall', () => {
    it('stand on the wall in their order, five to be played and two still to come, each played one at its own address', () => {
        assert.deepEqual(VARIANTS.map((one) => one.id), ['classico', 'relampago', 'sin-e', 'literario', 'al-reves', 'cadena', 'casa']);
        assert.deepEqual(LIVE_VARIANTS.map((one) => one.id), ['classico', 'relampago', 'sin-e', 'literario', 'al-reves']);
        for (const one of LIVE_VARIANTS) assert.ok(one.path?.startsWith('/basta'), `${one.id} has no page`);
        for (const one of VARIANTS.slice(5)) assert.equal(one.soon, true);
    });

    it('are found by their id, by their address, and by nothing at all (which is the classic)', () => {
        assert.equal(namedVariant('')?.id, 'classico');
        assert.equal(namedVariant(undefined)?.id, 'classico');
        assert.equal(namedVariant(null)?.id, 'classico');
        // Anything else that is not a text names no variant.
        assert.equal(namedVariant(7), null);
        assert.equal(namedVariant({}), null);
        assert.equal(namedVariant('/basta')?.id, 'classico');
        assert.equal(namedVariant('sin-e')?.id, 'sin-e');
        assert.equal(namedVariant('/basta/sin-e')?.id, 'sin-e');
        assert.equal(namedVariant('al-reves')?.id, 'al-reves');
        assert.equal(namedVariant('cadena'), null);
        assert.equal(namedVariant('nonsense'), null);
        assert.equal(variantOf(42), null);
    });

    it('have their lines, their clock and their most: Relámpago three lines in 30 seconds, Literario its five of words', () => {
        assert.deepEqual(linesOf(/** @type {{ id: string }} */ ({ id: 'x', lines: undefined })), CATEGORIES);
        assert.equal(linesOf(variantOf('relampago') ?? { id: '' }).length, 3);
        assert.deepEqual(
            linesOf(variantOf('relampago') ?? { id: '' }).map((line) => line.id),
            ['name', 'animal', 'thing']
        );
        assert.deepEqual(
            linesOf(variantOf('literario') ?? { id: '' }).map((line) => line.id),
            ['hero', 'verb', 'five', 'tongue', 'big']
        );
        assert.deepEqual(
            LIVE_VARIANTS.map((one) => fullSheet(one)),
            [50, 30, 50, 50, 50]
        );
        assert.deepEqual(
            LIVE_VARIANTS.map((one) => secondsOf(one)),
            [60, 30, 60, 60, 60]
        );
        assert.equal(fullSheet(/** @type {{ id: string }} */ ({ id: 'x', lines: undefined })), FULL_SHEET);
    });

    it('keep the classic on the letters it has always had, and draw each variant from an order of its own', () => {
        for (const locale of /** @type {const} */ (['en', 'es', 'fr'])) {
            for (const one of LIVE_VARIANTS) {
                const alphabet = alphabetOf(one, locale);
                for (const start of [0, alphabet.length * 20000]) {
                    const given = Array.from({ length: alphabet.length }, (_, i) => dailyLetter(dateOf(start + i), locale, one.id));
                    assert.deepEqual([...given].sort(), [...alphabet].sort(), `${one.id} ${locale}: the cycle from day ${start} is not the whole alphabet once`);
                }
                assert.equal(dailyLetter(DAY, locale, one.id), dailyLetter(DAY, locale, one.id));
            }
            // No variant hands out the classic's own sequence of letters.
            for (const one of LIVE_VARIANTS.slice(1)) {
                const n = Math.min(alphabetOf(one, locale).length, alphabetOf(variantOf('classico') ?? one, locale).length);
                const same = Array.from({ length: n }, (_, i) => i).every((i) => dailyLetter(dateOf(20000 * 26 + i), locale, one.id) === dailyLetter(dateOf(20000 * 26 + i), locale, 'classico'));
                assert.equal(same, false, `${one.id} ${locale} deals the classic's letters`);
            }
        }
    });

    it('leave K out of Literario in Spanish, K and Y in French, and give Al revés only the letters that close a word of every line', () => {
        assert.deepEqual([...alphabetOf(variantOf('literario') ?? { id: '' }, 'es')], ALPHABETS.es.filter((one) => one !== 'K'));
        assert.deepEqual([...alphabetOf(variantOf('literario') ?? { id: '' }, 'fr')], ALPHABETS.fr.filter((one) => one !== 'K' && one !== 'Y'));
        assert.equal(alphabetOf(variantOf('literario') ?? { id: '' }, 'en'), ALPHABETS.en);
        // Measured with the model that writes his sheet, and read against the language: no letter here leaves a line without a word.
        assert.deepEqual([...alphabetOf(variantOf('al-reves') ?? { id: '' }, 'es')], 'AEILNOU'.split(''));
        assert.deepEqual([...alphabetOf(variantOf('al-reves') ?? { id: '' }, 'en')], 'AEIMNORTY'.split(''));
        assert.deepEqual([...alphabetOf(variantOf('al-reves') ?? { id: '' }, 'fr')], 'EILNOSU'.split(''));
    });

    it('name texts that the three languages carry: each one’s name, the second line of each played one, and the rule and the how of each that is not the classic', () => {
        const said = ['en', 'es', 'fr'].map((lang) =>
            /** @type {Record<string, string>} */ (JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${lang}.json`, import.meta.url), 'utf8')))
        );
        // The names are brand names: the same word in every language.
        const NAMES = ['Clásico', 'Relámpago', 'Sin E', 'Literario', 'Al revés', 'Cadena', 'De la casa'];
        assert.equal(keyOf('sin-e'), 'sin_e');
        assert.equal(keyOf('al-reves'), 'al_reves');
        VARIANTS.forEach((one, at) => {
            assert.deepEqual(
                said.map((words) => words[one.name]),
                [NAMES[at], NAMES[at], NAMES[at]],
                one.name
            );
            if (one.soon) return;
            for (const words of said) {
                assert.ok(words[one.short ?? ''], `${one.id}: its second line is not said`);
                if (one.id === 'classico') continue;
                const rule = words[`basta.rule_${keyOf(one.id)}`];
                const how = words[`basta.how_${keyOf(one.id)}`];
                assert.ok(rule?.includes('{letter}'), `${one.id}: its rule is not said with the letter`);
                assert.ok(how, `${one.id}: its how is not said`);
                if (one.forbids) assert.ok(rule.includes('{forbidden}'), `${one.id}: its rule does not name the letter it holds out`);
            }
        });
        for (const words of said) assert.ok(words['basta.soon'] && words['basta.wall_label'] && words['basta.played_today']);
    });

    it('forbid E in Sin E, and A on the day its own letter is E; nothing elsewhere', () => {
        for (const locale of /** @type {const} */ (['en', 'es', 'fr'])) {
            assert.equal(forbiddenLetter(DAY, locale, 'sin-e').length, 1);
            assert.equal(forbiddenLetter(DAY, locale, 'classico'), '');
            assert.equal(forbiddenLetter(DAY, locale, 'al-reves'), '');
            const alphabet = alphabetOf(variantOf('sin-e') ?? { id: '' }, locale);
            const dayOf = (/** @type {string} */ letter) => Array.from({ length: 400 }, (_, i) => dateOf(i)).find((day) => dailyLetter(day, locale, 'sin-e') === letter);
            const on = dayOf('E');
            const other = dayOf(alphabet.find((one) => one !== 'E') ?? 'A');
            assert.ok(on && other, `${locale}: no day found`);
            assert.equal(forbiddenLetter(on ?? DAY, locale, 'sin-e'), 'a');
            assert.equal(forbiddenLetter(other ?? DAY, locale, 'sin-e'), 'e');
        }
    });

    it('draw the letter of a round played again from the variant’s own letters: never the day’s, never one the player had, the same for the same seed', () => {
        for (const locale of /** @type {const} */ (['en', 'es', 'fr'])) {
            for (const one of LIVE_VARIANTS) {
                const letters = alphabetOf(one, locale);
                const day = dailyLetter(DAY, locale, one.id);
                const first = replayLetter(DAY, locale, 'alice:2', [day], one.id);
                assert.notEqual(first, day, `${one.id} ${locale}: not the day's letter`);
                assert.ok(letters.includes(first), `${one.id} ${locale}: a letter of its own`);
                assert.equal(replayLetter(DAY, locale, 'alice:2', [day], one.id), first, 'the same seed gives the same letter');
                assert.ok(![day, first].includes(replayLetter(DAY, locale, 'alice:3', [day, first], one.id)), 'the next round draws a third');
                // Every letter comes once before any comes again.
                const had = [day];
                for (let i = 0; i < letters.length - 1; i++) {
                    const letter = replayLetter(DAY, locale, `alice:${i + 2}`, had, one.id);
                    assert.ok(!had.includes(letter), `${one.id} ${locale}: round ${i + 2} drew ${letter}, already had`);
                    had.push(letter);
                }
                assert.deepEqual([...had].sort(), [...letters].sort(), `${one.id} ${locale}: the whole alphabet, each once`);
                assert.ok(letters.includes(replayLetter(DAY, locale, 'alice:99', had, one.id)), 'past the last, one comes again');
            }
            // No variant named is the classic.
            assert.equal(replayLetter(DAY, locale, 'alice:2', []), replayLetter(DAY, locale, 'alice:2', [], 'classico'));
        }
    });
});

describe('basta-rules: the letters inside an answer', () => {
    it('say whether it holds a letter and whether it ends with it, accents and ligatures folded', () => {
        assert.equal(containsLetter('México', 'E'), true);
        assert.equal(containsLetter('Dinamarca', 'e'), false);
        assert.equal(containsLetter('cœur', 'e'), true);
        assert.equal(containsLetter('Ærø', 'a'), true);
        // Ñ is no n: a year is not a boy.
        assert.equal(containsLetter('año', 'N'), false);
        assert.equal(containsLetter('año', 'Ñ'), true);
        assert.equal(endsWithLetter('José', 'E'), true);
        assert.equal(endsWithLetter('Ciudad de México', 'o'), true);
        assert.equal(endsWithLetter('Estados Unidos', 's'), true);
        assert.equal(endsWithLetter('Juana', 'N'), false);
        assert.equal(endsWithLetter('ñu', 'u'), true);
        assert.equal(endsWithLetter('', 'a'), false);
        assert.equal(endsWithLetter('Mesa', ''), false);
    });

    it('count the letters of a word, as Literario asks', () => {
        assert.equal(letterCount('árbol'), 5);
        assert.equal(letterCount('cœur'), 5);
        assert.equal(letterCount("l'avion"), 6);
        assert.equal(letterCount('Nueva York'), 9);
        assert.equal(letterCount('mesa 45'), 4);
        assert.equal(letterCount(''), 0);
    });

    it('mark in Sin E what holds the forbidden letter, accents counted', () => {
        const clean = checkSheet({ name: 'Diana', animal: 'Dingo', fruit: 'Durazno', place: 'Dinamarca', thing: 'Disco' }, 'D', 'sin-e', 'e');
        assert.deepEqual(clean.map((row) => row.fault), ['', '', '', '', '']);
        // The letter comes first: a word that breaks both is told it is not of the letter.
        const held = checkSheet({ name: 'Desierto', animal: 'Dingo', fruit: 'Durazné', place: 'Perú', thing: '' }, 'D', 'sin-e', 'e');
        assert.deepEqual(held.map((row) => row.fault), ['forbidden', '', 'forbidden', 'not_letter', 'blank']);
        // The day the letter itself is E, the forbidden one is A.
        const that = checkSheet({ name: 'Elise', animal: 'Erizo', place: 'Estonia' }, 'E', 'sin-e', 'a');
        assert.deepEqual(that.map((row) => row.fault), ['', '', 'blank', 'forbidden', 'blank']);
        // Without the day's forbidden letter the sheet is only the classic's.
        // A word that holds E stands where no letter is forbidden that day.
        assert.deepEqual(checkSheet({ name: 'Pedro' }, 'P', 'sin-e').map((row) => row.fault), ['', 'blank', 'blank', 'blank', 'blank']);
    });

    it('mark in Al revés what does not end with the letter, wherever it begins', () => {
        const clean = checkSheet({ name: 'Juan', animal: 'León', fruit: 'Limón', place: 'Japón', thing: 'Botón' }, 'N', 'al-reves');
        assert.deepEqual(clean.map((row) => row.fault), ['', '', '', '', '']);
        const off = checkSheet({ name: 'Juana', animal: 'Nicolas', fruit: 'Limón', place: '', thing: 'Camión' }, 'N', 'al-reves');
        assert.deepEqual(off.map((row) => row.fault), ['not_end', 'not_end', '', 'blank', '']);
    });

    it('mark in Literario a word that is not of five letters, and what is not of the letter', () => {
        const clean = checkSheet({ hero: 'Alicia', verb: 'Amar', five: 'Árbol', tongue: 'Alemán', big: 'Avión' }, 'A', 'literario');
        assert.deepEqual(clean.map((row) => row.fault), ['', '', '', '', '']);
        const off = checkSheet({ hero: 'Zorro', verb: 'Amar', five: 'Ana', tongue: 'Alemán', big: 'Árbol' }, 'A', 'literario');
        assert.deepEqual(off.map((row) => row.fault), ['not_letter', '', 'not_five', '', '']);
        const five = (/** @type {Record<string, string>} */ answers, /** @type {string} */ letter) => checkSheet(answers, letter, 'literario')[2].fault;
        assert.equal(five({ five: 'Árboles' }, 'A'), 'not_five');
        assert.equal(five({ five: "l'avion" }, 'L'), 'not_five');
        assert.equal(five({ five: 'amigo' }, 'A'), '');
        // The word of five letters is the third line of the sheet.
        assert.equal(checkSheet({}, 'A', 'literario').map((row) => row.id).join(), 'hero,verb,five,tongue,big');
    });
});

describe('basta-rules: the sheet as code reads it, and the points', () => {
    it('marks what is blank, what does not begin with the letter, and what the sheet repeats', () => {
        const rows = checkSheet({ name: 'María', animal: 'Mono', fruit: 'Mango', place: 'México', thing: 'mesa' }, 'M');
        assert.deepEqual(rows.map((row) => row.fault), ['', '', '', '', '']);

        const again = checkSheet({ name: 'María', animal: 'Perro', fruit: 'Mango', place: '', thing: 'María' }, 'M');
        assert.deepEqual(again.map((row) => row.fault), ['', 'not_letter', '', 'blank', 'repeated']);

        const plurals = checkSheet({ name: 'Mía', animal: 'Monos', fruit: 'Mono', place: 'Madrid', thing: 'Miel' }, 'M');
        assert.equal(plurals[2].fault, 'repeated');

        assert.deepEqual(checkSheet(null, 'M').map((row) => row.fault), ['blank', 'blank', 'blank', 'blank', 'blank']);
    });

    it('scores as the paper game does: alone 10, with one other 5, with more 0', () => {
        assert.equal(pointsFor(0), 10);
        assert.equal(pointsFor(1), 5);
        assert.equal(pointsFor(2), 0);
        assert.equal(pointsFor(7), 0);
        assert.equal(FULL_SHEET, 50);
        assert.equal(BASTA.tableSize, 8);
    });

    it('gives points only to what Gulliver let stand, by what the table wrote', () => {
        const rows = checkSheet({ name: 'María', animal: 'Mono', fruit: 'Mango', place: 'Madrid', thing: 'Mesa' }, 'M');
        const verdicts = {
            maria: { ok: true },
            mono: { ok: true },
            mango: { ok: false, why: 'es una cosa, no una fruta' },
            madrid: { ok: true },
            mesa: { ok: true }
        };
        const table = { name: ['maria'], animal: ['maria'], fruit: [], place: ['madrid', 'madrid'], thing: ['maria'] };
        const scored = scoreSheet(rows, verdicts, table);
        assert.deepEqual(
            scored.map((row) => [row.valid, row.others, row.points]),
            [
                [true, 1, 5],
                [true, 0, 10],
                [false, 0, 0],
                [true, 2, 0],
                [true, 0, 10]
            ]
        );
        assert.equal(scored[2].why, 'es una cosa, no una fruta');
        assert.equal(totalOf(scored), 25);
    });

    it('never asks the verdict of a line the code settled', () => {
        const rows = checkSheet({ name: 'María', animal: 'Perro', fruit: 'Mono', place: 'Madrid', thing: '' }, 'M');
        const asked = [];
        const scored = scoreSheet(rows, new Proxy({}, { get: (_, key) => (asked.push(key), { ok: true, why: '' }) }), {});
        // María stands, Perro is not of the letter, and Mono does: only those two are his to read.
        assert.deepEqual(asked.sort(), ['madrid', 'maria', 'mono']);
        assert.equal(scored[4].fault, 'blank');
        assert.equal(scored[4].points, 0);
    });
});

describe('basta-gulliver: what he answers, read in the shapes a model gives', () => {
    it('reads his sheet as an object, fenced, as an array, wrapped, or with the answers named', () => {
        const full = { name: 'María', animal: 'Mono', fruit: 'Mango', place: 'México', thing: 'Mesa' };
        assert.deepEqual(parseSheet(JSON.stringify(full)), full);
        assert.deepEqual(parseSheet('```json\n' + JSON.stringify(full) + '\n```'), full);
        assert.deepEqual(parseSheet('Sure: {"name":"María","animal":"Mono","fruit":"Mango","place":"México","thing":"Mesa"} done'), full);
        assert.deepEqual(parseSheet('["María","Mono","Mango","México","Mesa"]'), full);
        assert.deepEqual(parseSheet(JSON.stringify({ answers: full })), full);
        assert.deepEqual(parseSheet(JSON.stringify({ name: { word: 'María' }, animal: 'Mono' })), { name: 'María', animal: 'Mono' });
        assert.deepEqual(parseSheet('{"name":42,"animal":"Mono"}'), { name: '42', animal: 'Mono' });
    });

    it('says so when his sheet cannot be read', () => {
        assert.equal(parseSheet('Lo siento, no puedo.'), null);
        assert.equal(parseSheet('{"name":"","animal":""}'), null);
        assert.equal(parseSheet('[true,false]'), null);
        assert.equal(parseSheet(''), null);
    });

    it('reads his verdicts as objects, booleans, numbers or words, fenced or bare', () => {
        const why = 'es una cosa, no un animal';
        assert.deepEqual(parseVerdicts('{"v":[{"ok":true},{"ok":false,"why":"es una cosa, no un animal"}]}', 2), [
            { ok: true, why: '' },
            { ok: false, why }
        ]);
        assert.deepEqual(parseVerdicts('```json\n[true, false]\n```', 2), [
            { ok: true, why: '' },
            { ok: false, why: '' }
        ]);
        assert.deepEqual(parseVerdicts('["sí", "no", "oui"]', 3), [
            { ok: true, why: '' },
            { ok: false, why: '' },
            { ok: true, why: '' }
        ]);
        assert.deepEqual(parseVerdicts('{"verdicts":[{"valid":true},{"valid":false,"reason":"no es un país"}]}', 2), [
            { ok: true, why: '' },
            { ok: false, why: 'no es un país' }
        ]);
        assert.deepEqual(parseVerdicts('[1, 0]', 2), [
            { ok: true, why: '' },
            { ok: false, why: '' }
        ]);
    });

    it('leaves a verdict unread as null, and gives nothing when none could be read', () => {
        assert.deepEqual(parseVerdicts('{"v":[{"ok":true}]}', 3), [{ ok: true, why: '' }, null, null]);
        assert.equal(parseVerdicts('{"v":[]}', 2), null);
        assert.equal(parseVerdicts('Nada de JSON', 2), null);
        assert.equal(readVerdict('maybe'), null);
        assert.equal(readVerdict({ points: 5 }), null);
        assert.equal(readVerdict(null), null);
    });

    it('reads the language apart from the category: a word he calls of another language does not stand', () => {
        assert.deepEqual(readVerdict({ lang: false, ok: true, why: 'es una palabra en inglés' }), { ok: false, why: 'es una palabra en inglés' });
        assert.deepEqual(readVerdict({ lang: false, ok: false, why: 'c’est un mot en anglais' }), { ok: false, why: 'c’est un mot en anglais' });
        assert.deepEqual(readVerdict({ lang: true, ok: false, why: 'es un día' }), { ok: false, why: 'es un día' });
        // A verdict without the language reads as it did.
        assert.deepEqual(readVerdict({ ok: true }), { ok: true, why: '' });
        assert.deepEqual(readVerdict({ idioma: false, vale: true }), { ok: false, why: '' });
    });

    it('reads a sheet of three lines, and one of the literary lines, in the shapes a model gives', () => {
        assert.deepEqual(parseSheet('{"name":"Luis","animal":"Lobo","thing":"Lápiz"}', 'relampago'), { name: 'Luis', animal: 'Lobo', thing: 'Lápiz' });
        assert.deepEqual(parseSheet('["Luis", "Lobo", "Lápiz"]', 'relampago'), { name: 'Luis', animal: 'Lobo', thing: 'Lápiz' });
        assert.deepEqual(parseSheet('{"hero":"Alicia","verb":"amar","five":"árbol","tongue":"alemán","big":"avión"}', 'literario'), {
            hero: 'Alicia',
            verb: 'amar',
            five: 'árbol',
            tongue: 'alemán',
            big: 'avión'
        });
        // A sheet of other lines has nothing to read in it.
        assert.equal(parseSheet('{"hero":"Alicia"}', 'classico'), null);
        assert.equal(parseSheet('{"name":"Luis"}', 'literario'), null);
        // A variant still to come reads as the classic.
        assert.deepEqual(parseSheet('["Luis"]', 'cadena'), { name: 'Luis' });
    });

    it('is told to play each variant by its own rule, and the classic as it has always been', () => {
        const classic = playPrompt('es', 'D');
        assert.equal(classic, 'Eres Gulliver, en oulipo.party, jugando Basta en español. Contesta como quien juega rápido: lo primero que se te viene a la cabeza en cada categoría, lo que escribiría cualquiera. Responde SOLO con JSON válido: {"name":"…","animal":"…","fruit":"…","place":"…","thing":"…"}. Una palabra o una expresión corta por categoría, en español, cada una empezando por la letra D. Solo JSON.');
        assert.equal(playPrompt('es', 'D', 'classico'), classic);

        const fast = playPrompt('es', 'L', 'relampago');
        assert.ok(fast.includes('{"name":"…","animal":"…","thing":"…"}') && fast.includes('Las categorías, en este orden: nombre, animal, cosa.') && fast.includes('empezando por la letra L.'));

        const lean = playPrompt('es', 'D', 'sin-e', 'e');
        assert.ok(lean.includes('empezando por la letra D y sin que aparezca ninguna letra e en ninguna respuesta.'), lean.slice(-120));

        const backwards = playPrompt('es', 'N', 'al-reves');
        assert.ok(backwards.includes('cada una terminando con la letra N, por la que empiece no importa.'), backwards.slice(-120));

        const literary = playPrompt('fr', 'V', 'literario');
        assert.ok(literary.includes('{"hero":"…","verb":"…","five":"…","tongue":"…","big":"…"}'), literary);
        assert.ok(literary.includes('Les catégories, dans cet ordre : personnage d’un livre, verbe, mot de cinq lettres, langue, quelque chose qui ne tient pas dans une valise.'), literary);
        assert.ok(playPrompt('en', 'D', 'sin-e', 'e').includes('holding no letter e anywhere.'));
    });

    it('is told to referee a sheet by its lines: the classic as before, Literario by its own, and never both', () => {
        const classic = refereePrompt('es', 'classico');
        assert.ok(classic.system.startsWith('Eres Gulliver, el árbitro de Basta en oulipo.party: un viajero que ha conocido animales, mercados, países, ciudades y objetos de muchas partes. Recibes la letra del día'));
        assert.ok(classic.system.includes('un nombre es un nombre de pila de persona, de cualquier origen; un animal es uno real; una fruta o verdura es una planta o lo que da, para comer; un país o ciudad es uno real, con su nombre en español o con el propio; una cosa es cualquier objeto o artículo, de marca o no. Antes de nada, la respuesta tiene que ser una palabra en español'));
        assert.ok(!classic.system.includes('un personaje'));
        assert.equal(classic.user('D', [{ id: 'name', word: 'Diana' }, { id: 'thing', word: 'Mesa' }]), 'Letra: D\n1. Nombre: Diana\n2. Cosa: Mesa\nIdioma de la hoja: español. Una respuesta que no esté en español no vale.\n\nSolo JSON:');

        // Relámpago asks of three lines, and says nothing of the two it has not.
        const fast = refereePrompt('es', 'relampago');
        assert.ok(fast.system.includes('un nombre es un nombre de pila de persona, de cualquier origen; un animal es uno real; una cosa es cualquier objeto o artículo, de marca o no. Antes de nada'));
        assert.ok(!fast.system.includes('fruta o verdura'));

        const literary = refereePrompt('es', 'literario');
        assert.ok(literary.system.includes('un personaje es alguien de quien habla un libro o un cuento, de cualquier libro, y vale con su nombre propio aunque el libro sea extranjero; un verbo está en infinitivo, como correr o dormir; una palabra de cinco letras es una palabra real de la lengua, una sola palabra; un idioma es una lengua que se habla, con su nombre en español o con el propio; algo que no cabe en una maleta es cualquier cosa demasiado grande para una maleta de viaje. Antes de nada'));
        assert.ok(literary.system.includes('Un personaje vale con su nombre propio, venga su libro del idioma que venga.'));
        assert.ok(!literary.system.includes('fruta o verdura'));
        assert.equal(literary.user('A', [{ id: 'hero', word: 'Alicia' }]), 'Letra: A\n1. Personaje de un libro: Alicia\nIdioma de la hoja: español. Una respuesta que no esté en español no vale.\n\nSolo JSON:');

        // Sin E and Al revés keep the classic's lines: their rule is the code's.
        assert.equal(refereePrompt('es', 'sin-e').system, classic.system);
        assert.equal(refereePrompt('es', 'al-reves').system, classic.system);
        assert.ok(refereePrompt('fr', 'literario').system.includes(' ; '));
    });

    it('keeps a reason to one line, without its quotes', () => {
        assert.equal(cleanWhy('  "es una cosa,\nno un animal" '), 'es una cosa, no un animal');
        assert.equal(cleanWhy('```json {"ok":false}```'), '');
        assert.equal(cleanWhy('x'.repeat(200)).length, 90);
        assert.equal(cleanWhy(5), '');
    });
});

describe('basta: the day of Gulliver', () => {
    it('writes his sheet once for a day and a language, and never again', async () => {
        const db = new SqliteD1();
        const letter = dailyLetter(DAY, 'en');
        const ai = fakeAi([JSON.stringify(sheetWords(letter))]);

        const first = await ensureBastaDay(db, ai, DAY, 'en');
        const again = await ensureBastaDay(db, ai, DAY, 'en');

        assert.equal(ai.calls.length, 1);
        assert.equal(ai.calls[0].model, SAPPHO_MODEL);
        assert.ok(String(ai.calls[0].input.messages[0].content).includes(`letter ${letter}`));
        assert.equal(String(first.letter), letter);
        assert.equal(String(again.id), String(first.id));
        assert.deepEqual(JSON.parse(String(first.answers)), sheetWords(letter));
    });

    it('has him write it again when part of his sheet does not follow the letter, and keeps what does', async () => {
        const db = new SqliteD1();
        const day = '2026-12-12';
        const letter = dailyLetter(day, 'en');
        const ai = fakeAi([JSON.stringify({ ...sheetWords(letter), animal: elsewhere(letter) }), JSON.stringify(sheetWords(letter))]);
        const written = await ensureBastaDay(db, ai, day, 'en');
        assert.equal(ai.calls.length, 2);
        assert.deepEqual(JSON.parse(String(written.answers)), sheetWords(letter));

        const other = '2026-12-13';
        const otherLetter = dailyLetter(other, 'en');
        const stubborn = fakeAi([
            JSON.stringify({ ...sheetWords(otherLetter), animal: elsewhere(otherLetter), thing: elsewhere(otherLetter) }),
            JSON.stringify({ ...sheetWords(otherLetter), animal: elsewhere(otherLetter), thing: elsewhere(otherLetter), fruit: '' })
        ]);
        const kept = await ensureBastaDay(db, stubborn, other, 'en');
        assert.equal(stubborn.calls.length, 2);
        const sheet = JSON.parse(String(kept.answers));
        assert.equal(sheet.animal, '');
        assert.equal(sheet.thing, '');
        assert.equal(sheet.name, sheetWords(otherLetter).name);
    });

    it('gives up only when nothing he writes follows the letter', async () => {
        const db = new SqliteD1();
        const letter = dailyLetter('2026-12-14', 'en');
        const ai = fakeAi([JSON.stringify({ name: elsewhere(letter) }), JSON.stringify({ name: elsewhere(letter) })]);
        await assert.rejects(ensureBastaDay(db, ai, '2026-12-14', 'en'), (/** @type {{ code: string }} */ error) => error.code === 'sheet_failed');
        assert.equal(await readBastaDay(db, '2026-12-14', 'en'), null);
    });

    it('writes a sheet of each variant once, under the letter of its own day', async () => {
        const db = new SqliteD1();
        for (const { id } of LIVE_VARIANTS) {
            // Al revés is tried on a day of A, with words of the language.
            const day = id === 'al-reves' ? dayOfLetter('es', id, 'A') : DAY;
            const letter = dailyLetter(day, 'es', id);
            const words = id === 'al-reves' ? { name: 'Ana', animal: 'Pantera', fruit: 'Manzana', place: 'España', thing: 'Mesa' } : sheetFor(id, letter);
            const ai = fakeAi([JSON.stringify(words)]);

            const first = await ensureBastaDay(db, ai, day, 'es', id);
            const again = await ensureBastaDay(db, ai, day, 'es', id);

            assert.equal(ai.calls.length, 1, id);
            assert.equal(String(first.variant), id);
            assert.equal(String(first.letter), letter);
            assert.equal(String(again.id), String(first.id));
            assert.deepEqual(JSON.parse(String(first.answers)), words);
        }
        assert.equal(db.rows('SELECT id FROM basta_days').length, LIVE_VARIANTS.length);
        // The classic keeps the row and the letter it always had.
        assert.equal(String((await readBastaDay(db, DAY, 'es', 'classico')).letter), dailyLetter(DAY, 'es'));
    });

    it('has him think before he writes where a letter is left out or must come last, and write quickly elsewhere', async () => {
        const db = new SqliteD1();
        for (const { id } of LIVE_VARIANTS) {
            const thought = id === 'al-reves' || id === 'sin-e';
            const day = id === 'al-reves' ? dayOfLetter('es', id, 'O') : DAY;
            const ai = fakeAi([JSON.stringify(sheetFor(id, dailyLetter(day, 'es', id)))]);

            await ensureBastaDay(db, ai, day, 'es', id);

            assert.equal(ai.calls.length, 1, id);
            assert.equal(ai.calls[0].model, thought ? THINKING_MODEL : SAPPHO_MODEL, id);
            assert.equal(ai.calls[0].input.reasoning_effort, thought ? 'low' : undefined, id);
            // The referee reads as he always did.
            assert.equal(refereePrompt('es', id).system.length > 0, true);
        }
    });

    it('drops of his sheet what breaks the rule of its variant, and has him write it once more', async () => {
        const db = new SqliteD1();
        // Sin E, on a day of D: the first sheet holds an E twice.
        const day = dayOfLetter('es', 'sin-e', 'D');
        const clean = sheetFor('sin-e', 'D');
        const ai = fakeAi([JSON.stringify({ ...clean, name: 'Daniel', fruit: 'Durazne' }), JSON.stringify(clean)]);
        const written = await ensureBastaDay(db, ai, day, 'es', 'sin-e');
        assert.equal(ai.calls.length, 2);
        assert.deepEqual(JSON.parse(String(written.answers)), clean);

        // Twice broken the same way: those lines stay empty, and the better of the two writings is kept.
        const later = dayOfLetter('es', 'sin-e', 'D', dateOf(numberOf(day) + 1));
        const stubborn = fakeAi([
            JSON.stringify({ ...clean, name: 'Daniel' }),
            JSON.stringify({ ...clean, name: 'Daniel', fruit: 'Dfe' })
        ]);
        const kept = await ensureBastaDay(db, stubborn, later, 'es', 'sin-e');
        assert.equal(stubborn.calls.length, 2);
        const sheet = JSON.parse(String(kept.answers));
        assert.equal(sheet.name, '');
        assert.equal(sheet.fruit, clean.fruit);
        assert.equal(sheet.animal, clean.animal);

        // Literario: four letters where five are asked.
        const lit = sheetFor('literario', 'A');
        const short = await ensureBastaDay(db, fakeAi([JSON.stringify({ ...lit, five: 'Casa' }), JSON.stringify(lit)]), dayOfLetter('es', 'literario', 'A'), 'es', 'literario');
        assert.deepEqual(JSON.parse(String(short.answers)), lit);

        // Al revés: a word that begins with the letter but does not end with it.
        const end = sheetFor('al-reves', 'E');
        const back = await ensureBastaDay(db, fakeAi([JSON.stringify({ ...end, animal: 'East' }), JSON.stringify(end)]), dayOfLetter('en', 'al-reves', 'E'), 'en', 'al-reves');
        assert.deepEqual(JSON.parse(String(back.answers)), end);
    });

    it('is a page begun again when a tile of the wall leads to another variant, so that it keeps nothing of the one before', () => {
        // No test draws a page; this reads the two files, as the guard of the one door into Gulliver's sheet does.
        const page = readFileSync(new URL('../src/routes/basta/[[variante]]/+page.svelte', import.meta.url), 'utf8');
        assert.match(page, /\{#key [^}]*data\.variant[^}]*\}/, 'the page is not keyed on the variant');
        assert.match(page, /<BastaRound \{data\} \/>/, 'the page no longer begins the round with what the loader gave');
        const round = readFileSync(new URL('../src/lib/components/BastaRound.svelte', import.meta.url), 'utf8');
        assert.match(round, /namedVariant\(initial\.variant\)/, 'the round no longer takes its variant from the loader');
        assert.match(round, /variant: data\.variant,/, 'the loader’s variant is not what the round keeps');
    });

    it('keeps the letter behind a question mark until Start is pressed, with Start on the line of the letter', () => {
        // No test draws a page; this reads the round, as the test before does.
        const round = readFileSync(new URL('../src/lib/components/BastaRound.svelte', import.meta.url), 'utf8');
        assert.match(round, /\{shown \? letter : '\?'\}/, 'the tile shows the letter before Start');
        assert.match(round, /letter=\{shown \? letter : ''\}/, 'the sheet is given the letter before Start: its lines would say it');
        assert.match(round, /letter: shown \? letter : '\?'/, "a variant's rule names the letter before Start");
        const start = round.slice(round.indexOf('function start()'), round.indexOf('/** Send the closed sheet'));
        assert.match(start, /shown = true;/, 'Start does not show the letter');
        const again = round.slice(round.indexOf('async function playAgain()'), round.indexOf('/** Back from a round played again'));
        assert.match(again, /shown = false;/, 'a round played again shows its new letter before Start');
        const banner = round.slice(round.indexOf('<div class="basta-banner">'), round.indexOf('<BastaSheet'));
        assert.match(banner, /class="btn-primary basta-start" onclick=\{start\}/, 'Start is not on the line of the letter');
        assert.equal(round.split('$t(\'basta.start\')').length - 1, 1, 'Start stands in more than one place');
    });

    it('is Stop in English by its name in every sentence, and its button says in each language what it does', () => {
        // The user's words of 2026-12-26: «si, cambiamoslo a Stop», and «el boton Basta debe de ser i18n … stop the clock».
        const words = Object.fromEntries(['en', 'es', 'fr'].map((one) => [one, JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${one}.json`, import.meta.url), 'utf8'))]));
        assert.equal(words.en['hub.basta_title'], 'Stop');
        assert.deepEqual(
            Object.entries(words.en)
                .filter(([, value]) => /\bBasta\b/.test(String(value)))
                .map(([key]) => key),
            [],
            'a sentence in English still says Basta'
        );
        // The button is each language's own, and both rules that speak of it quote it as the button says it.
        assert.deepEqual(
            ['en', 'es', 'fr'].map((one) => words[one]['basta.stop']),
            ['Stop the clock', '¡Basta!', 'Arrête le chronomètre']
        );
        for (const one of ['en', 'es', 'fr']) {
            for (const key of ['basta.rule_2', 'basta.room_rule_2']) assert.ok(words[one][key].includes(words[one]['basta.stop']), `${one} · ${key} does not quote the button`);
        }
        const round = readFileSync(new URL('../src/lib/components/BastaRound.svelte', import.meta.url), 'utf8');
        assert.doesNotMatch(round, /oulipo\.party · Basta/, 'the page writes the name of the game by hand');
    });

    it('refuses a variant that does not exist or is still to come, before anything is written', async () => {
        const db = new SqliteD1();
        const ai = fakeAi([]);
        for (const variant of ['cadena', 'casa', 'nope', 7, {}]) {
            await assert.rejects(ensureBastaDay(db, ai, DAY, 'en', /** @type {string} */ (variant)), (/** @type {{ code: string }} */ error) => error.code === 'bad_variant');
        }
        assert.equal(ai.calls.length, 0);
        assert.equal(await readBastaDay(db, DAY, 'en'), null);
    });

    it('has no sheet without an engine', async () => {
        const db = new SqliteD1();
        await assert.rejects(ensureBastaDay(db, null, '2026-12-15', 'en'), (/** @type {{ code: string }} */ error) => error.code === 'no_engine');
    });

    it('hands his sheet of the day to nobody before a round closes: the only way in is the one that closes a round', () => {
        // The room has its ways in, and its own sheet of his, shown with its table (tests/basta-room.test.js).
        // A round played again is opened by its own route, which answers with a letter and never a sheet (the block of rounds played again).
        assert.deepEqual(readdirSync(new URL('../src/routes/api/basta', import.meta.url)).sort(), ['again', 'room', 'submit']);
        assert.deepEqual(readdirSync(new URL('../src/routes/api/basta/room', import.meta.url)).sort(), ['close', 'host', 'join', 'kick', 'leave', 'open', 'start', 'state']);
    });
});

describe('basta: a round', () => {
    it('is refereed, scored against Gulliver, and given back with his words', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const letter = dailyLetter(DAY, 'es');
        const his = { name: `${letter}aría`, animal: `${letter}osca`, fruit: `${letter}ango`, place: `${letter}éxico`, thing: `${letter}esa` };
        const ai = fakeAi([
            JSON.stringify(his),
            JSON.stringify({ v: [{ ok: true }, { ok: true }, { ok: true }, { ok: false, why: 'es una mesa, no un país' }] })
        ]);
        const answers = {
            name: `${letter}aría`,
            animal: `${letter}ono`,
            fruit: `${letter}angos`,
            place: `${letter}esa`,
            thing: elsewhere(letter)
        };

        const entry = await submitBasta(db, ai, { userId: 'alice', locale: 'es', day: DAY, answers, seconds: 23.6 });

        assert.equal(ai.calls.length, 2);
        assert.equal(entry.letter, letter);
        assert.equal(entry.seconds, 24);
        assert.equal(entry.table, 1);
        assert.deepEqual(
            entry.rows.map((row) => [row.valid, row.others, row.points]),
            [
                [true, 1, 5],
                [true, 0, 10],
                [true, 1, 5],
                [false, 0, 0],
                [false, 0, 0]
            ]
        );
        assert.equal(entry.score, 20);
        assert.equal(entry.rows[3].why, 'es una mesa, no un país');
        assert.equal(entry.rows[4].fault, 'not_letter');
        assert.deepEqual(
            entry.rows.map((row) => row.gulliver),
            CATEGORIES.map(({ id }) => his[/** @type {'name'} */ (id)])
        );

        // Only what the code could not settle went to him, each with its category.
        const asked = String(ai.calls[1].input.messages[1].content);
        for (const id of ['name', 'animal', 'fruit', 'place']) assert.ok(asked.includes(answers[/** @type {'name'} */ (id)]));
        assert.ok(!asked.includes(elsewhere(letter)));
        assert.equal(ai.calls[1].input.temperature, 0);

        assert.deepEqual(await bastaStatus(db, 'alice', DAY, 'es'), { score: 20 });
        assert.equal(await bastaStatus(db, 'alice', DAY, 'en'), null);
    });

    it('is stored as the page reads it, Gulliver’s words and all', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const letter = addDay(db, 'en');
        const entry = await submitBasta(db, fakeAi([allStand(5)]), {
            userId: 'alice',
            locale: 'en',
            day: DAY,
            answers: { name: `${letter}ill`, animal: `${letter}ox`, fruit: `${letter}ruit`, place: `${letter}and`, thing: `${letter}hing` }
        });
        const read = await readBastaEntry(db, 'alice', DAY, 'en');
        assert.equal(read?.id, entry.id);
        // Alone with Gulliver: three lines of their own, two he wrote too.
        assert.equal(read?.score, 40);
        assert.equal(read?.rows[0].gulliver, `${letter}ame`);
    });

    it('stops a word of another language, though he finds it of its category', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const letter = addDay(db, 'en');
        const ai = fakeAi([
            JSON.stringify({ v: [{ lang: true, ok: true }, { lang: false, ok: true, why: 'it is a word of Spanish' }, { lang: true, ok: true }, { lang: true, ok: true }, { lang: true, ok: true }] })
        ]);
        const entry = await submitBasta(db, ai, {
            userId: 'alice',
            locale: 'en',
            day: DAY,
            answers: { name: `${letter}ill`, animal: `${letter}esk`, fruit: `${letter}ruit`, place: `${letter}and`, thing: `${letter}hing` }
        });
        // The code had nothing to say of it: it begins with the letter. He did.
        assert.equal(entry.rows[1].fault, '');
        assert.equal(entry.rows[1].valid, false);
        assert.equal(entry.rows[1].why, 'it is a word of Spanish');
        assert.equal(entry.rows[1].points, 0);
        assert.equal(entry.score, entry.rows.reduce((sum, row) => sum + row.points, 0));
    });

    it('cannot be closed twice in a day and a language', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        addDay(db, 'en');
        const send = () => submitBasta(db, fakeAi([]), { userId: 'alice', locale: 'en', day: DAY, answers: {} });
        await send();
        await assert.rejects(send(), (/** @type {{ code: string, status: number }} */ error) => error.code === 'already_played' && error.status === 409);
    });

    it('asks Gulliver nothing when the code settled the whole sheet', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const letter = addDay(db, 'en');
        const ai = fakeAi([]);
        const entry = await submitBasta(db, ai, {
            userId: 'alice',
            locale: 'en',
            day: DAY,
            answers: { animal: elsewhere(letter), thing: elsewhere(letter) }
        });
        assert.equal(ai.calls.length, 0);
        assert.equal(entry.score, 0);
        assert.deepEqual(entry.rows.map((row) => row.fault), ['blank', 'not_letter', 'blank', 'blank', 'not_letter']);
    });

    it('is one round a day for each variant, asked for by its id or by its address', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        for (const { id } of LIVE_VARIANTS) addDay(db, 'en', dailyLetter(DAY, 'en', id), sheetFor(id, dailyLetter(DAY, 'en', id)), id);
        /** @param {string | undefined} [variant] */
        const play = (variant) => submitBasta(db, fakeAi([]), { userId: 'alice', locale: 'en', day: DAY, variant, answers: {} });

        assert.equal((await play(undefined)).variant, 'classico');
        assert.equal((await play('relampago')).variant, 'relampago');
        assert.equal((await play('/basta/al-reves')).variant, 'al-reves');
        await assert.rejects(play(), (/** @type {{ code: string, status: number }} */ error) => error.code === 'already_played' && error.status === 409);
        await assert.rejects(play('relampago'), (/** @type {{ code: string }} */ error) => error.code === 'already_played');
        for (const variant of ['cadena', 'nope']) {
            await assert.rejects(play(variant), (/** @type {{ code: string, status: number }} */ error) => error.code === 'bad_variant' && error.status === 400);
        }

        assert.deepEqual(await bastaDayStatus(db, 'alice', DAY, 'en'), { classico: { score: 0 }, relampago: { score: 0 }, 'al-reves': { score: 0 } });
        assert.deepEqual(await bastaDayStatus(db, 'nobody', DAY, 'en'), {});
        assert.deepEqual(await bastaStatus(db, 'alice', DAY, 'en', 'relampago'), { score: 0 });
        assert.equal(await bastaStatus(db, 'alice', DAY, 'en', 'sin-e'), null);
    });

    it('settles by code what breaks the rule of a variant, and asks Gulliver only for the rest', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        // Sin E, on a day of D: what holds an E does not reach him, nor what begins with another letter.
        const ai = fakeAi([JSON.stringify(sheetFor('sin-e', 'D')), JSON.stringify({ v: [{ ok: true }, { ok: false, why: 'es un postre, no una fruta' }] })]);
        const sin = await submitBasta(db, ai, {
            userId: 'alice',
            locale: 'es',
            day: dayOfLetter('es', 'sin-e', 'D'),
            variant: 'sin-e',
            answers: { name: 'Diana', animal: 'Delfín', fruit: 'Durazno', place: 'Perú', thing: '' }
        });
        assert.equal(sin.variant, 'sin-e');
        assert.equal(sin.forbidden, 'e');
        assert.deepEqual(
            sin.rows.map((row) => row.fault),
            ['', 'forbidden', '', 'not_letter', 'blank']
        );
        const asked = String(ai.calls[1].input.messages[1].content);
        assert.ok(asked.includes('Diana') && asked.includes('Durazno'));
        assert.ok(!asked.includes('Delfín') && !asked.includes('Perú'));
        assert.equal(sin.score, 10);

        // Al revés, on a day of A: the words end with it, wherever they begin.
        const turned = fakeAi([
            JSON.stringify({ name: 'Ana', animal: 'Pantera', fruit: 'Manzana', place: 'España', thing: 'Mesa' }),
            JSON.stringify({ v: [{ ok: true }, { ok: true }, { ok: false, why: 'es un animal, no una fruta' }] })
        ]);
        const back = await submitBasta(db, turned, {
            userId: 'alice',
            locale: 'es',
            day: dayOfLetter('es', 'al-reves', 'A'),
            variant: 'al-reves',
            answers: { name: 'Juana', animal: 'Pantera', fruit: 'Rata', place: '', thing: 'Camión' }
        });
        assert.equal(back.forbidden, '');
        assert.deepEqual(
            back.rows.map((row) => row.fault),
            ['', '', '', 'blank', 'not_end']
        );
        const askedBack = String(turned.calls[1].input.messages[1].content);
        assert.ok(askedBack.includes('Juana') && !askedBack.includes('Camión'));
        assert.deepEqual(
            back.rows.map((row) => row.points),
            [10, 5, 0, 0, 0]
        );
        assert.equal(back.score, 15);

        // Literario, on a day of A: five letters where five are asked.
        const wordy = fakeAi([JSON.stringify(sheetFor('literario', 'A')), JSON.stringify({ v: [{ ok: true }, { ok: true }, { ok: true }] })]);
        const lit = await submitBasta(db, wordy, {
            userId: 'alice',
            locale: 'es',
            day: dayOfLetter('es', 'literario', 'A'),
            variant: 'literario',
            answers: { hero: 'Zorro', verb: 'Andar', five: 'Ana', tongue: 'Alemán', big: 'Avión' }
        });
        assert.deepEqual(
            lit.rows.map((row) => [row.id, row.fault]),
            [
                ['hero', 'not_letter'],
                ['verb', ''],
                ['five', 'not_five'],
                ['tongue', ''],
                ['big', '']
            ]
        );
        assert.deepEqual(
            lit.rows.map((row) => row.points),
            [0, 10, 0, 5, 10]
        );
        assert.equal(lit.score, 25);
        assert.ok(String(wordy.calls[1].input.messages[0].content).includes('libro'));
    });

    it('gives Relámpago its three lines and thirty seconds', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const letter = dailyLetter(DAY, 'en', 'relampago');
        const entry = await submitBasta(db, fakeAi([JSON.stringify(sheetFor('relampago', letter)), allStand(3)]), {
            userId: 'alice',
            locale: 'en',
            day: DAY,
            variant: 'relampago',
            answers: { name: `${letter}ill`, animal: `${letter}ox`, thing: `${letter}one`, fruit: `${letter}ruit` },
            seconds: 95
        });
        assert.deepEqual(
            entry.rows.map((row) => row.id),
            ['name', 'animal', 'thing']
        );
        assert.equal(entry.seconds, 30);
        assert.equal(fullSheet(namedVariant('relampago')), 30);
        assert.equal(entry.score, 30);
    });

    it('stores nothing when his verdicts do not come, in any shape', async () => {
        for (const answers of [new Error('the model is away'), '', 'Lo siento', JSON.stringify({ v: [{ ok: true }] }), JSON.stringify({ v: [{ ok: true }, 'maybe'] })]) {
            const db = new SqliteD1();
            addUser(db, 'alice');
            const letter = addDay(db, 'en');
            const hopeful = { name: `${letter}ill`, animal: `${letter}ox` };
            await assert.rejects(
                submitBasta(db, fakeAi([answers]), { userId: 'alice', locale: 'en', day: DAY, answers: hopeful }),
                (/** @type {{ code: string, status: number }} */ error) => error.code === 'referee_failed' && error.status === 503,
                `with the answer ${String(answers).slice(0, 30)}`
            );
            assert.equal(await readBastaEntry(db, 'alice', DAY, 'en'), null);
        }
    });

    it('wants answers, in the shape of a sheet', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        addDay(db, 'en');
        for (const answers of [undefined, null, 'Mango', ['Mango']]) {
            await assert.rejects(
                submitBasta(db, fakeAi([]), { userId: 'alice', locale: 'en', day: DAY, answers }),
                (/** @type {{ code: string }} */ error) => error.code === 'answers_missing'
            );
        }
        await assert.rejects(submitBasta(db, fakeAi([]), { userId: 'alice', locale: 'pt', day: DAY, answers: {} }), (/** @type {{ code: string }} */ error) =>
            error.code === 'bad_locale'
        );
    });
});

describe('basta: the table', () => {
    /** Eight members close a round before the one under test. The oldest writes her own words; the seven after share theirs. @param {ReturnType<typeof SqliteD1>} db @param {string} letter */
    async function seatEight(db, letter) {
        const common = { animal: `${letter}ared`, fruit: `${letter}usty` };
        const odd = { animal: `${letter}lder`, fruit: `${letter}ellow` };
        for (let i = 0; i < 8; i++) {
            addUser(db, `mate-${i}`);
            await submitBasta(db, fakeAi(i === 0 ? [JSON.stringify(sheetWords(letter)), allStand(5)] : [allStand(5)]), {
                userId: `mate-${i}`,
                locale: 'en',
                day: DAY,
                answers: i === 0 ? odd : common
            });
        }
        return { common, odd };
    }

    it('is Gulliver and the last seven who closed a round: the eighth back is not at it', async () => {
        const db = new SqliteD1();
        const letter = dailyLetter(DAY, 'en');
        const { common, odd } = await seatEight(db, letter);
        addUser(db, 'late');

        const entry = await submitBasta(db, fakeAi([allStand(2)]), { userId: 'late', locale: 'en', day: DAY, answers: { animal: odd.animal, fruit: common.fruit } });

        assert.equal(entry.table, 8);
        assert.equal(entry.rows[1].others, 0, 'the oldest is no longer at the table');
        assert.equal(entry.rows[1].points, 10);
        assert.equal(entry.rows[2].others, 7);
        assert.equal(entry.rows[2].points, 0);
        // Gulliver wrote neither.
        assert.equal(entry.rows[1].gulliver, `${letter}imal`);
    });

    it('counts at the table only the answers that stood', async () => {
        const db = new SqliteD1();
        const letter = dailyLetter(DAY, 'en');
        addUser(db, 'first');
        await submitBasta(db, fakeAi([JSON.stringify(sheetWords(letter)), JSON.stringify({ v: [{ ok: false, why: 'no es una fruta' }] })]), {
            userId: 'first',
            locale: 'en',
            day: DAY,
            answers: { fruit: `${letter}ared` }
        });
        addUser(db, 'second');
        const entry = await submitBasta(db, fakeAi([allStand(1)]), { userId: 'second', locale: 'en', day: DAY, answers: { fruit: `${letter}ared` } });
        assert.equal(entry.rows[2].others, 0);
        assert.equal(entry.rows[2].points, 10);
    });
    it('keeps the variants apart: who played the classic is not at the table of another', async () => {
        const db = new SqliteD1();
        const letter = dailyLetter(DAY, 'en');
        await seatEight(db, letter);
        addUser(db, 'late');
        const flash = dailyLetter(DAY, 'en', 'relampago');

        const quick = await submitBasta(db, fakeAi([JSON.stringify(sheetFor('relampago', flash)), allStand(1)]), {
            userId: 'late',
            locale: 'en',
            day: DAY,
            variant: 'relampago',
            answers: { animal: `${flash}ared` }
        });

        assert.equal(quick.table, 1, 'Gulliver alone');
        assert.equal(quick.rows[1].others, 0);
        assert.equal(quick.rows[1].points, 10);
    });

});

// ── Rounds played again ────────────────────────────────────────────────

describe('basta: rounds played again', () => {
    /** The day's round of `variant`, closed with an empty sheet. @param {ReturnType<typeof SqliteD1>} db @param {string} userId @param {string} [variant] */
    const playDay = (db, userId, variant = 'classico') => submitBasta(db, fakeAi([]), { userId, locale: 'en', day: DAY, variant, answers: {} });
    /** The rows of a question. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
    const rowsOf = (db, sql, ...args) => db.rows(sql, ...args);
    /** How many rows a question finds. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
    const count = (db, sql, ...args) => Number(rowsOf(db, sql, ...args)[0]?.n ?? 0);
    /** A member's rounds played again, by number. @param {ReturnType<typeof SqliteD1>} db @param {string} userId */
    const numbers = (db, userId) => rowsOf(db, 'SELECT replay FROM basta_replays WHERE user_id = ? ORDER BY replay', userId).map((row) => Number(row.replay));
    const refused = (/** @type {string} */ code, /** @type {number} */ status) => (/** @type {{ code: string, status: number }} */ error) => error.code === code && error.status === status;

    it('come only after the day’s round of that variant, and ask Gulliver nothing before', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        addDay(db, 'en');
        const ai = fakeAi([]);
        await assert.rejects(prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY }), refused('first_round_first', 409));
        // Another variant is another round: having played the classic is not having played Literario.
        await playDay(db, 'alice');
        await assert.rejects(prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY, variant: 'literario' }), refused('first_round_first', 409));
        assert.equal(ai.calls.length, 0);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM basta_replays'), 0);
    });

    it('draw another letter for the player, have Gulliver write a sheet under it, and hand out the letter alone', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const dayLetter = addDay(db, 'en');
        const day = await playDay(db, 'alice');
        const drawn = replayLetter(DAY, 'en', 'alice:2', [dayLetter]);
        const ai = fakeAi([JSON.stringify(sheetWords(drawn))]);

        const round = await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY });

        assert.deepEqual({ ...round }, { variant: 'classico', replay: 2, letter: drawn, forbidden: '', seconds: BASTA.seconds });
        assert.notEqual(round.letter, dayLetter);
        assert.ok(ALPHABETS.en.includes(round.letter));
        assert.equal(ai.calls.length, 1, 'one call: his sheet');
        assert.ok(String(ai.calls[0].input.messages.at(-1).content).includes(drawn), 'asked under that letter');
        // His sheet stays in the table: the page is given the letter, never his words.
        const stored = rowsOf(db, 'SELECT * FROM basta_replays')[0];
        assert.equal(stored.user_id, 'alice');
        assert.equal(Number(stored.replay), 2);
        assert.equal(stored.letter, drawn);
        assert.deepEqual(JSON.parse(stored.answers), sheetWords(drawn));
        assert.equal(stored.sent_at, null);
        assert.equal(Number(stored.score), 0);
        assert.ok(!('answers' in round));
        // The day's round stands as it was.
        assert.equal((await readBastaEntry(db, 'alice', DAY, 'en'))?.id, day.id);
    });

    it('asks Gulliver for the sheet once, however many asks arrive together', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const dayLetter = addDay(db, 'en');
        await playDay(db, 'alice');
        const drawn = replayLetter(DAY, 'en', 'alice:2', [dayLetter]);
        const ai = fakeAi([JSON.stringify(sheetWords(drawn))]);
        const [mine, yours] = await Promise.all([1, 2].map(() => prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY })));
        assert.equal(ai.calls.length, 1, 'one sheet written');
        assert.deepEqual({ ...mine }, { ...yours }, 'and both pages are given the round');
        assert.equal(db.rows('SELECT COUNT(*) AS n FROM basta_replays')[0].n, 1);
    });

    it('is returned as it stands while left open, and nothing is written twice', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const dayLetter = addDay(db, 'en');
        await playDay(db, 'alice');
        const ai = fakeAi([JSON.stringify(sheetWords(replayLetter(DAY, 'en', 'alice:2', [dayLetter])))]);

        const first = await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY });
        const again = await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY });

        assert.deepEqual({ ...again }, { ...first });
        assert.equal(ai.calls.length, 1);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM basta_replays'), 1);
    });

    it('is refereed when its sheet closes, scored against Gulliver alone and kept under its number — the day’s round, the board and the wall do not move', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        addUser(db, 'bob');
        const dayLetter = addDay(db, 'en');
        const day = await submitBasta(db, fakeAi([allStand(5)]), { userId: 'alice', locale: 'en', day: DAY, answers: { name: `${dayLetter}ill` }, seconds: 12 });
        const bob = await submitBasta(db, fakeAi([allStand(5)]), { userId: 'bob', locale: 'en', day: DAY, answers: { name: `${dayLetter}ox`, animal: `${dayLetter}ear` }, seconds: 30 });
        const drawn = replayLetter(DAY, 'en', 'alice:2', [dayLetter]);
        const his = sheetWords(drawn);
        const ai = fakeAi([JSON.stringify(his), JSON.stringify({ v: [{ ok: true }, { ok: true }, { ok: false, why: 'es un lugar, no un país' }] })]);
        await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY });

        const entry = await submitBastaReplay(db, ai, {
            userId: 'alice',
            locale: 'en',
            day: DAY,
            replay: 2,
            answers: { name: his.name, animal: `${drawn}ono`, fruit: elsewhere(drawn), place: `${drawn}esa` },
            seconds: 8
        });

        assert.equal(entry.replay, 2);
        assert.equal(entry.letter, drawn);
        assert.equal(entry.seconds, 8);
        // Gulliver alone at the table: a word he wrote too is shared with one; any other stands alone.
        assert.equal(entry.table, 1);
        assert.deepEqual(
            entry.rows.map((row) => [row.valid, row.others, row.points, row.fault]),
            [
                [true, 1, 5, ''],
                [true, 0, 10, ''],
                [false, 0, 0, 'not_letter'],
                [false, 0, 0, ''],
                [false, 0, 0, 'blank']
            ]
        );
        assert.equal(entry.score, 15);
        assert.equal(entry.rows[3].why, 'es un lugar, no un país');
        assert.deepEqual(
            entry.rows.map((row) => row.gulliver),
            CATEGORIES.map(({ id }) => his[/** @type {'name'} */ (id)])
        );
        assert.equal(entry.forbidden, '');
        assert.equal(ai.calls.length, 2, 'his sheet, and one call for the verdicts of the three lines the code could not settle');
        // Kept, scoring nothing: the first round alone is on the wall, the status and the board.
        assert.deepEqual(await bastaStatus(db, 'alice', DAY, 'en'), { score: day.score });
        const kept = await readBastaEntry(db, 'alice', DAY, 'en');
        assert.equal(kept?.id, day.id);
        assert.equal(kept?.score, day.score);
        assert.equal(kept?.replay, undefined);
        assert.deepEqual(
            (await getBastaBoard(db, 'en', DAY, { userId: 'alice' })).map((row) => [row.id, row.score]),
            [
                ['bob', bob.score],
                ['alice', day.score]
            ]
        );
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM basta_entries WHERE user_id = ?', 'alice'), 1);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM basta_replays WHERE sent_at IS NOT NULL'), 1);
    });

    it('is kept as it closed: sent again, it gives what was kept and asks Gulliver nothing', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const dayLetter = addDay(db, 'en');
        await playDay(db, 'alice');
        const drawn = replayLetter(DAY, 'en', 'alice:2', [dayLetter]);
        const ai = fakeAi([JSON.stringify(sheetWords(drawn)), allStand(1)]);
        await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY });
        const entry = await submitBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY, replay: 2, answers: { name: sheetWords(drawn).name } });
        assert.equal(entry.score, 5, 'shared with Gulliver');
        const calls = ai.calls.length;

        const twice = await submitBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY, replay: 2, answers: { name: 'Zebra' } });

        assert.equal(twice.id, entry.id);
        assert.equal(twice.score, 5);
        assert.equal(twice.replay, 2);
        assert.equal(ai.calls.length, calls);
    });

    it('refuses a number that is no round of the player’s day, before Gulliver is asked', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        addUser(db, 'bob');
        const dayLetter = addDay(db, 'en');
        await playDay(db, 'alice');
        await playDay(db, 'bob');
        const ai = fakeAi([JSON.stringify(sheetWords(replayLetter(DAY, 'en', 'bob:2', [dayLetter])))]);
        await prepareBastaReplay(db, ai, { userId: 'bob', locale: 'en', day: DAY });
        const calls = ai.calls.length;
        // None was opened for Alice; the day's round has no number; Bob's is not hers.
        const asked = /** @type {[string, number][]} */ ([
            ['alice', 2],
            ['alice', 1],
            ['alice', 0],
            ['bob', 3],
            ['bob', 2.5]
        ]);
        for (const [userId, replay] of asked) {
            await assert.rejects(submitBastaReplay(db, ai, { userId, locale: 'en', day: DAY, replay, answers: {} }), refused('no_round', 409));
        }
        assert.equal(ai.calls.length, calls);
    });

    it('numbers the rounds of a day from the second, and draw a letter the player has not had; another language is another day', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const dayLetter = addDay(db, 'en');
        await playDay(db, 'alice');
        const second = replayLetter(DAY, 'en', 'alice:2', [dayLetter]);
        const third = replayLetter(DAY, 'en', 'alice:3', [dayLetter, second]);
        const ai = fakeAi([JSON.stringify(sheetWords(second)), JSON.stringify(sheetWords(third))]);

        const first = await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY });
        await submitBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY, replay: first.replay, answers: {} });
        const next = await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY });

        assert.equal(first.replay, 2);
        assert.deepEqual({ variant: next.variant, replay: next.replay, letter: next.letter }, { variant: 'classico', replay: 3, letter: third });
        assert.equal(new Set([dayLetter, first.letter, next.letter]).size, 3, 'three letters, all apart');
        assert.equal(ai.calls.length, 2);

        addDay(db, 'fr');
        await submitBasta(db, fakeAi([]), { userId: 'alice', locale: 'fr', day: DAY, answers: {} });
        const french = await prepareBastaReplay(db, fakeAi([JSON.stringify(sheetWords(replayLetter(DAY, 'fr', 'alice:2', [dailyLetter(DAY, 'fr')])))]), { userId: 'alice', locale: 'fr', day: DAY });
        assert.equal(french.replay, 2);
        assert.ok(ALPHABETS.fr.includes(french.letter));
    });

    it('follows the rule of its variant: Al revés draws a letter that closes a word, Sin E holds its E, and each sheet is written by that rule', async () => {
        for (const variant of /** @type {const} */ (['al-reves', 'sin-e'])) {
            const db = new SqliteD1();
            addUser(db, 'alice');
            const one = variantOf(variant);
            assert.ok(one, `${variant} is a variant`);
            const dayLetter = dailyLetter(DAY, 'en', variant);
            addDay(db, 'en', dayLetter, sheetFor(variant, dayLetter), variant);
            await playDay(db, 'alice', variant);
            const drawn = replayLetter(DAY, 'en', 'alice:2', [dayLetter], variant);
            const ai = fakeAi([JSON.stringify(sheetFor(variant, drawn))]);

            const round = await prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY, variant });

            assert.equal(round.replay, 2);
            assert.equal(round.letter, drawn);
            assert.ok(alphabetOf(one, 'en').includes(drawn), `${variant}: a letter of its own alphabet`);
            assert.equal(round.forbidden, variant === 'sin-e' ? (drawn === 'E' ? 'a' : 'e') : '');
            assert.equal(round.seconds, secondsOf(one));
            // It closes under its letter, by its rule: every line of Gulliver's, each shared with him.
            const entry = await submitBastaReplay(db, fakeAi([allStand(linesOf(one).length)]), {
                userId: 'alice',
                locale: 'en',
                day: DAY,
                variant,
                replay: 2,
                answers: sheetFor(variant, drawn),
                seconds: 20
            });
            assert.equal(entry.score, BASTA.points.shared * linesOf(one).length);
            assert.equal(entry.letter, drawn);
            assert.equal(entry.forbidden, round.forbidden);
            assert.deepEqual(await bastaStatus(db, 'alice', DAY, 'en', variant), { score: 0 }, 'the wall still shows the day’s round alone');
        }
    });

    it('are bounded in a day — thirty for a player, thirty for a guest’s address — and ask Gulliver nothing past it', async () => {
        assert.equal(BASTA.replaysPerDay, 30);
        const db = new SqliteD1();
        addUser(db, 'alice');
        const dayLetter = addDay(db, 'en');
        await playDay(db, 'alice');
        /** Gulliver's sheets of `count` rounds of a player, in the order they are asked for: each under the letter the rule draws for that round. @param {string} player @param {number} count */
        const sheets = (player, count) => {
            const had = [dayLetter];
            return Array.from({ length: count }, (_, i) => {
                const letter = replayLetter(DAY, 'en', `${player}:${i + 2}`, had);
                had.push(letter);
                return JSON.stringify(sheetWords(letter));
            });
        };
        /** Close `count` rounds played again, one after another. @param {ReturnType<typeof SqliteD1>} database @param {ReturnType<typeof fakeAi>} engine @param {string} player @param {number} howMany @param {string | null} [hash] */
        const plays = async (database, engine, player, howMany, hash = null) => {
            for (let i = 0; i < howMany; i++) {
                const round = await prepareBastaReplay(database, engine, { userId: player, locale: 'en', day: DAY, anonymousIpHash: hash });
                assert.equal(round.replay, i + 2);
                await submitBastaReplay(database, engine, { userId: player, locale: 'en', day: DAY, replay: round.replay, answers: {} });
            }
        };

        const ai = fakeAi(sheets('alice', BASTA.replaysPerDay));
        await plays(db, ai, 'alice', BASTA.replaysPerDay);
        await assert.rejects(prepareBastaReplay(db, ai, { userId: 'alice', locale: 'en', day: DAY }), refused('again_limit', 429));
        assert.equal(ai.calls.length, BASTA.replaysPerDay, 'a sheet a round, and nothing past the last');
        assert.equal(ai.pending, 0);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM basta_replays WHERE user_id = ?', 'alice'), BASTA.replaysPerDay);
        // Another variant is another count.
        const literary = dailyLetter(DAY, 'en', 'literario');
        await submitBasta(db, fakeAi([JSON.stringify(sheetFor('literario', literary))]), { userId: 'alice', locale: 'en', day: DAY, variant: 'literario', answers: {} });
        assert.equal(
            (
                await prepareBastaReplay(db, fakeAi([JSON.stringify(sheetFor('literario', replayLetter(DAY, 'en', 'alice:2', [literary], 'literario')))]), {
                    userId: 'alice',
                    locale: 'en',
                    day: DAY,
                    variant: 'literario'
                })
            ).replay,
            2
        );

        // A guest's address: the same number, whoever's cookie asks, each with the day's round played first.
        const guests = [guest(), guest()];
        for (const id of guests) await playDay(db, id);
        const hash = 'one-address';
        const later = fakeAi([...sheets(guests[0], 15), ...sheets(guests[1], 15)]);
        await plays(db, later, guests[0], 15, hash);
        await plays(db, later, guests[1], 15, hash);
        const latecomer = guest();
        await playDay(db, latecomer);
        const calls = later.calls.length;
        await assert.rejects(prepareBastaReplay(db, later, { userId: latecomer, locale: 'en', day: DAY, anonymousIpHash: hash }), refused('again_limit', 429));
        assert.equal(later.calls.length, calls, 'refused before anything is asked of Gulliver');
        assert.deepEqual(numbers(db, latecomer), []);
        // Another address is another count.
        const elsewhere = await prepareBastaReplay(db, fakeAi([JSON.stringify(sheetWords(replayLetter(DAY, 'en', `${latecomer}:2`, [dayLetter])))]), {
            userId: latecomer,
            locale: 'en',
            day: DAY,
            anonymousIpHash: 'another'
        });
        assert.equal(elsewhere.replay, 2);
    });

    it('move with a guest onto the account they open; where the account has a round of that number, or one left open, the guest’s give way', async () => {
        const db = new SqliteD1();
        const dayLetter = addDay(db, 'en');
        const first = guest();
        const second = guest();
        addUser(db, 'newcomer');
        addUser(db, 'member');
        /** `player` closes a second round played again and leaves a third open. @param {string} player */
        const twiceOver = async (player) => {
            await playDay(db, player);
            const secondLetter = replayLetter(DAY, 'en', `${player}:2`, [dayLetter]);
            await prepareBastaReplay(db, fakeAi([JSON.stringify(sheetWords(secondLetter))]), { userId: player, locale: 'en', day: DAY });
            await submitBastaReplay(db, fakeAi([allStand(1)]), { userId: player, locale: 'en', day: DAY, replay: 2, answers: { name: `${secondLetter}ill` } });
            return prepareBastaReplay(db, fakeAi([JSON.stringify(sheetWords(replayLetter(DAY, 'en', `${player}:3`, [dayLetter, secondLetter])))]), { userId: player, locale: 'en', day: DAY });
        };
        const open = await twiceOver(first);
        assert.equal(open.replay, 3);

        // An account that never played again: the closed round and the open one both move, the day's round with them.
        await claimAnonymousWork(db, first, 'newcomer');
        assert.deepEqual(numbers(db, first), []);
        assert.deepEqual(numbers(db, 'newcomer'), [2, 3]);
        assert.ok(await readBastaEntry(db, 'newcomer', DAY, 'en'), 'the day’s round came along');
        const ai = fakeAi([allStand(1)]);
        assert.deepEqual({ ...(await prepareBastaReplay(db, ai, { userId: 'newcomer', locale: 'en', day: DAY })) }, { ...open }, 'the open one is the account’s now, as it stands');
        assert.equal(ai.calls.length, 0);
        assert.equal((await submitBastaReplay(db, ai, { userId: 'newcomer', locale: 'en', day: DAY, replay: 3, answers: { name: `${open.letter}ill` } })).replay, 3);

        // An account with a second round of its own, left open: the guest's rounds give way, and nothing is asked.
        await twiceOver(second);
        await playDay(db, 'member');
        const memberOpen = await prepareBastaReplay(db, fakeAi([JSON.stringify(sheetWords(replayLetter(DAY, 'en', 'member:2', [dayLetter])))]), { userId: 'member', locale: 'en', day: DAY });
        assert.equal(await claimAnonymousBastaReplays(db, second, 'member'), 0);
        assert.deepEqual(numbers(db, second), []);
        assert.deepEqual(numbers(db, 'member'), [2]);
        assert.deepEqual({ ...(await prepareBastaReplay(db, fakeAi([]), { userId: 'member', locale: 'en', day: DAY })) }, { ...memberOpen });
    });
});

describe('basta: guests and the board', () => {
    it('lets a guest play, and bounds the rounds of an address in a day', async () => {
        const db = new SqliteD1();
        addDay(db, 'en');
        const hash = 'one-address';
        for (let i = 0; i < BASTA.anonDailyIpLimit; i++) {
            const entry = await submitBasta(db, fakeAi([]), { userId: guest(), locale: 'en', day: DAY, answers: {}, anonymousIpHash: hash });
            assert.ok(entry.id);
        }
        await assert.rejects(
            submitBasta(db, fakeAi([]), { userId: guest(), locale: 'en', day: DAY, answers: {}, anonymousIpHash: hash }),
            (/** @type {{ code: string, status: number }} */ error) => error.code === 'basta_limit' && error.status === 429
        );
        // Another address, another count.
        assert.ok((await submitBasta(db, fakeAi([]), { userId: guest(), locale: 'en', day: DAY, answers: {}, anonymousIpHash: 'another' })).id);
    });

    it('bounds a guest before anything is asked of Gulliver', async () => {
        const db = new SqliteD1();
        const letter = addDay(db, 'en');
        const hash = 'spent';
        for (let i = 0; i < BASTA.anonDailyIpLimit; i++) {
            await submitBasta(db, fakeAi([]), { userId: guest(), locale: 'en', day: DAY, answers: {}, anonymousIpHash: hash });
        }
        const ai = fakeAi([]);
        await assert.rejects(
            submitBasta(db, ai, { userId: guest(), locale: 'en', day: DAY, answers: { animal: `${letter}ox` }, anonymousIpHash: hash }),
            (/** @type {{ code: string }} */ error) => error.code === 'basta_limit'
        );
        assert.equal(ai.calls.length, 0);
    });

    it('ranks the board by points, then by the round closed faster, members only', async () => {
        const db = new SqliteD1();
        const letter = addDay(db, 'en');
        const his = sheetWords(letter);
        /** The words of one player, unlike anyone else's at the table. @param {string} id */
        const ownOf = (id) => ({ name: `${letter}ill-${id}`, animal: `${letter}ox-${id}`, fruit: `${letter}ag-${id}`, place: `${letter}and-${id}`, thing: `${letter}one-${id}` });
        /** @param {string} id @param {number} shared @param {number} seconds @param {number} [onBoard] */
        const play = async (id, shared, seconds, onBoard = 1) => {
            addUser(db, id, { name: id.toUpperCase(), onBoard });
            const answers = { ...ownOf(id) };
            for (const category of CATEGORIES.slice(0, shared).map(({ id: one }) => one)) answers[category] = his[/** @type {'name'} */ (category)];
            await submitBasta(db, fakeAi([allStand(5)]), { userId: id, locale: 'en', day: DAY, answers, seconds });
        };
        await play('top', 0, 55);
        await play('quick', 1, 5);
        await play('slow', 1, 40);
        await play('hidden', 0, 9, 0);
        await play('low', 3, 12);
        // Two who score alike, sharing three of Gulliver's words with him and with the earlier players: the one who closed faster stands first.
        await play('tie-a', 3, 30);
        await play('tie-b', 3, 4);
        await submitBasta(db, fakeAi([allStand(5)]), { userId: guest(), locale: 'en', day: DAY, answers: ownOf('guest') });

        // A word of Gulliver's sheet is shared with him, and with everyone earlier who wrote it too.
        const board = await getBastaBoard(db, 'en', DAY, { userId: 'quick' });
        assert.deepEqual(
            board.map((row) => [row.name, row.score, row.seconds, row.mine]),
            [
                ['TOP', 50, 55, false],
                ['QUICK', 45, 5, true],
                ['SLOW', 40, 40, false],
                ['LOW', 30, 12, false],
                ['TIE-B', 20, 4, false],
                ['TIE-A', 20, 30, false]
            ]
        );
    });

    it('counts the rounds of a guest’s address across every variant', async () => {
        const db = new SqliteD1();
        for (const { id } of LIVE_VARIANTS) addDay(db, 'en', dailyLetter(DAY, 'en', id), {}, id);
        const hash = 'one-address';
        for (let i = 0; i < BASTA.anonDailyIpLimit; i++) {
            const entry = await submitBasta(db, fakeAi([]), {
                userId: guest(),
                locale: 'en',
                day: DAY,
                variant: LIVE_VARIANTS[i % LIVE_VARIANTS.length].id,
                answers: {},
                anonymousIpHash: hash
            });
            assert.ok(entry.id);
        }
        await assert.rejects(
            submitBasta(db, fakeAi([]), { userId: guest(), locale: 'en', day: DAY, variant: 'sin-e', answers: {}, anonymousIpHash: hash }),
            (/** @type {{ code: string, status: number }} */ error) => error.code === 'basta_limit' && error.status === 429
        );
    });

    it('keeps a board to its own variant', async () => {
        const db = new SqliteD1();
        for (const { id } of LIVE_VARIANTS) addDay(db, 'en', dailyLetter(DAY, 'en', id), {}, id);
        addUser(db, 'alice', { name: 'ALICE' });
        addUser(db, 'bob', { name: 'BOB' });
        /** @param {string} userId @param {string} variant */
        const play = (userId, variant) => submitBasta(db, fakeAi([]), { userId, locale: 'en', day: DAY, variant, answers: {} });
        await play('alice', 'classico');
        await play('alice', 'sin-e');
        await play('bob', 'relampago');

        assert.deepEqual(
            (await getBastaBoard(db, 'en', DAY, { variant: 'relampago' })).map((row) => row.name),
            ['BOB']
        );
        assert.deepEqual(
            (await getBastaBoard(db, 'en', DAY, { variant: 'sin-e' })).map((row) => row.name),
            ['ALICE']
        );
        assert.deepEqual(
            (await getBastaBoard(db, 'en', DAY)).map((row) => row.name),
            ['ALICE']
        );
        assert.deepEqual(await getBastaBoard(db, 'en', DAY, { variant: 'cadena' }), []);
    });

    it('carries a guest’s round of a variant onto the account they open, unless they already played that variant', async () => {
        const db = new SqliteD1();
        addDay(db, 'en', dailyLetter(DAY, 'en', 'literario'), {}, 'literario');
        const first = guest();
        const second = guest();
        addUser(db, 'member');
        addUser(db, 'newcomer');
        for (const userId of [first, 'member', second]) {
            await submitBasta(db, fakeAi([]), { userId, locale: 'en', day: DAY, variant: 'literario', answers: {} });
        }

        await claimAnonymousBasta(db, first, 'member');
        assert.equal(await readBastaEntry(db, first, DAY, 'en', 'literario'), null, 'dropped: the member had already played Literario');
        assert.equal(await claimAnonymousBasta(db, second, 'newcomer'), 1);
        assert.equal((await readBastaEntry(db, 'newcomer', DAY, 'en', 'literario'))?.variant, 'literario');
        assert.equal(await readBastaEntry(db, 'newcomer', DAY, 'en'), null, 'and the classic is still to be played');
    });

    it('carries a guest’s round onto the account they open, unless they already played', async () => {
        const db = new SqliteD1();
        addDay(db, 'en');
        const first = guest();
        const second = guest();
        const played = await submitBasta(db, fakeAi([]), { userId: first, locale: 'en', day: DAY, answers: {} });
        await submitBasta(db, fakeAi([]), { userId: second, locale: 'en', day: DAY, answers: {} });
        addUser(db, 'member');
        await submitBasta(db, fakeAi([]), { userId: 'member', locale: 'en', day: DAY, answers: {} });

        await claimAnonymousWork(db, first, 'member');
        // The member had already played: the guest's round is dropped, not moved over it.
        assert.equal(await readBastaEntry(db, first, DAY, 'en'), null);
        assert.equal((await readBastaEntry(db, 'member', DAY, 'en'))?.id !== undefined, true);

        addUser(db, 'newcomer');
        assert.equal(await claimAnonymousBasta(db, second, 'newcomer'), 1);
        assert.equal((await readBastaEntry(db, 'newcomer', DAY, 'en'))?.id !== undefined, true);
        assert.equal(await claimAnonymousBasta(db, second, 'newcomer'), 0);
        assert.ok(played.id);
    });
});
