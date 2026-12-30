// What the timers say aloud (src/lib/sound.js): a sheet that opens rings
// once, a clock that runs out rings three times, and nothing between. The
// tones are the browser's own, so what is tested here is their score.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { tones } from '../src/lib/sound.js';

describe('the sound of the timers', () => {
    /** The notes of a ring, without their octaves: one per strike. @param {import('../src/lib/sound.js').Ring} kind */
    const notes = (kind) => tones(kind).filter((_, i) => i % 2 === 0);

    it('a clock stopped by a hand falls, and a challenge won rises', () => {
        const stop = notes('stop');
        assert.equal(stop.length, 2);
        assert.ok(stop[1].hz < stop[0].hz, 'the stop falls');
        const won = notes('won');
        assert.equal(won.length, 2);
        assert.ok(won[1].hz > won[0].hz, 'the challenge won rises');
        const lost = notes('lost');
        assert.ok(lost[1].hz < lost[0].hz, 'the challenge lost falls');
    });

    it('a result rises in three notes, a first place in four, each to a higher note than the last', () => {
        const resolve = notes('resolve');
        assert.equal(resolve.length, 3);
        assert.ok(resolve.every((one, i) => i === 0 || one.hz > resolve[i - 1].hz), 'three notes up');
        const win = notes('win');
        assert.equal(win.length, 4);
        assert.ok(win.every((one, i) => i === 0 || one.hz > win[i - 1].hz), 'four notes up');
        assert.ok(win.at(-1).hz > resolve.at(-1).hz, 'and higher than a result');
    });

    it('a message and an arrival are said once, softly, and in that order of loudness', () => {
        assert.equal(notes('pop').length, 1);
        assert.equal(notes('join').length, 2);
        assert.ok(notes('pop')[0].gain < notes('join')[0].gain, 'a message is softer than an arrival');
        assert.ok(notes('join')[0].gain < notes('open')[0].gain, 'and an arrival softer than a sheet opening');
    });

    it('a sheet that opens is one note with its octave under it', () => {
        const open = tones('open');
        assert.equal(open.length, 2);
        assert.ok(open.every((one) => one.at === 0));
        assert.ok(open[1].hz > open[0].hz, 'the second voice is the higher one');
        assert.ok(open[1].gain < open[0].gain, 'and the quieter one');
    });

    it('a clock that runs out rings three times, a moment apart', () => {
        const end = tones('end');
        const strikes = [...new Set(end.map((one) => one.at))];
        assert.equal(strikes.length, 3);
        assert.deepEqual(strikes, [...strikes].sort((a, b) => a - b));
        const gaps = strikes.slice(1).map((at, i) => at - strikes[i]);
        assert.ok(gaps.every((gap) => gap > 0.15 && gap < 0.4), `the dings follow one another: ${gaps.join(', ')}`);
    });

    it('a letter of Ruleta found is one ding, struck at once: the note a sheet opens on, shorter, and louder than a message', () => {
        const hit = tones('hit');
        assert.equal(hit.length, 2, 'a note with its octave under it');
        assert.ok(hit.every((one) => one.at === 0), 'nothing waits: the page strikes one for each place');
        assert.equal(hit[0].hz, tones('open')[0].hz, "the clock's own note");
        assert.ok(hit[0].gain > notes('pop')[0].gain, 'louder than a message');
        assert.ok(hit[0].seconds < tones('open')[0].seconds, 'shorter than a sheet opening, for places follow a tenth of a second apart');
    });

    it("the rule of Ruleta turns over on two low notes, the second a fifth above the first and held: no ding, for the cards are the dings", () => {
        const secret = notes('secret');
        assert.equal(secret.length, 2);
        assert.ok(secret[1].at > secret[0].at, 'the second follows the first, as a card turns');
        assert.ok(Math.abs(secret[1].hz / secret[0].hz - 1.5) < 0.01, 'a fifth up');
        assert.ok(secret[1].seconds > secret[0].seconds, 'and held');
        assert.ok(secret[1].hz < tones('hit')[0].hz, 'lower than a ding');
        assert.ok(secret[0].hz < notes('medal')[0].hz, 'and lower than a medal’s chord, which follows it');
    });

    it('every tone is short, soft and audible', () => {
        for (const kind of /** @type {const} */ (['open', 'end', 'stop', 'won', 'lost', 'join', 'pop', 'resolve', 'win', 'hit', 'secret'])) {
            for (const one of tones(kind)) {
                assert.ok(one.seconds > 0.05 && one.seconds < 0.6, `${kind}: ${one.seconds}s`);
                assert.ok(one.gain > 0.001 && one.gain < 0.2, `${kind}: gain ${one.gain}`);
                assert.ok(one.hz > 200 && one.hz < 5000, `${kind}: ${one.hz} Hz`);
                assert.ok(one.at >= 0);
            }
        }
    });
});
