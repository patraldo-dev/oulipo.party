// Unit and server-flow tests for Miroir: a pool of ten lines that all follow
// one pattern, and a poem made of six of them in the order a player chooses.
// The judging of a line — six words counted as Snowball counts them, a word
// to begin with (one or two words, however it is capitalized), a letter left
// out with its accents and ligatures, and a line that keeps the rule by
// losing its letters refused by the language's table of words; the day's
// terms and subjects, every word once in six days and every letter once in
// five, nothing two days running; the lines kept in reserve, each holding its
// rule; Gulliver's writings with a model of a toy, the pool shown shuffled and
// Gulliver's poem hidden; one poem a day in each mirror, the poems made again,
// the choice between the two poems, the per-address bounds, the transfer of a
// guest's poems on sign-in, the routes, and the card of a result.
// node --test tests/miroir.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import {
    FIRSTS,
    FORBIDDEN,
    MIROIR,
    MIRRORS,
    checkLine,
    checkOrder,
    isMirror,
    keepLines,
    lettersOf,
    miroirSubject,
    miroirTerms,
    orderText,
    seededOrder,
    shownOrder,
    toLines,
    toPlaces,
    validatePool
} from '../src/lib/oulipo/miroir-rules.js';
import { everyReserveLine, reserveLines } from '../src/lib/oulipo/miroir-reserves.js';
import { decodeWordTable, unknownWords } from '../src/lib/words.js';
import { SAPPHO_MODEL, THINKING_MODEL } from '../src/lib/server/sappho-persona.js';
import { hisPoem, linesCall, linesPrompt, marksOf, modelFor, parseLines, writeLines } from '../src/lib/server/miroir-gulliver.js';
import { claimAnonymousWork } from '../src/lib/server/guest-claim.js';
import { resultCard } from '../src/lib/server/share.js';
import {
    ensureMiroirPool,
    gulliversPoem,
    keepMiroir,
    miroirStatus,
    poolView,
    prepareMiroirReplay,
    readMiroirEntries,
    readMiroirPool,
    readMiroirPools,
    submitMiroir,
    submitMiroirReplay
} from '../src/lib/server/miroir.js';
import { SqliteD1, addUser, fakeAi } from './helpers.js';

const DAY = '2026-12-18';
const LANGS = ['en', 'es', 'fr'];
const refused =
    (/** @type {string} */ code, /** @type {number} */ status) =>
    (/** @type {{ code: string, status: number }} */ error) =>
        error.code === code && error.status === status;
/** How many rows a question finds. @param {ReturnType<typeof SqliteD1>} db @param {string} sql @param {unknown[]} args */
const count = (db, sql, ...args) => Number(db.rows(sql, ...args)[0]?.n ?? 0);
/** A day `days` after the first. @param {number} days */
const dayAfter = (days) => new Date(Date.UTC(2026, 11, 18 + days)).toISOString().slice(0, 10);
/** The first day from the first whose word to begin with is `word` in `locale`. @param {string} locale @param {string} word */
const dayOfWord = (locale, word) => {
    for (let i = 0; i < 30; i++) if (miroirTerms(dayAfter(i), locale).first === word) return dayAfter(i);
    throw new Error(`${locale} has no day with ${word} to begin with`);
};
/** The days of the month to come, in order, whose forbidden letter is `letter` in `locale`. @param {string} locale @param {string} letter */
const daysWithout = (locale, letter) => Array.from({ length: 30 }, (_, i) => dayAfter(i)).filter((day) => miroirTerms(day, locale).forbidden === letter);
/** The first day from the first that starts a run of `size` days. @param {number} size */
const startOfRun = (size) => {
    let i = 0;
    while (Math.floor(Date.parse(`${dayAfter(i)}T12:00:00Z`) / 86400000) % size !== 0) i++;
    return i;
};
/** Thirty days from the day a run of `size` days starts, when `size` divides thirty. @param {number} size */
const runOf = (size) => Array.from({ length: 30 }, (_, i) => dayAfter(startOfRun(size) + i));

/** The language's table of words, as the site's static files hold it. */
const tables = /** @type {Record<string, Uint32Array>} */ ({});
/** The tables read from the folder, as the Worker's assets binding would hand them over. */
const ASSETS = {
    /** @param {string | URL | Request} request */
    fetch: async (request) => {
        const name = new URL(String(request)).pathname.split('/').pop() ?? '';
        return new Response(readFileSync(new URL(`../static/dictionaries/${name}`, import.meta.url)), { status: 200 });
    }
};
/** @param {string} lang */
const tableOf = (lang) => {
    if (!tables[lang]) tables[lang] = /** @type {Uint32Array} */ (decodeWordTable(readFileSync(new URL(`../static/dictionaries/${lang}.words.bin`, import.meta.url))));
    return tables[lang];
};
/** What asks the table of a language of a text. @param {string} lang */
const unknownOf = (lang) => (/** @type {string} */ text) => unknownWords(tableOf(lang), text);

// ── What Gulliver writes, and what a player chooses ─────────────────────

/** Fourteen lines for ● Six words: eleven that hold, two that do not, one said again in another case. */
const SIX = [
    'The kettle hums its little tune',
    'Rain taps softly on the skylight',
    'The cat claims the warm chair',
    'A train sighs somewhere far off',
    'The bread is still warm inside',
    'The moon rides over the rooftops',
    'Fog slowly erases the far shore',
    'The river keeps its own pace',
    'Someone upstairs is playing a violin',
    'The lamp outlasts another long storm',
    'A spoon falls and rings out',
    'The clock on the wall',
    'the kettle hums its little tune',
    'A train sighs somewhere far off into the darkening night'
];
/** Fourteen lines for ●● First word, the day's word being If: twelve that hold, one that does not, one that is not the language's. */
const IF = [
    'If you listen, the fog has a sound',
    'If the wind turns, the harbor smells of salt',
    'If the rain stops, the square fills again',
    'If the cat stays, the afternoon is complete',
    'If the lamp holds, the night can come',
    'If the bread cools, the kitchen stays warm',
    'If the tide comes back, the boats will lift',
    'If the window fogs, the street disappears',
    'If the clock stops, nobody will mind',
    'If the soup simmers, the evening can begin',
    'If the door stays open, a draft wanders in',
    'if the stars show, the roof gets crowded',
    'Perhaps the moon will rise soon',
    'If the bread cools, the kitchen stays warm'
];
/** Fourteen lines for ●●● No letter, the day's letter being E, none of them from the reserve: eleven that hold, one with the letter, two that keep the rule by losing their letters. */
const NO_E = [
    'Winds blow across calm bays',
    'An owl calls from an old oak',
    'A small frog sits on a log',
    'Rain falls on dark roofs at dawn',
    'A cat naps on your warm sill',
    'Morning brings a soft, warm wind',
    'Boats rock in calm harbors all day',
    'That gold light sits on your wall',
    'A warm loaf sits by your window sill',
    'Stars pop out, two by two, tonight',
    'Fog rolls in from far away',
    'The evening settles in',
    'Fog rolls in across tht bay',
    'Cold air on skin, tingls'
];
/** The lines a mirror's toy writing holds, by mirror. */
const WRITING = Object.freeze({ count: SIX, first: IF, lipogram: NO_E });

/** The day's terms of a mirror, in English, as the toys were written for them. */
const TOY = Object.freeze({ count: { first: 'If', forbidden: 'e' }, first: { first: 'If', forbidden: 'e' }, lipogram: { first: 'If', forbidden: 'e' } });

/** A model's answer holding `lines`. @param {string[]} lines */
const answer = (lines) => JSON.stringify({ lines });

