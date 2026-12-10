// Tests for the arch of ink on the front page (arch.js): where it leaves the,// written name and where it lands, and the two shapes it takes — the arch for a,// name's end far from its landing, the bow for one almost under it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { archOfInk } from '../src/lib/oulipo/arch.js';

/** A desktop's page: the card of the game being played, and room to either side of the mark. */
const DESKTOP = { card: { left: -7, width: 149, bottom: 114.3 }, stageWidth: 720, room: { left: 300, right: 300 } };
/** A phone's, with the mark close to the left edge of the window. */
const PHONE = { card: { left: 134, width: 107, bottom: 102.2 }, stageWidth: 375, room: { left: 30, right: 300 } };

/** The path as the numbers it was written with: the mark, then each cubic's two handles and its end. */
function numbers(d) {
    return /** @type {number[]} */ (d.match(/-?\d+(?:\.\d+)?/g)?.map(Number));
}

/** Points along the path, so many to a cubic. */
function points(d, steps = 60) {
    const n = numbers(d);
    const out = [];
    for (let i = 2; i + 5 < n.length; i += 6) {
        for (let k = i === 2 ? 0 : 1; k <= steps; k++) {
            const t = k / steps;
            const u = 1 - t;
            const at = (x, y) => u * u * u * n[i - 2 + x] + 3 * u * u * t * n[i + x] + 3 * u * t * t * n[i + 2 + x] + t * t * t * n[i + 4 + x];
            out.push([at(0, 0), at(1, 1)]);
        }
    }
    return out;
}

/** The shape of a path, worked out from its points: how far it rises without rising, and how far it strays. */
function shape(mark, lands, d) {
    const side = Math.sign(mark[0] - lands[0]);
    // At a height, where the straight line from the mark to the landing stands.
    const chord = (y) => mark[0] + ((lands[0] - mark[0]) * (mark[1] - y)) / (mark[1] - lands[1]);
    const seen = points(d);
    let out = 0;
    let back = 0;
    let worstRise = 0;
    let lowest = seen[0][1];
    for (const [x, y] of seen.slice(1)) {
        out = Math.max(out, side * (x - chord(y)));
        // The stroke comes up straight into the landing, across a line that
        // may lean: its last stretch may cross that line, so only what lies
        // below it is held to the mark's side.
        if (y > lands[1] + (mark[1] - lands[1]) * 0.3) back = Math.max(back, -side * (x - chord(y)));
        worstRise = Math.max(worstRise, y - lowest);
        lowest = Math.max(lowest, y);
    }
    return { out, back, worstRise };
}

describe('arch of ink: where it starts and lands', () => {
    it('leaves from the mark and lands on the underside of the card, inside its width', () => {
        for (const page of [DESKTOP, PHONE]) {
            for (let x = 10; x < page.stageWidth; x += 9) {
                for (const y of [130, 240, 420]) {
                    const arch = archOfInk({ mark: [x, y], ...page });
                    const n = /** @type {number[]} */ (numbers(arch.d));
                    const where = `${x},${y}`;
                    assert.ok(Math.abs(n[0] - x) < 0.06 && Math.abs(n[1] - y) < 0.06, `starts at the mark ${where}`);
                    const [ex, ey] = n.slice(-2);
                    assert.ok(Math.abs(ey - (page.card.bottom - 1)) < 0.06, `lands on the underside ${where}`);
                    assert.ok(ex >= page.card.left + page.card.width * 0.2 - 0.06, `lands inside the card ${where}`);
                    assert.ok(ex <= page.card.left + page.card.width * 0.9 + 0.06, `lands inside the card ${where}`);
                    assert.ok(Math.abs(arch.lands[0] - ex) < 0.06 && Math.abs(arch.lands[1] - ey) < 0.06, `says where it lands ${where}`);
                }
            }
        }
    });

    it('is written as two cubics', () => {
        const arch = archOfInk({ mark: [400, 420], ...DESKTOP });
        assert.equal(arch.d.split(' C ').length - 1, 2);
        assert.ok(arch.d.startsWith('M '));
    });

    it('rises all the way: no part of the stroke comes back down by more than a hair', () => {
        for (const page of [DESKTOP, PHONE]) {
            for (let x = 10; x < page.stageWidth; x += 9) {
                for (const y of [130, 240, 420]) {
                    const mark = /** @type {[number, number]} */ ([x, y]);
                    const arch = archOfInk({ mark, ...page });
                    const { worstRise } = shape(mark, arch.lands, arch.d);
                    assert.ok(worstRise < 6, `at ${x},${y} the stroke comes back down ${worstRise.toFixed(1)} px`);
                }
            }
        }
    });
});

