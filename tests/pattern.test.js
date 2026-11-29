// The wager's stepping patterns: node --test tests/pattern.test.js
// The slider says how many words; the pattern says which ones. Both are
// deterministic — nothing here is random.
import test from 'node:test';
import assert from 'node:assert/strict';

import { isPattern, patternPick } from '../src/lib/pattern.js';

const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't'];

test('in order takes the first ones; every second and third step through the whole piece', () => {
    const first = LETTERS.slice(0, 6);
    assert.deepEqual(patternPick(LETTERS, 'order').slice(0, 6), first);
    assert.deepEqual(patternPick(LETTERS, 'every2').slice(0, 4), ['b', 'd', 'f', 'h']);
    assert.deepEqual(patternPick(LETTERS, 'every3').slice(0, 4), ['c', 'f', 'i', 'l']);
});

test('fibonacci walks 1, 2, 3, 5, 8, 13… and the powers walk 1, 2, 4, 8, 16…', () => {
    const fib = patternPick(LETTERS, 'fibonacci');
    assert.deepEqual(fib, ['a', 'b', 'c', 'e', 'h', 'm'], 'the walk stops when the position runs past the piece');
    const powers = patternPick(LETTERS, 'powers');
    assert.deepEqual(powers.slice(0, 5), ['a', 'b', 'd', 'h', 'p']);
    // A short piece simply stops when the walk runs past its end.
    assert.deepEqual(patternPick(['x', 'y'], 'fibonacci'), ['x', 'y']);
    assert.deepEqual(patternPick(['x', 'y'], 'powers'), ['x', 'y']);
});

test('the same count under different patterns names different words', () => {
    const four = {
        order: patternPick(LETTERS, 'order').slice(0, 4),
        every2: patternPick(LETTERS, 'every2').slice(0, 4),
        fibonacci: patternPick(LETTERS, 'fibonacci').slice(0, 4)
    };
    assert.notDeepEqual(four.order, four.every2);
    assert.notDeepEqual(four.every2, four.fibonacci);
    assert.equal(four.every2.length, 4);
});

test('the picker knows its patterns and nothing else', () => {
    for (const pattern of ['order', 'every2', 'every3', 'fibonacci', 'powers']) assert.equal(isPattern(pattern), true);
    assert.equal(isPattern('random'), false);
    assert.equal(isPattern(undefined), false);
});