/** The day's pool of a mirror for `(day, en)`, written straight to the table: `lines` in the order they were kept. @param {ReturnType<typeof SqliteD1>} db */
const addPool = (db, { day = DAY, locale = 'en', mirror = 'count', lines = SIX.slice(0, 10), terms = TOY.count, subject = 'the kitchen at night' } = {}) =>
    db
        .prepare('INSERT OR IGNORE INTO miroir_pools (id, locale, miroir_date, mirror, terms, subject, lines, shown, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(
            `pool:${day}:${locale}:${mirror}`,
            locale,
            day,
            mirror,
            JSON.stringify(terms),
            subject,
            JSON.stringify(lines),
            JSON.stringify(shownOrder(day, locale, mirror)),
            'test'
        )
        .run();

/** The lines of a pool in the order the page shows them. @param {string[]} lines */
const shownOf = (lines) => {
    const shown = shownOrder(DAY, 'en', 'count');
    return shown.map((place) => lines[place]);
};

describe('miroir-rules: judging a line', () => {
    it('in ● Six words a line is exactly six words, a word counted as Snowball counts it', () => {
        const terms = { first: 'If', forbidden: 'e' };
        assert.equal(MIROIR.words, 6);
        assert.equal(checkLine('La luna llena la cocina entera', 'count', terms).ok, true);
        assert.equal(checkLine('  La luna llena la cocina entera  ', 'count', terms).ok, true, 'the spaces about a line are nothing');
        assert.equal(checkLine('La luna llena la cocina entera.', 'count', terms).ok, true, 'a sign is no word');
        assert.equal(checkLine('La luna llena la cocina', 'count', terms).reason, 'words');
        assert.equal(checkLine('La luna llena toda la cocina entera', 'count', terms).reason, 'words');
        assert.equal(checkLine("l'amour garde la cuisine bien chaude", 'count', terms).ok, true, 'l’amour is one word');
        assert.equal(checkLine('porte-monnaie garde la cuisine très chaude', 'count', terms).ok, true, 'a hyphenated word is one word');
        assert.equal(checkLine('42 43 la lune luit ici', 'count', terms).reason, 'words', 'figures are no words');
        assert.equal(checkLine('— la lune luit ici ce soir', 'count', terms).ok, true, 'a sign on its own is no word');
        assert.equal(checkLine('', 'count', terms).reason, 'words');
        assert.equal(checkLine('a'.repeat(91), 'count', terms).reason, 'long');
        assert.equal(checkLine('a'.repeat(90), 'count', terms).reason, 'words', 'ninety is still a line’s length');
    });

    it('in ●● First word a line begins with the day’s word, however it is capitalized or accented, and the word may be two', () => {
        const first = { first: 'Si', forbidden: 'e' };
        assert.equal(checkLine('Si llueve, me quedo', 'first', first).ok, true);
        assert.equal(checkLine('sí llueve, me quedo', 'first', first).ok, true, 'an accent is no other word here: both are read as si');
        assert.equal(checkLine('SI llueve, me quedo', 'first', first).ok, true);
        assert.equal(checkLine('Si: llueve, me quedo', 'first', first).ok, true);
        assert.equal(checkLine('Si, llueve, me quedo', 'first', first).ok, true);
        assert.equal(checkLine('Sígueme si llueve', 'first', first).reason, 'first', 'the word is whole, not a beginning');
        assert.equal(checkLine('Hoy llueve', 'first', first).reason, 'first');
        assert.equal(checkLine('', 'first', first).reason, 'first');
        const two = { first: 'Bien que', forbidden: 'e' };
        assert.equal(checkLine('Bien que la nuit llegue, la luna espera', 'first', two).ok, true);
        assert.equal(checkLine('bien que llueva, seguimos', 'first', two).ok, true);
        assert.equal(checkLine('Bien, llueva o no, seguimos', 'first', two).reason, 'first');
        const hyphen = { first: 'Peut-être', forbidden: 'e' };
        assert.equal(checkLine('Peut-être la pluie s’arrêtera', 'first', hyphen).ok, true);
        assert.equal(checkLine('Peut être la pluie', 'first', hyphen).reason, 'first');
        const apostrophe = { first: 'Aujourd’hui', forbidden: 'e' };
        assert.equal(checkLine("Aujourd'hui tout va bien", 'first', apostrophe).ok, true, 'the typographic and the straight apostrophe are one word');
        assert.equal(checkLine('Aujourd’hui tout va bien.', 'first', apostrophe).ok, true);
        assert.equal(checkLine('Aujourd hui tout va', 'first', apostrophe).reason, 'first');
    });

    it('in ●●● No letter a line carries no letter of the day, with or without what is written over it; ç is C, ñ is N, and the ligatures are both of theirs', () => {
        const e = { first: 'If', forbidden: 'e' };
        assert.equal(checkLine('un gato durmio', 'lipogram', e).ok, true);
        assert.equal(checkLine('un gato duerme', 'lipogram', e).reason, 'letter');
        assert.equal(checkLine('éèêë', 'lipogram', e).reason, 'letter', 'each is E');
        assert.equal(checkLine('e\u0301', 'lipogram', e).reason, 'letter', 'a decomposed é is E');
        assert.equal(checkLine('École', 'lipogram', e).reason, 'letter');
        assert.equal(checkLine('un cœur', 'lipogram', e).reason, 'letter', 'œ is both of its letters');
        assert.equal(checkLine('un cœur', 'lipogram', { first: 'If', forbidden: 'o' }).reason, 'letter', 'œ is O too');
        assert.equal(checkLine('un cæcum', 'lipogram', { first: 'If', forbidden: 'a' }).reason, 'letter', 'æ is A too');
        assert.equal(checkLine('ß', 'lipogram', { first: 'If', forbidden: 's' }).ok, true, 'ß is no S');
        assert.equal(checkLine('garçon mañana', 'lipogram', { first: 'If', forbidden: 'c' }).reason, 'letter', 'ç is C');
        assert.equal(checkLine('garçon mañana', 'lipogram', { first: 'If', forbidden: 'n' }).reason, 'letter', 'ñ is N');
        assert.equal(checkLine('42 !!! — …', 'lipogram', e).ok, true, 'figures and signs are no letters');
        assert.equal(checkLine('', 'lipogram', e).ok, true);
        assert.equal(checkLine('Rain falls on dark roofs', 'lipogram', e).ok, true);
        assert.equal(checkLine('Rain falls on dark roofs', 'lipogram', { first: 'If', forbidden: 'a' }).reason, 'letter');
    });

    it('in ●●● No letter a line that keeps the rule by losing its letters is refused by the language’s table of words; without the table the letters alone count', () => {
        const e = { first: 'If', forbidden: 'e' };
        const table = unknownOf('en');
        // Measured on 18 December 2026: a model wrote «Tubos dólicos bailan» and «Silnc dans la rang d'ouvrgs», and the letter could not tell.
        assert.equal(checkLine('Fog rolls in across tht bay', 'lipogram', e).reason, '', 'the letters alone cannot tell');
        assert.equal(checkLine('Fog rolls in across tht bay', 'lipogram', e, table).reason, 'unknown');
        assert.equal(checkLine('Cold air on skin, tingls', 'lipogram', e, table).reason, 'unknown');
        assert.equal(checkLine('Rain falls on dark roofs', 'lipogram', e, table).ok, true);
        assert.equal(checkLine('A warm loaf sits by your window', 'lipogram', e, table).ok, true);
        // The other mirrors are not asked of the table.
        assert.equal(checkLine('The clock on teh wall ticks', 'count', e, table).ok, true);
        assert.equal(lettersOf('Ça va, l’œuf est là'), 'cavaloeufestla');
        assert.equal(lettersOf('æther'), 'aether', 'æ is both of its letters');
        assert.equal(lettersOf(null), '');
    });

    it('keeps the lines that hold, each once, each beginning with a capital, the first ten; and says what it threw away and why', () => {
        const kept = keepLines(SIX, 'count', TOY.count);
        assert.deepEqual(kept.kept, SIX.slice(0, 10));
        assert.deepEqual(
            kept.dropped.map((one) => one.reason),
            ['surplus', 'words', 'again', 'words']
        );
        assert.equal(kept.dropped[2].line, 'the kettle hums its little tune', 'a line said again in another case is the same line');
        // Whitespace about and within a line is one space.
        const roomy = keepLines(['  Rain   taps\n softly on the skylight  '], 'count', TOY.count);
        assert.deepEqual(roomy.kept, ['Rain taps softly on the skylight']);
        // A line begins with a capital, whoever wrote it: the model that thinks leaves a letter out and begins its lines small.
        assert.deepEqual(keepLines(['rain taps softly on the skylight'], 'count', TOY.count).kept, ['Rain taps softly on the skylight']);
        assert.deepEqual(keepLines(['«the fog comes from the sea»'], 'count', TOY.count).kept, ['«the fog comes from the sea»'], 'a line that begins with a sign keeps it');
        assert.deepEqual(keepLines(['if the stars show, the roof gets crowded'], 'first', TOY.first).kept, ['If the stars show, the roof gets crowded']);
        assert.deepEqual(keepLines(['an owl calls from an old oak'], 'lipogram', TOY.lipogram, unknownOf('en')).kept, ['An owl calls from an old oak'], 'judged as it came, kept with its capital');
        assert.deepEqual(keepLines('not a list', 'count', TOY.count).kept, []);
        assert.deepEqual(keepLines([null, 42, ''], 'count', TOY.count).dropped.map((one) => one.line), ['', '42', '']);
        assert.deepEqual(keepLines(IF, 'first', TOY.first).kept, IF.slice(0, 10));
        assert.deepEqual(
            keepLines(IF, 'first', TOY.first).dropped.map((one) => one.reason),
            ['surplus', 'surplus', 'first', 'again'],
            'the same line in another case is said again'
        );
        assert.equal(keepLines(NO_E, 'lipogram', TOY.lipogram).kept.length, 10);
        assert.equal(keepLines(NO_E, 'lipogram', TOY.lipogram, unknownOf('en')).kept.length, 10, 'the two that lose their letters are refused by the table, and the eleventh takes their place');
        assert.deepEqual(
            keepLines(NO_E, 'lipogram', TOY.lipogram, unknownOf('en')).dropped.map((one) => one.reason),
            ['surplus', 'letter', 'unknown', 'unknown']
        );
    });

    it('says whether a pool is one and whether a poem is one', () => {
        assert.deepEqual(validatePool(SIX.slice(0, 10), 'count', TOY.count), { ok: true, reason: '' });
        assert.equal(validatePool(SIX.slice(0, 9), 'count', TOY.count).reason, 'count');
        assert.equal(validatePool([...SIX.slice(0, 9), 'The clock on the wall'], 'count', TOY.count).reason, 'line');
        assert.equal(validatePool([...SIX.slice(0, 9), SIX[0]], 'count', TOY.count).reason, 'again');
        assert.equal(validatePool('x', 'count', TOY.count).reason, 'count');
        assert.equal(validatePool(NO_E.slice(0, 10), 'lipogram', TOY.lipogram, unknownOf('en')).ok, true);
        assert.equal(validatePool([...NO_E.slice(0, 9), 'Fog rolls in across tht bay'], 'lipogram', TOY.lipogram, unknownOf('en')).reason, 'line');
        assert.equal(validatePool([...NO_E.slice(0, 9), 'Fog rolls in across tht bay'], 'lipogram', TOY.lipogram).ok, true, 'without the table nothing is refused over a word');
        assert.equal(checkOrder([0, 1, 2, 3, 4, 5]), true);
        assert.equal(checkOrder([9, 0, 5, 3, 7, 1]), true);
        for (const bad of [[0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, 4], [0, 1, 2, 3, 4, 10], [0, 1, 2, 3, 4, -1], [0, 1, 2, 3, 4, '5'], [0, 1, 2, 3, 4, 5.5], '012345', null, undefined]) assert.equal(checkOrder(/** @type {any} */ (bad)), false, JSON.stringify(bad));
    });

    it('a pool is shown in a shuffled order of its own, and a poem’s places and lines are one another’s', () => {
        const shown = shownOrder(DAY, 'en', 'count');
        assert.deepEqual([...shown].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        assert.deepEqual(shownOrder(DAY, 'en', 'count'), shown, 'the same wherever it is asked');
        assert.notDeepEqual(shownOrder(DAY, 'en', 'count'), shownOrder(DAY, 'en', 'first'), 'another mirror, another order');
        assert.deepEqual(seededOrder(0, 'x'), []);
        assert.deepEqual(seededOrder(1, 'x'), [0]);
        const lines = [3, 1, 4];
        assert.deepEqual(toPlaces(lines, shown), lines.map((line) => shown.indexOf(line)));
        assert.deepEqual(toLines(toPlaces(lines, shown), shown), lines);
        assert.deepEqual(toLines([0, 11], [5, 6, 7, 8, 9, 0, 1, 2, 3, 4]), [5, -1]);
        assert.equal(orderText([2, 0, 9]), '3·1·10');
    });
});

describe('miroir-rules: the day’s terms and subjects', () => {
    it('three mirrors, from the lightest to the hardest, each named for the page', () => {
        assert.deepEqual(
            MIRRORS.map((one) => one.id),
            ['count', 'first', 'lipogram']
        );
        for (const one of MIRRORS) {
            assert.match(one.name, /^miroir\.mirror_[a-z]+$/);
            assert.match(one.rule, /^miroir\.mirror_[a-z]+_rule$/);
        }
        assert.equal(isMirror('count'), true);
        assert.equal(isMirror('echo'), false);
        assert.equal(isMirror(undefined), false);
        assert.deepEqual({ ...MIROIR }, { pool: 10, poem: 6, candidates: 14, attempts: 3, words: 6, maxLineChars: 90, replaysPerDay: 30, anonDailyIpLimit: 30, replaysPerAddress: 270 });
    });

    it('a day asks a word to begin with and a letter to leave out, the same for everyone, every word once in six days and every letter once in as many days as its language has letters, nothing two days running', () => {
        /** How many letters each language may forbid: only those the model that thinks leaves out honestly. */
        const letters = { es: 3, en: 4, fr: 3 };
        for (const locale of LANGS) {
            assert.equal(FIRSTS[locale].length, 6);
            assert.equal(FORBIDDEN[locale].length, letters[locale]);
            assert.deepEqual(miroirTerms(DAY, locale), miroirTerms(DAY, locale));
            assert.deepEqual(Object.keys(miroirTerms(DAY, locale)).sort(), ['first', 'forbidden']);
            // Thirty days from the day a run starts: five runs of six words, and as many runs of letters as the language has letters, each taken once a run.
            /** @param {number} size @param {(terms: { first: string, forbidden: string }) => string} pick */
            const month = (size, pick) => {
                const tally = {};
                let yesterday = '';
                for (const day of runOf(size)) {
                    const taken = pick(miroirTerms(day, locale));
                    assert.notEqual(taken, yesterday, `${locale} ${day}: ${taken} stayed two days`);
                    tally[taken] = (tally[taken] ?? 0) + 1;
                    yesterday = taken;
                }
                return tally;
            };
            assert.deepEqual(month(6, (terms) => terms.first), Object.fromEntries(FIRSTS[locale].map((one) => [one, 5])), `${locale}: every word once in six days`);
            // The letters, a run at a time: in every run of as many days as the language has letters, each letter once — the runs a month holds whole.
            const run = [];
            let yesterday = '';
            runOf(letters[locale]).forEach((day, at) => {
                const taken = miroirTerms(day, locale).forbidden;
                assert.notEqual(taken, yesterday, `${locale} ${day}: ${taken} stayed two days`);
                yesterday = taken;
                run.push(taken);
                if ((at + 1) % letters[locale] === 0) {
                    assert.deepEqual(run.sort(), [...FORBIDDEN[locale]].sort(), `${locale}: every letter once in ${letters[locale]} days, up to ${day}`);
                    run.length = 0;
                }
            });
            for (let i = 0; i < 30; i++) {
                const terms = miroirTerms(dayAfter(i), locale);
                assert.ok(FIRSTS[locale].includes(terms.first), `${terms.first} is a word of ${locale}`);
                assert.ok(FORBIDDEN[locale].includes(terms.forbidden), `${terms.forbidden} is a letter of ${locale}`);
            }
        }
        // The words are chosen for their language, never translated one by one; and so are the letters.
        assert.deepEqual([...FIRSTS.es], ['Hoy', 'Si', 'Como', 'Quizá', 'Aunque', 'Nunca']);
        assert.deepEqual([...FIRSTS.en], ['Today', 'If', 'Like', 'Maybe', 'Although', 'Never']);
        assert.deepEqual([...FIRSTS.fr], ['Aujourd’hui', 'Si', 'Comme', 'Peut-être', 'Bien que', 'Jamais']);
        assert.deepEqual([...FORBIDDEN.es], ['e', 'r', 's']);
        assert.deepEqual([...FORBIDDEN.en], ['e', 'o', 't', 'a']);
        assert.deepEqual([...FORBIDDEN.fr], ['s', 't', 'a']);
        // A language the site does not speak reads as English.
        assert.deepEqual(miroirTerms(DAY, /** @type {'en'} */ ('de')), miroirTerms(DAY, 'en'));
    });

    it('the lines of a pool all speak of one thing, the three mirrors of a day speak of three things, a mirror never speaks of one thing two days running, and comes round to every subject in twenty-eight days', () => {
        for (const locale of LANGS) {
            /** @type {string[]} */
            let last = [];
            for (let i = 0; i < 60; i++) {
                const subjects = MIRRORS.map((one) => miroirSubject(dayAfter(i), locale, one.id));
                assert.equal(new Set(subjects).size, 3, `${locale} ${dayAfter(i)}: two mirrors on one thing`);
                subjects.forEach((subject, at) => assert.ok(subject.length > 0 && subject !== last[at], `${locale} ${dayAfter(i)}: ${subject} stayed two days in a mirror`));
                last = subjects;
            }
        }
        // A run of the list is as long as the list: in it a mirror speaks of every subject once.
        const locale = 'en';
        const size = 28;
        const spoken = new Set();
        for (let i = 0; i < size; i++) spoken.add(miroirSubject(dayAfter(startOfRun(size) + i), locale, 'first'));
        assert.equal(spoken.size, size);
        assert.equal(miroirSubject(DAY, /** @type {'en'} */ ('de'), 'count'), miroirSubject(DAY, 'en', 'count'));
    });
});

describe('the lines kept in reserve', () => {
    it('every one holds the rule it is kept for, the table of its language asked; and every word and every letter has its reserve', () => {
        const all = everyReserveLine();
        assert.ok(all.length >= 200);
        for (const one of all) {
            assert.equal(checkLine(one.line, one.mirror, one.terms, unknownOf(one.locale)).ok, true, `${one.locale} ${one.mirror} ${JSON.stringify(one.terms)}: ${one.line}`);
            assert.match(one.line, /^[A-ZÀ-Þ]/, `${one.locale} ${one.mirror}: a line kept in reserve begins with a capital — ${one.line}`);
        }
        for (const locale of LANGS) {
            assert.equal(reserveLines(locale, 'count', { first: '', forbidden: '' }).length, 10);
            for (const word of FIRSTS[locale]) assert.ok(reserveLines(locale, 'first', { first: word, forbidden: '' }).length >= 5, `${locale} ${word}`);
            for (const letter of FORBIDDEN[locale]) assert.ok(reserveLines(locale, 'lipogram', { first: '', forbidden: letter }).length >= 5, `${locale} ${letter}`);
            // Each reserve whole: nothing of it dropped as the same as another.
            for (const word of FIRSTS[locale]) {
                const lines = reserveLines(locale, 'first', { first: word, forbidden: '' });
                assert.equal(keepLines(lines, 'first', { first: word, forbidden: '' }).kept.length, lines.length);
            }
            for (const letter of FORBIDDEN[locale]) {
                const terms = { first: '', forbidden: letter };
                const lines = reserveLines(locale, 'lipogram', terms);
                assert.equal(keepLines(lines, 'lipogram', terms, unknownOf(locale)).kept.length, lines.length);
            }
        }
        assert.deepEqual(reserveLines('en', 'first', { first: 'Nonesuch', forbidden: '' }), []);
        assert.deepEqual(reserveLines('en', 'lipogram', { first: '', forbidden: 'q' }), []);
        assert.deepEqual(reserveLines('en', 'echo', { first: '', forbidden: '' }), []);
        assert.deepEqual(reserveLines('xx', 'count', { first: '', forbidden: '' }), reserveLines('en', 'count', { first: '', forbidden: '' }));
    });
});

describe('Gulliver writes a pool', () => {
    it('the two light mirrors are the quick model’s and the letter left out is the thinking model’s, with room for its thinking', () => {
        assert.equal(modelFor('count'), SAPPHO_MODEL);
        assert.equal(modelFor('first'), SAPPHO_MODEL);
        assert.equal(modelFor('lipogram'), THINKING_MODEL);
        assert.deepEqual(linesCall('count'), { max_tokens: 700, temperature: 0.7 });
        assert.deepEqual(linesCall('first'), { max_tokens: 700, temperature: 0.7 });
        assert.deepEqual(linesCall('lipogram'), { max_tokens: 2500, temperature: 0.7, reasoning_effort: 'low' });
    });

    it('the text he is given says the mirror’s rule with the day’s word, the subject, and asks fourteen lines in JSON', () => {
        for (const locale of LANGS) {
            const terms = { first: 'Bien que', forbidden: 'e' };
            for (const mirror of ['count', 'first', 'lipogram']) {
                const text = linesPrompt(/** @type {'en'} */ (locale), mirror, terms, 'la pluie');
                assert.ok(text.includes('la pluie'), `${locale} ${mirror}: the subject`);
                assert.ok(text.includes('14'), `${locale} ${mirror}: fourteen lines`);
                assert.match(text, /"lines"/);
            }
            assert.ok(linesPrompt(/** @type {'en'} */ (locale), 'first', terms, '').includes('Bien que'));
            assert.ok(linesPrompt(/** @type {'en'} */ (locale), 'lipogram', terms, '').includes('E'));
            assert.ok(linesPrompt(/** @type {'en'} */ (locale), 'count', terms, '').includes('6') || linesPrompt(/** @type {'en'} */ (locale), 'count', terms, '').match(/six|seis/));
        }
        assert.equal(linesPrompt('fr', 'count', { first: '', forbidden: '' }, ''), linesPrompt('fr', 'count', { first: '', forbidden: '' }, ''));
        assert.equal(linesPrompt('en', 'first', { first: 'If', forbidden: '' }, ''), linesPrompt('xx', 'first', { first: 'If', forbidden: '' }, ''), 'a language the site does not speak reads as English');
        assert.deepEqual(marksOf('fr', 'e'), ['é', 'è', 'ê', 'ë', 'œ', 'æ']);
        assert.deepEqual(marksOf('es', 'a'), ['á', 'à', 'â', 'ä']);
        assert.deepEqual(marksOf('en', 't'), []);
    });

    it('reads the lines of an answer wherever the model put them', () => {
        assert.deepEqual(parseLines('{"lines":["a","b"]}'), ['a', 'b']);
        assert.deepEqual(parseLines('```json\n{"lines":["a"]}\n```'), ['a']);
        assert.deepEqual(parseLines('Here it is: {"lines":[{"line":"a"},{"text":"b"},{"line":42}]} — done.'), ['a', 'b']);
        assert.deepEqual(parseLines('["a","b"]'), ['a', 'b']);
        assert.deepEqual(parseLines('{"v":["a"]}'), ['a']);
        assert.deepEqual(parseLines('{"verses":["a"]}'), ['a']);
        assert.deepEqual(parseLines('{"results":["a"]}'), ['a']);
        assert.deepEqual(parseLines('nothing to read'), []);
        assert.deepEqual(parseLines('{"lines":"a"}'), []);
    });

    it('keeps the lines that hold, asks again while they are short of a pool, and fills what is still short from the reserve', async () => {
        for (const mirror of ['count', 'first', 'lipogram']) {
            const terms = TOY[/** @type {keyof typeof TOY} */ (mirror)];
            const ai = fakeAi([answer(WRITING[mirror])]);
            const written = await writeLines(ai, /** @type {'en'} */ ('en'), mirror, terms, 'the kitchen at night', unknownOf('en'));
            assert.equal(ai.calls.length, 1, `${mirror}: one writing is a pool`);
            assert.deepEqual(written.lines, WRITING[mirror].filter((one) => checkLine(one, mirror, terms, unknownOf('en')).ok).slice(0, 10));
            assert.equal(written.model, modelFor(mirror));
            assert.equal(written.reserved, 0);
            assert.equal(written.faults, 0);
            assert.equal(ai.calls[0].model, modelFor(mirror));
            assert.equal(ai.calls[0].input.max_tokens, linesCall(mirror).max_tokens);
            assert.equal(ai.calls[0].input.messages[0].role, 'system');
            assert.ok(String(ai.calls[0].input.messages[0].content).includes('the kitchen at night'));
        }
    });

    it('a writing short of a pool is followed by another, and by a third at most; the reserve tops up what is still short, and a call that does not come is counted', async () => {
        const short = SIX.slice(0, 4).concat(['The clock on the wall', 'a b c d e f g']);
        const ai = fakeAi([answer(short), answer(short.map((one) => one.toUpperCase())), answer(short), answer(SIX)]);
        const written = await writeLines(ai, 'en', 'count', TOY.count, 'the kitchen at night');
        assert.equal(ai.calls.length, 3, 'asked three times at most');
        assert.equal(ai.pending, 1, 'the fourth answer was never asked for');
        assert.equal(written.lines.length, 10, 'four, four said again in another case being the same, and six of the reserve');
        assert.equal(written.reserved, 6);
        assert.equal(written.faults, 0);
        // A call that throws is a writing that did not come.
        const faulty = fakeAi([new Error('the model said nothing'), answer(SIX.slice(0, 12))]);
        const again = await writeLines(faulty, 'en', 'count', TOY.count);
        assert.equal(faulty.calls.length, 2);
        assert.equal(again.faults, 1);
        assert.deepEqual(again.lines, SIX.slice(0, 10));
        // Nothing comes at all: the reserve alone, and fewer than a pool.
        const silent = fakeAi([new Error('silence'), new Error('silence'), new Error('silence')]);
        const alone = await writeLines(silent, 'en', 'lipogram', { first: 'If', forbidden: 'q' }, '', unknownOf('en'));
        assert.equal(silent.calls.length, 3);
        assert.equal(alone.faults, 3);
        assert.deepEqual(alone.lines, []);
        assert.equal(alone.reserved, 0);
    });

    it('his poem is the first six of the pool in the order he wrote them', () => {
        assert.deepEqual(hisPoem(SIX.slice(0, 10)), [0, 1, 2, 3, 4, 5]);
        assert.deepEqual(hisPoem(['a', 'b', 'c']), [0, 1, 2]);
        assert.deepEqual(hisPoem([]), []);
    });
});

describe('miroir server flow: a pool a day, a poem a day in each mirror', () => {
    it('writes the day’s pool once, whoever asks first; whoever arrives meanwhile waits for it; and it comes to a page in the order it is shown, and nothing else', async () => {
        const db = new SqliteD1();
        const ai = fakeAi([answer(SIX), answer(SIX)]);
        const row = await ensureMiroirPool(db, ai, DAY, 'en', 'count', ASSETS);
        assert.equal(row.mirror, 'count');
        assert.equal(row.model, SAPPHO_MODEL);
        assert.equal(Number(row.reserved), 0);
        assert.equal(ai.calls.length, 1, 'written once');
        const kept = JSON.parse(String(row.lines));
        assert.deepEqual(kept, SIX.slice(0, 10));
        assert.deepEqual(JSON.parse(String(row.shown)), shownOrder(DAY, 'en', 'count'));
        assert.equal(row.subject, miroirSubject(DAY, 'en', 'count'));
        assert.equal(JSON.parse(String(row.terms)).first, miroirTerms(DAY, 'en').first);
        // Read again: nothing is asked.
        assert.deepEqual(await ensureMiroirPool(db, ai, DAY, 'en', 'count', ASSETS), row);
        assert.equal(ai.calls.length, 1);
        // Two at once: one writing.
        const both = await Promise.all([ensureMiroirPool(db, fakeAi([answer(SIX)]), DAY, 'es', 'count', ASSETS), ensureMiroirPool(db, fakeAi([answer(SIX)]), DAY, 'es', 'count', ASSETS)]);
        assert.equal(new Set(both.map((one) => one.id)).size, 1);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_pools'), 2);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM day_locks WHERE name LIKE ?', 'miroir:%'), 0, 'no lock is left behind');
        assert.equal((await readMiroirPool(db, DAY, 'es', 'count')).subject, miroirSubject(DAY, 'es', 'count'), 'another language, another subject');
        // A letter left out, on another day without that letter, is the thinking model's, asked of the language's table.
        const [noE] = daysWithout('en', 'e').filter((day) => day !== DAY);
        await ensureMiroirPool(db, fakeAi([answer(NO_E)]), noE, 'en', 'lipogram', ASSETS);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_pools'), 3);
        const letter = await readMiroirPool(db, noE, 'en', 'lipogram');
        assert.equal(letter.model, THINKING_MODEL);
        assert.deepEqual(JSON.parse(String(letter.lines)), NO_E.slice(0, 10));
        assert.equal(JSON.parse(String(letter.terms)).forbidden, 'e');
        // A word to begin with, on its day.
        const ifDay = dayOfWord('en', 'If');
        await ensureMiroirPool(db, fakeAi([answer(IF)]), ifDay, 'en', 'first', ASSETS);
        assert.deepEqual(JSON.parse(String((await readMiroirPool(db, ifDay, 'en', 'first')).lines)), IF.slice(0, 10));
        assert.deepEqual(Object.keys(await readMiroirPools(db, DAY, 'en')).sort(), ['count']);
        assert.equal(await readMiroirPool(db, dayAfter(29), 'en', 'first'), null, 'a day not come to is not written');

        // What a page may have: the lines in the order shown, the terms, the subject — not the order they were kept in.
        const view = poolView(row);
        assert.deepEqual(Object.keys(view).sort(), ['lines', 'mirror', 'subject', 'terms']);
        assert.deepEqual(view.lines, shownOf(SIX.slice(0, 10)));
        assert.equal(view.mirror, 'count');
        assert.equal(view.subject, miroirSubject(DAY, 'en', 'count'));
        assert.deepEqual(view.terms, miroirTerms(DAY, 'en'));
        assert.notDeepEqual(view.lines, SIX.slice(0, 10), 'the page does not see the order the lines were kept in');
    });

    it('a pool that cannot be made is refused with why, and nothing is kept of it; without an engine, nothing is written', async () => {
        const db = new SqliteD1();
        const [noE, noE2] = daysWithout('en', 'e');
        // Three writings that hold nothing, and a reserve of seven: short of a pool.
        const nothing = ['The evening settles in'];
        await assert.rejects(ensureMiroirPool(db, fakeAi([answer(nothing), answer(nothing), answer(nothing)]), noE, 'en', 'lipogram', ASSETS), refused('pool_failed', 503));
        assert.equal(await readMiroirPool(db, noE, 'en', 'lipogram'), null);
        await assert.rejects(ensureMiroirPool(db, null, DAY, 'en', 'count'), refused('no_engine', 503));
        await assert.rejects(ensureMiroirPool(db, fakeAi(), DAY, /** @type {'en'} */ ('de'), 'count'), refused('bad_locale', 400));
        await assert.rejects(ensureMiroirPool(db, fakeAi(), DAY, 'en', 'echo'), refused('bad_mirror', 400));
        // The table of words is asked of a pool too: a line that loses its letters is thrown away, and the reserve fills its place.
        const loose = [...NO_E.slice(0, 9), 'Fog rolls in across tht bay'];
        const strict = await ensureMiroirPool(db, fakeAi([answer(loose)]), noE2, 'en', 'lipogram', ASSETS);
        assert.equal(JSON.parse(String(strict.lines)).some((/** @type {string} */ line) => line.includes('tht bay')), false);
        assert.equal(Number(strict.reserved), 1);
        // Without the assets to read a table from, the letters alone count.
        const lenient = await ensureMiroirPool(db, fakeAi([answer(loose)]), daysWithout('en', 'e')[2], 'en', 'lipogram');
        assert.equal(JSON.parse(String(lenient.lines)).some((/** @type {string} */ line) => line.includes('tht bay')), true);
        assert.equal(Number(lenient.reserved), 0);
    });

    it('keeps one poem a day in each mirror, six places of the pool as it is shown; the second is refused; Gulliver’s poem comes with it and not before', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await addPool(db);
        const shown = shownOf(SIX.slice(0, 10));
        assert.deepEqual(await readMiroirEntries(db, 'alice', DAY, 'en'), []);
        assert.equal(await miroirStatus(db, 'alice', DAY, 'en'), null);
        // Nothing of Gulliver's is among what the page was given before any poem was sent.
        assert.equal('gulliver' in poolView(/** @type {any} */ (await readMiroirPool(db, DAY, 'en', 'count'))), false);

        const { entry, gulliver, days } = await submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', order: [9, 0, 5, 3, 7, 1] });
        assert.deepEqual(entry.poem, [9, 0, 5, 3, 7, 1].map((place) => shown[place]));
        assert.deepEqual(entry.order, [10, 1, 6, 4, 8, 2]);
        assert.equal(entry.mirror, 'count');
        assert.equal(entry.replay, 1);
        assert.equal(entry.choice, '');
        assert.deepEqual(days.map((one) => one.mirror), ['count']);
        assert.deepEqual(await miroirStatus(db, 'alice', DAY, 'en'), { played: 1, total: 3 });
        // His poem: the first six lines as they were kept, with the place each had in the pool as shown.
        assert.deepEqual(gulliver.poem, SIX.slice(0, 6));
        assert.deepEqual(
            gulliver.order,
            SIX.slice(0, 6).map((line) => shown.indexOf(line) + 1)
        );
        assert.deepEqual(gulliver, gulliversPoem(/** @type {any} */ (await readMiroirPool(db, DAY, 'en', 'count'))));

        await assert.rejects(submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] }), refused('already_submitted', 409));
        // Two sends at once: one is kept.
        await addPool(db, { mirror: 'first', lines: IF.slice(0, 10) });
        const both = await Promise.allSettled([
            submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'first', order: [0, 1, 2, 3, 4, 5] }),
            submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'first', order: [5, 4, 3, 2, 1, 0] })
        ]);
        assert.equal(both.filter((one) => one.status === 'fulfilled').length, 1);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_entries WHERE user_id = ?', 'alice'), 2);
        // The mirrors in their order, the lightest first.
        await addPool(db, { mirror: 'lipogram', lines: NO_E.slice(0, 10) });
        await submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'lipogram', order: [0, 1, 2, 3, 4, 5] });
        assert.deepEqual((await readMiroirEntries(db, 'alice', DAY, 'en')).map((one) => one.mirror), ['count', 'first', 'lipogram']);
        assert.deepEqual(await miroirStatus(db, 'alice', DAY, 'en'), { played: 3, total: 3 });
        // Another day keeps its own.
        const tomorrow = dayAfter(1);
        await addPool(db, { day: tomorrow });
        const next = await submitMiroir(db, { userId: 'alice', locale: 'en', day: tomorrow, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        assert.equal(next.entry.date, tomorrow);
        assert.equal((await readMiroirEntries(db, 'alice', DAY, 'en')).length, 3);
    });

    it('refuses what does not hold — a language or a mirror the site does not have, a poem that is not six distinct places — and a mirror whose pool is not written', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await addPool(db);
        const send = (/** @type {unknown} */ order, /** @type {unknown} */ mirror = 'count', /** @type {unknown} */ locale = 'en') =>
            submitMiroir(db, { userId: 'alice', locale: /** @type {'en'} */ (locale), day: DAY, mirror, order });
        for (const bad of [[0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, 4], [0, 1, 2, 3, 4, 10], [0, 1, 2, 3, 4, -1], '012345', null, undefined, {}, [0, 1, 2, 3, 4, 'x'], [0, 1, 2, 3, 4, 1.5]]) {
            await assert.rejects(send(bad), refused('bad_order', 400), JSON.stringify(bad));
        }
        // The numbers of places as text are places.
        assert.equal((await send(['0', '1', '2', '3', '4', '5'])).entry.order.length, 6);
        await assert.rejects(send([0, 1, 2, 3, 4, 5], 'echo'), refused('bad_mirror', 400));
        await assert.rejects(send([0, 1, 2, 3, 4, 5], null), refused('bad_mirror', 400));
        await assert.rejects(send([0, 1, 2, 3, 4, 5], 'count', 'de'), refused('bad_locale', 400));
        await assert.rejects(send([0, 1, 2, 3, 4, 5], 'lipogram'), refused('pool_missing', 503));
        await assert.rejects(send([0, 1, 2, 3, 4, 5], 'count', 'es'), refused('pool_missing', 503));
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_entries'), 1, 'only the one that holds is kept');
    });

    it('the day is counted by language, and the day’s word may be two', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        const french = ['Bien que la nuit tombe, le port reste éveillé', 'Bien que le four soit éteint, le pain est chaud', 'Bien que personne ne parle, la cuisine est pleine', 'Bien que le vent souffle, la lampe tient bon', 'Bien que le café refroidisse, on reste à table', 'Bien que la pluie tombe, le marché ouvre', 'Bien que le chat dorme, la maison veille', 'Bien que le train soit en retard, on l’attend', 'Bien que l’hiver arrive, le jardin respire', 'Bien que le jour se lève, la lune regarde'];
        await addPool(db, { locale: 'fr', mirror: 'first', lines: french, terms: { first: 'Bien que', forbidden: 'e' }, subject: 'le café du coin' });
        const sent = await submitMiroir(db, { userId: 'alice', locale: 'fr', day: DAY, mirror: 'first', order: [0, 1, 2, 3, 4, 5] });
        assert.deepEqual(sent.entry.poem, shownOrder(DAY, 'fr', 'first').slice(0, 6).map((place) => french[place]));
        assert.deepEqual(await miroirStatus(db, 'alice', DAY, 'fr'), { played: 1, total: 3 });
        assert.equal(await miroirStatus(db, 'alice', DAY, 'en'), null, 'nothing in English');
        assert.deepEqual(await readMiroirEntries(db, 'alice', DAY, 'en'), []);
    });

    it('a guest may send the day’s poems, bounded by the address: ten guests behind one address, each with their three', async () => {
        const db = new SqliteD1();
        await addPool(db);
        let sent = 0;
        for (let i = 0; i < MIROIR.anonDailyIpLimit; i++) {
            await submitMiroir(db, { userId: `anon:${String(i).padStart(8, '0')}`, locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5], anonymousIpHash: 'one-address' });
            sent++;
        }
        assert.equal(sent, 30);
        await assert.rejects(submitMiroir(db, { userId: 'anon:overflow', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5], anonymousIpHash: 'one-address' }), refused('miroir_limit', 429));
        await submitMiroir(db, { userId: 'anon:elsewhere', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5], anonymousIpHash: 'another-address' });
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_entries WHERE user_id = ?', 'anon:overflow'), 0, 'a refused poem is not kept');
    });
});