describe('arch of ink: the bow', () => {
    it('bows out toward the mark’s side of the landing when the mark is almost under it', () => {
        for (const page of [DESKTOP, PHONE]) {
            const under = page.card.left + page.card.width * 0.68;
            for (const dx of [-30, -10, 10, 30]) {
                for (const dy of [240, 420]) {
                    const mark = /** @type {[number, number]} */ ([under + dx, page.card.bottom + dy]);
                    const arch = archOfInk({ mark, ...page });
                    const where = `at ${mark[0].toFixed(0)},${mark[1].toFixed(0)}`;
                    assert.ok(arch.bow > 0.99, `is a bow ${where}`);
                    assert.equal(Math.sign(mark[0] - arch.lands[0]), dx < 0 ? -1 : 1);
                    const { out, back } = shape(mark, arch.lands, arch.d);
                    assert.ok(out >= 12, `bows out by ${out.toFixed(1)} px ${where}`);
                    assert.ok(out <= 96.5, `bows out no further than 96 px ${where}`);
                    assert.ok(back < 1, `never to the other side of the line ${where}`);
                }
            }
        }
    });

    it('grows less as the mark moves away from under the card, and gives way to the arch', () => {
        let last = 1;
        const bottom = PHONE.card.bottom;
        for (let dx = 0; dx <= 160; dx += 10) {
            const arch = archOfInk({ mark: [180 + dx, bottom + 300], ...PHONE });
            assert.ok(arch.bow <= last + 1e-9, `at ${dx} px the bow grew`);
            last = arch.bow;
        }
        assert.equal(last, 0);
        assert.ok(archOfInk({ mark: [180, bottom + 300], ...PHONE }).bow === 1);
        const half = archOfInk({ mark: [180 + 110, bottom + 300], ...PHONE });
        assert.ok(half.bow > 0 && half.bow < 1, 'between the two shapes the bow is shared out');
    });

    it('opens only into the room the window leaves on the mark’s side', () => {
        for (const side of [-1, 1]) {
            for (const room of [300, 60, 20, 6]) {
                const page = { ...DESKTOP, room: { left: side === -1 ? room : 300, right: side === 1 ? room : 300 } };
                for (const dy of [300, 420]) {
                    // A mark to one side of the card’s landing, well past the distance at which the landing steps away from it.
                    const mark = /** @type {[number, number]} */ ([94.3 + side * 50, DESKTOP.card.bottom + dy]);
                    const arch = archOfInk({ mark, ...page });
                    const seen = points(arch.d);
                    const left = Math.min(...seen.map(([x]) => x));
                    const right = Math.max(...seen.map(([x]) => x));
                    assert.ok(left >= mark[0] - page.room.left - 0.5, `room ${room} to the left: the stroke reaches ${left.toFixed(1)}`);
                    assert.ok(right <= mark[0] + page.room.right + 0.5, `room ${room} to the right: the stroke reaches ${right.toFixed(1)}`);
                    // With room to open into, it opens past the mark on its own side; with almost none, it only stays inside what there is.
                    if (room >= 20) assert.ok(side === -1 ? left < mark[0] - 1 : right > mark[0] + 1, `room ${room}: still a bow`);
                }
            }
        }
    });
});

