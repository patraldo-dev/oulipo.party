// Unit tests for the carousel (the row of cards and Basta's wall): where a
// strip rests and where one step lands, and guards on the two strips that
// carry the placing into the page as a script of their own.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { restScroll, stepScroll } from '#lib/carousel.js';

// Six cards of 132, with 12 between them: where each one begins.
const PLACES = [0, 144, 288, 432, 576, 720];
/** Where a strip of `view` can be scrolled to at most: the cards end at 852. */
const most = (view) => 852 - view;
const ends = (index) => PLACES[index] + 132;

describe('carousel: where a strip rests', () => {
    it('rests at its start whenever the page’s own thing is seen whole from there', () => {
        for (const view of [720, 291]) {
            for (const index of [0, 1, 2].filter((one) => ends(one) <= view)) {
                assert.equal(restScroll(PLACES[index], ends(index), view, most(view)), 0, `view ${view}, thing ${index}`);
            }
        }
        assert.equal(restScroll(432, ends(3), 720, most(720)), 0, 'a fourth card is seen whole where 720 are shown');
    });

    it('moves just far enough for the page’s own thing, and no further than the end', () => {
        assert.equal(restScroll(288, ends(2), 291, most(291)), ends(2) - 291, 'the third card on a phone');
        assert.equal(restScroll(432, ends(3), 291, most(291)), ends(3) - 291, 'the fourth card on a phone');
        assert.equal(restScroll(432, ends(4), 291, most(291)), Math.min(ends(4) - 291, most(291)), 'never past the end');
    });

    it('ends with its last thing flush with what is shown, on a desk as on a phone', () => {
        // Nothing is left blank after the last card: the strip is scrolled as far as it goes.
        for (const view of [720, 291]) {
            const at = restScroll(PLACES[5], ends(5), view, most(view));
            assert.equal(at, most(view), `view ${view}`);
            assert.equal(ends(5) - at, view, `the last card ends where the window does (${view})`);
        }
    });

    it('leaves a strip that fits at its start', () => {
        assert.equal(restScroll(0, 700, 720, 0), 0);
        assert.equal(restScroll(600, 700, 720, 0), 0);
    });
});

describe('carousel: one step', () => {
    it('brings the next thing to stand where the first visible one does', () => {
        assert.equal(stepScroll(PLACES, 0, 1, most(291)), 144);
        assert.equal(stepScroll(PLACES, 144, 1, most(291)), 288);
        assert.equal(stepScroll(PLACES, 288, 1, most(291)), 432);
    });

    it('stops at the end, where the last thing stands flush', () => {
        assert.equal(stepScroll(PLACES, 432, 1, most(291)), most(291));
        assert.equal(stepScroll(PLACES, 0, 1, most(720)), most(720));
        assert.equal(stepScroll(PLACES, most(291), 1, most(291)), most(291));
    });

    it('goes back one thing at a time, from the end as from anywhere, and no further than the start', () => {
        assert.equal(stepScroll(PLACES, most(291), -1, most(291)), 432);
        assert.equal(stepScroll(PLACES, 432, -1, most(291)), 288);
        assert.equal(stepScroll(PLACES, most(720), -1, most(720)), 0, 'on a desk one step back from the end is the start');
        assert.equal(stepScroll(PLACES, 0, -1, most(291)), 0);
    });

    it('steps from wherever a hand left the strip', () => {
        assert.equal(stepScroll(PLACES, 200, 1, most(291)), 288);
        assert.equal(stepScroll(PLACES, 200, -1, most(291)), 144);
    });
});

describe('carousel: the strips in the page', () => {
    const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

    it('each strip carries the placing as a script of its own, right after itself, for its own thing', () => {
        for (const [path, own] of [
            ['src/lib/components/GameCards.svelte', "'.quiet-game.active'"],
            ['src/lib/components/BastaVariants.svelte', "'.basta-variant.active'"]
        ]) {
            const text = read(path);
            assert.equal(text.split('restTrack.toString()').length, 2, `${path}: the placing is written into the page once`);
            assert.ok(text.includes('(document.currentScript.parentElement,'), `${path}: the script is carried by the strip it places`);
            assert.ok(text.includes(`parentElement, ${own})`), `${path}: it places the strip for the page's own thing`);
        }
    });

    it('the placing stands alone, marks the strip placed, and never leaves room before the first thing or after the last', () => {
        const source = read('src/lib/carousel.js').split('export function restTrack(')[1].split('\n}\n')[0];
        assert.ok(source.includes("track.classList.add('placed')"), 'the strip is shown once placed');
        assert.ok(!/restScroll|stepScroll|stepTrack/.test(source), 'nothing from the file is named in it');
        assert.ok(!/style\.setProperty|--lead|style\.padding/.test(source), 'it gives the strip no room of its own');
    });

    it('the row and the wall keep no room of the old kind, and the carousel has its two arrows', () => {
        const css = read('src/app.css');
        assert.ok(!css.includes('.other-row.carries'), 'the row no longer widens to centre a card');
        assert.ok(!css.includes('var(--lead, 0px)'), 'nothing is laid before the first card and after the last');
        assert.ok(!css.includes('.other-row:not(.placed)'), 'the row itself is no longer hidden until placed');
        assert.ok(css.includes('.carousel-track:not(.placed)'), 'the carousel’s track is');
        assert.ok(css.includes('scrollbar-width: none'), 'and shows no scrollbar');
        assert.ok(/\.basta-wall \{[^}]*width: max-content;/.test(css), 'the wall is one line as long as its tiles');
        assert.ok(!/\.basta-wall \{[^}]*flex-wrap/.test(css), 'and does not wrap');
        const carousel = read('src/lib/components/Carousel.svelte');
        assert.equal(carousel.split('class="carousel-arrow ').length, 3, 'two arrows');
        assert.ok(carousel.includes('disabled={!canBack}') && carousel.includes('disabled={!canForward}'), 'each faint where the strip has nothing more to show');
        for (const lang of ['en', 'es', 'fr']) {
            const words = JSON.parse(read(`src/lib/i18n/locales/${lang}.json`));
            assert.ok(words['carousel.back'] && words['carousel.forward'], `${lang}: the arrows are named`);
        }
    });
});