describe('miroir: poems made again', () => {
    it('come only after the day’s poem, each numbered in turn — none skipped, none twice — and are never among the day’s', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await addPool(db);
        await assert.rejects(prepareMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count' }), refused('first_poem_first', 409));
        await assert.rejects(submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 2, order: [0, 1, 2, 3, 4, 5] }), refused('first_poem_first', 409));
        await submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        // Asked for twice, the number is the same; nothing is written until a poem is.
        assert.deepEqual(await prepareMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count' }), { mirror: 'count', replay: 2 });
        assert.deepEqual(await prepareMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count' }), { mirror: 'count', replay: 2 });
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_entries'), 1);
        await assert.rejects(submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 3, order: [0, 1, 2, 3, 4, 5] }), refused('no_poem', 409));
        const again = await submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 2, order: [9, 8, 7, 6, 5, 4] });
        assert.equal(again.entry.replay, 2);
        assert.deepEqual(again.entry.order, [10, 9, 8, 7, 6, 5]);
        assert.deepEqual(again.gulliver.poem, SIX.slice(0, 6), 'his poem is the same: it is the pool’s');
        assert.deepEqual((await readMiroirEntries(db, 'alice', DAY, 'en')).map((one) => one.replay), [1], 'the one made again is never among the day’s');
        assert.deepEqual(await miroirStatus(db, 'alice', DAY, 'en'), { played: 1, total: 3 });
        // One just made may be sent again as it stands (it stays the player's); a number beyond the next is no poem.
        await submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 2, order: [0, 1, 2, 3, 4, 5] }).catch(() => undefined);
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_entries WHERE replay = 2'), 1, 'the number 2 is taken once');
        await assert.rejects(submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 4, order: [0, 1, 2, 3, 4, 5] }), refused('no_poem', 409));
        await assert.rejects(submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 1, order: [0, 1, 2, 3, 4, 5] }), refused('no_poem', 409));
        await assert.rejects(submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 'x', order: [0, 1, 2, 3, 4, 5] }), refused('no_poem', 409));
        await assert.rejects(prepareMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'echo' }), refused('bad_mirror', 400));
        await assert.rejects(prepareMiroirReplay(db, { userId: 'alice', locale: /** @type {'en'} */ ('de'), day: DAY, mirror: 'count' }), refused('bad_locale', 400));
    });

    it('are bounded in a day — thirty for a player in a mirror, far more for an address — and take no slot of the day’s', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await addPool(db);
        await submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        for (let replay = 2; replay <= MIROIR.replaysPerDay + 1; replay++) {
            assert.equal((await prepareMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count' })).replay, replay);
            await submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay, order: [0, 1, 2, 3, 4, 5] });
        }
        await assert.rejects(prepareMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count' }), refused('again_limit', 429));
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_entries WHERE user_id = ?', 'alice'), MIROIR.replaysPerDay + 1);
        // An address may open far more: players behind one address are many, and each has their thirty.
        const db2 = new SqliteD1();
        addUser(db2, 'bob');
        await addPool(db2);
        await submitMiroir(db2, { userId: 'bob', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        let asks = 0;
        for (; asks < MIROIR.replaysPerAddress; asks++) await prepareMiroirReplay(db2, { userId: 'bob', locale: 'en', day: DAY, mirror: 'count', anonymousIpHash: 'behind-one-address' });
        assert.equal(asks, MIROIR.replaysPerAddress);
        assert.ok(MIROIR.replaysPerAddress >= MIROIR.replaysPerDay * 9, 'far above what the players behind one address make');
        await assert.rejects(prepareMiroirReplay(db2, { userId: 'bob', locale: 'en', day: DAY, mirror: 'count', anonymousIpHash: 'behind-one-address' }), refused('again_limit', 429));
        assert.equal(count(db2, 'SELECT hits AS n FROM smuggle_guest_limits WHERE ip_hash = ?', 'behind-one-address'), MIROIR.replaysPerAddress + 1, 'a refused ask counts one');
        // And a poem sent again takes no slot of the day's.
        assert.equal(count(db2, 'SELECT COUNT(*) AS n FROM smuggle_guest_limits'), 1);
    });
});