describe('arch of ink: the arch', () => {
    /** The arch written out in full, for a mark far from its landing. */
    function archInFull(sx, sy, card, w) {
        const ey = card.bottom - 1;
        const rise = sy - ey;
        const k = 0.5523;
        let ex = card.left + card.width * 0.68;
        const reach = Math.min(40, card.width * 0.34);
        if (Math.abs(ex - sx) < reach) {
            const toward = ex === sx ? 1 : Math.sign(ex - sx);
            ex = Math.min(card.left + card.width * 0.9, Math.max(card.left + card.width * 0.2, sx + toward * reach));
        }
        const side = sx < ex ? -1 : 1;
        const r = Math.min(34, Math.max(12, rise * 0.12), Math.max(9, Math.abs(sx - ex) - 16));
        const ax = ex + side * r;
        const ay = ey + r;
        const lead = Math.max(10, (w - 24 - sx) * 0.4);
        const out = side === 1 ? Math.min(lead, Math.max(24, rise * 1.2)) : Math.min(lead, 24);
        const handle = Math.max(12, Math.abs(sx - ax) * 0.5);
        /** @param {number} value */
        const n = (value) => value.toFixed(1);
        return (
            `M ${n(sx)} ${n(sy)} C ${n(sx + out)} ${n(sy - rise * 0.62)}, ${n(ax + side * handle)} ${n(ay)}, ${n(ax)} ${n(ay)} ` +
            `C ${n(ax - side * k * r)} ${n(ay)}, ${n(ex)} ${n(ey + k * r)}, ${n(ex)} ${n(ey)}`
        );
    }

    it('is the same shape for every mark far from its landing, with no bow in it', () => {
        for (const page of [DESKTOP, PHONE]) {
            for (let x = 10; x < page.stageWidth; x += 9) {
                for (const y of [130, 240, 420]) {
                    const arch = archOfInk({ mark: [x, y], ...page });
                    const travel = Math.abs(x - arch.lands[0]);
                    if (travel / (y - page.card.bottom + 1) < 0.4) continue;
                    assert.equal(arch.bow, 0);
                    assert.equal(arch.d, archInFull(x, y, page.card, page.stageWidth));
                }
            }
        }
    });

    it('sweeps out from a mark close under the cards no further than it rises', () => {
        // A name written just under the row: its end lies a short way below the card and to the right of the landing.
        for (const rise of [30, 45, 60, 90, 140]) {
            const mark = /** @type {[number, number]} */ ([DESKTOP.card.left + DESKTOP.card.width + 30 + rise, DESKTOP.card.bottom + rise]);
            const arch = archOfInk({ mark, ...DESKTOP });
            const n = /** @type {number[]} */ (numbers(arch.d));
            assert.ok(Math.sign(n[0] - arch.lands[0]) === 1, `a mark to the right of the landing, ${rise}px under the card`);
            assert.ok(n[2] - n[0] <= Math.max(24, (rise + 1) * 1.2) + 0.1, `${rise}px under the card it sweeps out ${(n[2] - n[0]).toFixed(1)}px`);
        }
    });

    it('turns into the card from the far side, in a quarter circle that ends going straight up', () => {
        let turns = 0;
        for (const page of [DESKTOP, PHONE]) {
            // Marks well to the right of the landing, where the arch is the shape.
            for (const x of [page.stageWidth - 20, page.stageWidth - 120, page.stageWidth - 260]) {
                const mark = /** @type {[number, number]} */ ([x, 420]);
                const arch = archOfInk({ mark, ...page });
                if (arch.bow !== 0) continue;
                turns++;
                const n = /** @type {number[]} */ (numbers(arch.d));
                const [sx] = [n[0]];
                const [ax, ay] = [n[6], n[7]];
                const [ex, ey] = [n[12], n[13]];
                assert.ok(sx > ex);
                const k = 0.5523;
                const r = ay - ey;
                assert.ok(r > 0, 'the turn stands below the card');
                assert.ok(Math.abs(ax - (ex + r)) < 0.2, 'the turn is a quarter of a circle');
                assert.ok(Math.abs(n[8] - (ax - k * r)) < 0.2 && Math.abs(n[9] - ay) < 0.06, 'leaves the margin along it');
                assert.ok(Math.abs(n[10] - ex) < 0.06 && Math.abs(n[11] - (ey + k * r)) < 0.2, 'ends going straight up');
            }
        }
        assert.ok(turns >= 4, 'the sweep reached marks far enough for the arch');
    });

    it('arrives at its turn along the line the turn starts in, so the ink has no kink', () => {
        let joins = 0;
        for (const page of [DESKTOP, PHONE]) {
            for (let x = 10; x < page.stageWidth; x += 9) {
                for (const y of [130, 240, 420]) {
                    const arch = archOfInk({ mark: [x, y], ...page });
                    const n = /** @type {number[]} */ (numbers(arch.d));
                    const [cx, cy] = [n[6], n[7]];
                    const [ex, ey] = [n[12], n[13]];
                    if (Math.hypot(cx - ex, cy - ey) < 2) continue;
                    joins++;
                    const into = Math.hypot(cx - n[4], cy - n[5]);
                    const outOf = Math.hypot(n[8] - cx, n[9] - cy);
                    const arrive = Math.atan2(cy - n[5], cx - n[4]);
                    const setOut = Math.atan2(n[9] - cy, n[8] - cx);
                    const gap = (Math.abs(arrive - setOut) * 180) / Math.PI;
                    // The path is written to a tenth of a pixel, which blurs a short handle's direction.
                    const blur = ((0.06 / into + 0.06 / outOf) * 180) / Math.PI;
                    assert.ok(gap < 180 - (blur + 0.5) || gap < blur + 0.5, `at ${x},${y} the ink turns ${gap.toFixed(1)}° where the stroke meets its turn`);
                }
            }
        }
        assert.ok(joins > 300, 'the sweep met enough turns');
    });
});
