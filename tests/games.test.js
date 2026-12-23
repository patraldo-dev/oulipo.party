// Tests for the list of the games (games.js): the standing order, the words each
// game is named by in the three dictionaries, the pages they lead to against
// the sitemap, the part of the day the greeting names, and the date a card says.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { BETA, GAMES, dayLine, partOfDay } from '../src/lib/games.js';
import { SITEMAP_PAGES } from '../src/lib/server/sitemap.js';

const words = (lang) => JSON.parse(readFileSync(new URL(`../src/lib/i18n/locales/${lang}.json`, import.meta.url), 'utf8'));

describe('the games, as the site lists them', () => {
    it('are nine, in the standing order, and each leads to its own page', () => {
        assert.deepEqual(
            GAMES.map((one) => one.id),
            ['smuggle', 'sneak', 'vanish', 'duel', 'siege', 'basta', 'snowball', 'miroir', 'ruleta']
        );
        assert.deepEqual(
            GAMES.map((one) => one.href),
            ['/smuggle', '/sneakle', '/vanish', '/duel', '/siege', '/basta', '/snowball', '/miroir', '/ruleta']
        );
        assert.equal(new Set(GAMES.map((one) => one.href)).size, GAMES.length, 'no two games share a page');
    });

    it('the page of games and the sitemap name the same pages, in the same order', () => {
        assert.equal(SITEMAP_PAGES[0].path, '/', 'the page of games comes first');
        assert.deepEqual(SITEMAP_PAGES.slice(1, 1 + GAMES.length).map((one) => one.path), GAMES.map((one) => one.href));
    });

    for (const lang of ['en', 'es', 'fr']) {
        it(`${lang}: every game is named, said and shortened by the dictionary, and the page and the menu have their words`, () => {
            const dictionary = words(lang);
            for (const game of GAMES) {
                for (const key of [game.title, game.tagline, game.short]) assert.ok(dictionary[key], `${lang}: ${key}`);
            }
            for (const key of [
                'hub.title',
                'hub.beta',
                'hub.greeting_morning',
                'hub.greeting_afternoon',
                'hub.greeting_evening',
                'hub.lede',
                'hub.switch',
                'hub.switch_short'
            ]) {
                assert.ok(dictionary[key], `${lang}: ${key}`);
            }
        });
    }

    it('the six that came after the first three are still being worked on, and marked so', () => {
        assert.deepEqual([...BETA], ['duel', 'siege', 'basta', 'snowball', 'miroir', 'ruleta']);
        for (const one of BETA) assert.ok(GAMES.some((game) => game.id === one), `${one} is a game`);
    });
});

describe('the greeting of the page of games', () => {
    const at = (hour) => partOfDay(new Date(Date.UTC(2026, 11, 23, hour)), 'UTC');

    it('is morning until noon, afternoon until seven, and evening after', () => {
        assert.equal(at(0), 'morning');
        assert.equal(at(11), 'morning');
        assert.equal(at(12), 'afternoon');
        assert.equal(at(18), 'afternoon');
        assert.equal(at(19), 'evening');
        assert.equal(at(23), 'evening');
    });

    it('follows the hour of the place asked for', () => {
        // Three in the afternoon of the world is still the morning in Mexico City, where the site keeps its days.
        assert.equal(partOfDay(new Date(Date.UTC(2026, 11, 23, 15)), 'America/Mexico_City'), 'morning');
        assert.equal(partOfDay(new Date(Date.UTC(2026, 11, 23, 15)), 'UTC'), 'afternoon');
    });
});

describe('the date a card says when nothing is going on', () => {
    it('is the weekday, the day and the month, short, in the language of the page', () => {
        assert.equal(dayLine('2026-12-23', 'en'), 'Wed, Dec 23');
        assert.equal(dayLine('2026-12-23', 'es'), 'mié, 23 dic');
        assert.equal(dayLine('2026-12-23', 'fr'), 'mer. 23 déc.');
    });

    it('is the day itself when it cannot be read', () => {
        assert.equal(dayLine('soon', 'en'), 'soon');
        assert.equal(dayLine('', 'en'), '');
    });
});