describe('miroir: which of the two poems the player keeps', () => {
    it('is kept with the poem — their own or Gulliver’s — may be changed while the day lasts, and is refused for a poem the player never sent', async () => {
        const db = new SqliteD1();
        addUser(db, 'alice');
        await addPool(db);
        await assert.rejects(keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', choice: 'mine' }), refused('no_poem', 409));
        await submitMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        const mine = await keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', choice: 'mine' });
        assert.equal(mine.choice, 'mine');
        assert.equal((await readMiroirEntries(db, 'alice', DAY, 'en'))[0].choice, 'mine');
        assert.equal((await keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 1, choice: 'gulliver' })).choice, 'gulliver', 'it may be changed');
        assert.equal((await readMiroirEntries(db, 'alice', DAY, 'en'))[0].choice, 'gulliver');
        await assert.rejects(keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', choice: 'both' }), refused('bad_choice', 400));
        await assert.rejects(keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', choice: undefined }), refused('bad_choice', 400));
        await assert.rejects(keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 2, choice: 'mine' }), refused('no_poem', 409));
        await assert.rejects(keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'first', choice: 'mine' }), refused('no_poem', 409));
        await assert.rejects(keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'echo', choice: 'mine' }), refused('bad_mirror', 400));
        await assert.rejects(keepMiroir(db, { userId: 'alice', locale: /** @type {'en'} */ ('de'), day: DAY, mirror: 'count', choice: 'mine' }), refused('bad_locale', 400));
        // Of a poem made again too.
        const again = await submitMiroirReplay(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 2, order: [9, 8, 7, 6, 5, 4] });
        assert.equal(again.entry.choice, '');
        assert.equal((await keepMiroir(db, { userId: 'alice', locale: 'en', day: DAY, mirror: 'count', replay: 2, choice: 'gulliver' })).replay, 2);
        assert.equal((await readMiroirEntries(db, 'alice', DAY, 'en'))[0].choice, 'gulliver', 'the day’s poem keeps its own choice');
    });
});

