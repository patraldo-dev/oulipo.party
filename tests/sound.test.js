// What the timers say aloud (src/lib/sound.js): a sheet that opens rings
// once, a clock that runs out rings three times, and nothing between. The
// tones are the browser's own, so what is tested here is their score.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { tones } from '../src/lib/sound.js';

describe('the sound of the timers', () => {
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

    it('every tone is short, soft and audible', () => {
        for (const kind of /** @type {const} */ (['open', 'end'])) {
            for (const one of tones(kind)) {
                assert.ok(one.seconds > 0.05 && one.seconds < 0.4, `${kind}: ${one.seconds}s`);
                assert.ok(one.gain > 0.001 && one.gain < 0.2, `${kind}: gain ${one.gain}`);
                assert.ok(one.hz > 200 && one.hz < 5000, `${kind}: ${one.hz} Hz`);
                assert.ok(one.at >= 0);
            }
        }
    });
});
