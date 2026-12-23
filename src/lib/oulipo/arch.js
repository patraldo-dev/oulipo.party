// src/lib/oulipo/arch.js
// The arch of ink on Smuggle's page: the path the ink takes from the last
// stroke of the game's written name up into that game's mark, in the line at
// the top of the page. Pure geometry, so that the page only measures and
// draws, and the shape can be tried on its own.
//
// The name is written just under that line, so the climb is short. When
// the name's end lies well to one side of where the ink lands, the arch is two
// strokes: up out of the letter toward the open side, then along under the
// line and, in a quarter turn, up into the mark from below. A name whose end
// lies almost under the landing has no room for that, and a straight line
// reads as a rule rather than a stroke: there the ink bows outward instead,
// opening toward the mark's side of the landing, and rises into the card in
// one curve. Between the two, the turn into the card is as much of its quarter
// circle as the arch has left, and the stroke arrives at it along the line the
// turn starts in, so that the ink never has a kink.

/** @typedef {{ left: number, width: number, bottom: number }} Card */

/** The constant of a quarter circle drawn as a cubic curve. */
const QUARTER = 0.5523;
const RIGHT_ANGLE = Math.PI / 2;

/**
 * 0 below `from`, 1 above `to`, and a smooth climb between.
 * @param {number} value @param {number} from @param {number} to
 */
function climb(value, from, to) {
    const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
    return t * t * (3 - 2 * t);
}

/**
 * The arch of ink.
 * @param {{
 *   mark: [number, number],
 *   card: Card,
 *   stageWidth: number,
 *   room: { left: number, right: number }
 * }} place
 *   `mark` is the end of the last stroke of the written name, just inside its
 *   right edge at the height of its small letters; `card` is the page's own
 *   game's mark, in the line at the top of the page; both are counted from
 *   the top left corner of the stage, and the card is the box it is drawn in.
 *   `room` is how much of
 *   the window lies free to each side of the mark, short of a 24 px margin.
 * @returns {{ d: string, lands: [number, number], bow: number }}
 *   `bow` is how much of the shape is the bow rather than the arch, 0 to 1.
 */
export function archOfInk({ mark, card, stageWidth, room }) {
    const [sx, sy] = mark;
    const ey = card.bottom - 1;
    const rise = sy - ey;

    // Where the ink lands on the card: toward the right of it, or a little to
    // one side when the mark is almost straight under that spot, so that the
    // turn has room.
    let ex = card.left + card.width * 0.68;
    const reach = Math.min(40, card.width * 0.34);
    if (Math.abs(ex - sx) < reach) {
        const toward = ex === sx ? 1 : Math.sign(ex - sx);
        ex = Math.min(card.left + card.width * 0.9, Math.max(card.left + card.width * 0.2, sx + toward * reach));
    }
    // The mark's side of the landing: the turn of the arch comes back toward
    // it, and the bow opens toward it.
    const side = sx < ex ? -1 : 1;
    const travel = Math.abs(sx - ex);

    // Almost under the landing, measured against the height to climb: the bow.
    const bow = 1 - climb(travel / Math.max(1, rise), 0.18, 0.4);

    // The arch. Out of the mark toward the open side when the ink travels
    // left, and mostly straight up when it travels right — and never further
    // than the climb allows: a mark close under the cards does not sweep out
    // further than it rises.
    const r = Math.min(34, Math.max(12, rise * 0.12), Math.max(9, travel - 16));
    const lead = Math.max(10, (stageWidth - 24 - sx) * 0.4);
    const out = side === 1 ? Math.min(lead, Math.max(24, rise * 1.2)) : Math.min(lead, 24);
    const handle = Math.max(12, Math.abs(sx - (ex + side * r)) * 0.5);

    // The bow. It opens toward the mark's side of the landing — about a fifth
    // of the height it climbs, so that on a wide page it leaves the text for
    // the open margin beside it — into whatever room the window leaves there.
    const swing = Math.max(0, Math.min(rise * 0.4, 160, (side === 1 ? room.right : room.left) * 1.6));

    // One shape into the other: the first stroke's handles are shared out
    // between the two.
    const lift = rise * (0.62 * (1 - bow) + 0.5 * bow);
    // The arch's first handle always lies to the right of the mark; the bow's lies toward the mark's side.
    const c1x = sx + out * (1 - bow) + side * swing * bow;
    const held = handle * (1 - bow) + rise * 0.42 * bow;

    // The turn into the card: a circle of the arch's radius with the landing
    // on its rim. It is the whole quarter circle when the arch is whole, and
    // all but vanishes for the bow, which comes up straight into the card.
    const turn = RIGHT_ANGLE * (1 - bow);
    // A circular arc of that angle, drawn as a cubic, has handles of this share of its radius.
    const arc = QUARTER * (Math.tan(turn / 4) / Math.tan(RIGHT_ANGLE / 4));
    const toward = side * Math.sin(turn);
    const cx = ex + side * r * (1 - Math.cos(turn));
    const cy = ey + r * Math.sin(turn);
    // The stroke arrives at the turn moving up and toward the landing, by as
    // much as the turn has left to turn; its handle stands back along that
    // line, and the turn's own first handle lies ahead of it on the same one.
    const c2x = cx + held * toward;
    const c2y = cy + held * Math.cos(turn);
    const c3x = cx - r * arc * toward;
    const c3y = cy - r * arc * Math.cos(turn);

    /** @param {number} value */
    const n = (value) => value.toFixed(1);
    const d =
        `M ${n(sx)} ${n(sy)} C ${n(c1x)} ${n(sy - lift)}, ${n(c2x)} ${n(c2y)}, ${n(cx)} ${n(cy)} ` +
        `C ${n(c3x)} ${n(c3y)}, ${n(ex)} ${n(ey + r * arc)}, ${n(ex)} ${n(ey)}`;
    return { d, lands: [ex, ey], bow };
}
