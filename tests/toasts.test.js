// What any part of the site may say for a moment at the foot of the page
// (src/lib/toasts.js): one list, at most three standing, each gone in time.
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

import { AT_MOST, LEAVE_MS, TOAST_MS, leave, toast, toasts } from '../src/lib/toasts.js';

describe('the toasts of the page', () => {
    /** What stands now. */
    const standing = () => {
        let now = /** @type {{ id: number, text: string, kind: string, leaving: boolean }[]} */ ([]);
        const off = toasts.subscribe((list) => (now = list));
        off();
        return now;
    };
    /** The clock of the page runs by hand from here on. */
    const byHand = () => mock.timers.enable({ apis: ['setTimeout'] });
    const own = (id) => standing().find((one) => one.id === id);

    it('a toast stands at once, with its kind, and is drawn as text', () => {
        byHand();
        const id = toast('Bo locked a piece', 'info');
        assert.ok(id > 0);
        assert.deepEqual([own(id)?.text, own(id)?.kind, own(id)?.leaving], ['Bo locked a piece', 'info', false]);
        mock.timers.reset();
    });

    it('nothing is said for nothing', () => {
        byHand();
        assert.equal(toast('   '), 0);
        assert.equal(toast(''), 0);
        mock.timers.reset();
    });

    it('at most three stand; the oldest makes room', () => {
        byHand();
        const ids = ['two', 'three', 'four', 'five'].map((said) => toast(said));
        assert.equal(AT_MOST, 3);
        assert.deepEqual(
            ids.map((id) => Boolean(own(id))),
            [false, true, true, true],
            'the first is gone, the last three stand'
        );
        assert.deepEqual(own(ids[3])?.text, 'five');
        mock.timers.reset();
    });

    it('one goes by itself when its time is up', () => {
        byHand();
        const id = toast('a piece was locked');
        mock.timers.tick(TOAST_MS - 10);
        assert.equal(own(id)?.leaving, false, 'still standing a moment before its time');
        mock.timers.tick(20);
        assert.equal(own(id)?.leaving, true, 'on its way out');
        mock.timers.tick(LEAVE_MS + 10);
        assert.equal(own(id), undefined, 'gone');
        mock.timers.reset();
    });

    it('one may be let go before its time, and letting it go twice is nothing', () => {
        byHand();
        const id = toast('the clock was stopped', 'bad');
        leave(id);
        leave(id);
        assert.deepEqual([own(id)?.text, own(id)?.kind, own(id)?.leaving], ['the clock was stopped', 'bad', true]);
        mock.timers.tick(LEAVE_MS + 10);
        assert.equal(own(id), undefined);
        // Letting go of what is not there is nothing either.
        leave(id);
        mock.timers.reset();
    });
});