describe('miroir: the card of a result', () => {
    /** The site’s words in a language, its holes filled, as the server’s own `say` says them. */
    const words = Object.fromEntries(['en', 'es', 'fr'].map((code) => [code, JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${code}.json`, import.meta.url), 'utf8'))]));
    /** @param {string} locale */
    const speaker =
        (locale) =>
        (/** @type {string} */ key, /** @type {Record<string, string | number>} */ values = {}) =>
            Object.entries(values).reduce((out, [name, value]) => out.split(`{${name}}`).join(String(value)), words[locale]?.[key] ?? words.en[key] ?? key);

    it('carries the mirrors played, the order of each poem and which of the two was kept — never a line of the pool, and never one made again', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana', { name: 'Ana' });
        await addPool(db);
        await addPool(db, { mirror: 'first', lines: IF.slice(0, 10) });
        const ask = /** @type {const} */ ({ userId: 'ana', name: 'Ana', game: 'miroir', origin: 'https://oulipo.party', day: DAY });
        assert.equal(await resultCard(db, { ...ask, locale: 'en', say: speaker('en') }), null, 'nothing before a poem is sent');
        await submitMiroir(db, { userId: 'ana', locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        await keepMiroir(db, { userId: 'ana', locale: 'en', day: DAY, mirror: 'count', choice: 'mine' });
        await submitMiroir(db, { userId: 'ana', locale: 'en', day: DAY, mirror: 'first', order: [9, 8, 7, 6, 5, 4] });
        await submitMiroirReplay(db, { userId: 'ana', locale: 'en', day: DAY, mirror: 'count', replay: 2, order: [9, 8, 7, 6, 5, 4] });

        const card = await resultCard(db, { ...ask, locale: 'en', say: speaker('en') });
        assert.ok(card);
        assert.equal(card.author, 'Ana');
        assert.equal(card.title, 'Mirror', 'the title of the game is the language’s own');
        assert.equal(card.roundKey, `${DAY}:en`);
        assert.equal(card.url, 'https://oulipo.party/miroir');
        assert.equal(card.image, 'https://oulipo.party/og/miroir-en.png');
        assert.deepEqual(card.fields, []);
        assert.deepEqual(card.description.split('\n'), ['● Six words · 1·2·3·4·5·6 · I keep mine', '●● First word · 10·9·8·7·6·5']);
        for (const line of [...SIX, ...IF]) assert.ok(!card.description.includes(line), `a line of the pool is on the card: ${line}`);

        // The card is of the poems kept in the language it is asked in, and says them in that language.
        assert.equal(await resultCard(db, { ...ask, locale: 'fr', say: speaker('fr') }), null, 'nothing in a language nothing was sent in');
        await addPool(db, { locale: 'fr' });
        await submitMiroir(db, { userId: 'ana', locale: 'fr', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        await keepMiroir(db, { userId: 'ana', locale: 'fr', day: DAY, mirror: 'count', choice: 'mine' });
        const french = await resultCard(db, { ...ask, locale: 'fr', say: speaker('fr') });
        assert.equal(french?.title, 'Miroir');
        assert.deepEqual(french?.description.split('\n'), ['● Six mots · 1·2·3·4·5·6 · je garde le mien']);
    });
});

describe('miroir: a guest’s poems come to their account', () => {
    it('move with a guest onto the account they open; where the account already has that day, language, mirror and number, the guest’s goes', async () => {
        const db = new SqliteD1();
        addUser(db, 'ana');
        const guest = 'anon:11111111-1111-4111-8111-111111111111';
        await addPool(db);
        await addPool(db, { day: dayAfter(1) });
        await submitMiroir(db, { userId: guest, locale: 'en', day: DAY, mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        await submitMiroirReplay(db, { userId: guest, locale: 'en', day: DAY, mirror: 'count', replay: 2, order: [9, 8, 7, 6, 5, 4] });
        await submitMiroir(db, { userId: 'ana', locale: 'en', day: DAY, mirror: 'count', order: [5, 4, 3, 2, 1, 0] });
        await submitMiroir(db, { userId: guest, locale: 'en', day: dayAfter(1), mirror: 'count', order: [0, 1, 2, 3, 4, 5] });
        await claimAnonymousWork(db, guest, 'ana');
        assert.equal(count(db, 'SELECT COUNT(*) AS n FROM miroir_entries WHERE user_id = ?', guest), 0);
        // The account's day's poem stayed its own; the guest's went. The poem made again and the other day's came over.
        assert.deepEqual(
            db.rows('SELECT miroir_date, replay FROM miroir_entries WHERE user_id = ? ORDER BY miroir_date, replay', 'ana').map((row) => [row.miroir_date, Number(row.replay)]),
            [[DAY, 1], [DAY, 2], [dayAfter(1), 1]]
        );
        assert.deepEqual((await readMiroirEntries(db, 'ana', DAY, 'en'))[0].order, [6, 5, 4, 3, 2, 1]);
    });
});

describe('miroir: the routes and the table', () => {
    it('the routes of the day’s Miroir are four — prepare, submit, again, keep — and beside them stand the room’s (tests/miroir-room.test.js)', () => {
        assert.deepEqual(readdirSync(new URL('../src/routes/api/miroir', import.meta.url)).sort(), ['again', 'keep', 'prepare', 'room', 'submit']);
        for (const route of ['again', 'keep', 'prepare', 'submit']) assert.ok(readdirSync(new URL(`../src/routes/api/miroir/${route}`, import.meta.url)).includes('+server.js'));
    });

    it('the migration that the tests read is the one the Worker is given', () => {
        const sql = readFileSync(new URL('../migrations/0029_miroir.sql', import.meta.url), 'utf8');
        assert.match(sql, /CREATE TABLE IF NOT EXISTS miroir_pools/);
        assert.match(sql, /CREATE TABLE IF NOT EXISTS miroir_entries/);
        assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS miroir_entries_player\s+ON miroir_entries \(user_id, miroir_date, locale, mirror, replay\)/);
        assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS miroir_pools_day\s+ON miroir_pools \(miroir_date, locale, mirror\)/);
        const db = new SqliteD1();
        const columns = (/** @type {string} */ table) => db.rows(`PRAGMA table_info(${table})`).map((row) => row.name);
        assert.deepEqual(columns('miroir_pools'), ['id', 'locale', 'miroir_date', 'mirror', 'terms', 'subject', 'lines', 'shown', 'model', 'reserved', 'created_at']);
        assert.deepEqual(columns('miroir_entries'), ['id', 'user_id', 'locale', 'miroir_date', 'mirror', 'replay', 'places', 'poem', 'choice', 'created_at', 'updated_at']);
    });
});
