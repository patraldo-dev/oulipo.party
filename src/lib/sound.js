// src/lib/sound.js
// What the site's timers say aloud: a ding when a sheet opens under the
// clock, three when the clock runs out. Nothing between — no tick-tock.
// Ruleta alone speaks as it goes: a tick for each slice that passes under
// the pointer while its wheel turns, a note for each card as it turns over,
// two low notes when the card of its rule turns over whole, and a chord for
// a medal.
// The tones are the browser's own, so no file is carried; they are off when
// the player turns them off, which the browser remembers; and they stay
// silent until the player has touched the page, as browsers insist. A timer
// that cannot be heard still runs and still shows.

/**
 * What is rung: 'open' when a sheet opens; 'end' when a clock runs out;
 * 'stop' when a hand stops the clock of a room; 'won' and 'lost' when Gulliver
 * rules on a challenge; 'join' when someone comes into the voice of a room;
 * 'pop' when a message comes; 'resolve' when a result comes; 'win' when it is
 * a first place; 'tick' while the wheel of Ruleta turns; 'hit' for each place
 * of a letter of Ruleta's phrase found; 'secret' when the card of Ruleta's
 * rule turns over, at the end of a round; 'medal' when a medal of Ruleta is
 * won that is no first place.
 * @typedef {'open' | 'end' | 'stop' | 'won' | 'lost' | 'join' | 'pop' | 'resolve' | 'win' | 'tick' | 'hit' | 'secret' | 'medal'} Ring
 */
/** One tone: when it starts after the ring begins, how long it sounds, how high, how loud. @typedef {{ at: number, seconds: number, hz: number, gain: number }} Tone */

/** Where the browser keeps whether the timers may ring: '0' for never. */
const KEY = 'oulipo.party:sound';

/**
 * The notes of each ring, counted in seconds from when it begins: when each
 * is struck, how long it sounds, how high, how loud. Each is a note with its
 * octave under it, which is what makes a ding a ding.
 * @type {Record<Ring, [number, number, number, number][]>}
 */
const NOTES = {
    open: [[0, 0.26, 1174.66, 0.085]],
    end: [
        [0, 0.22, 880, 0.1],
        [0.27, 0.22, 880, 0.1],
        [0.54, 0.22, 880, 0.1]
    ],
    // The clock of a room, stopped by a hand: a fifth falling, and done.
    stop: [
        [0, 0.12, 880, 0.09],
        [0.11, 0.28, 659.25, 0.1]
    ],
    won: [
        [0, 0.14, 659.25, 0.085],
        [0.12, 0.3, 880, 0.1]
    ],
    lost: [
        [0, 0.16, 392, 0.08],
        [0.15, 0.3, 329.63, 0.08]
    ],
    join: [
        [0, 0.1, 987.77, 0.07],
        [0.09, 0.22, 1318.51, 0.08]
    ],
    pop: [[0, 0.12, 1174.66, 0.06]],
    // A result that comes: three notes up.
    resolve: [
        [0, 0.26, 523.25, 0.08],
        [0.13, 0.26, 659.25, 0.085],
        [0.26, 0.4, 783.99, 0.09]
    ],
    // A first place: four, to the octave.
    win: [
        [0, 0.24, 523.25, 0.08],
        [0.11, 0.24, 659.25, 0.08],
        [0.22, 0.24, 783.99, 0.085],
        [0.33, 0.5, 1046.5, 0.1]
    ],
    // A slice passing under the pointer of Ruleta's wheel: a tick, short and soft.
    tick: [[0, 0.03, 1567.98, 0.03]],
    // A letter of Ruleta's phrase found: a ding for each of its places, struck as each of its cards turns over.
    hit: [[0, 0.22, 1174.66, 0.09]],
    // The rule of Ruleta, turned over whole: two notes low, the second a fifth above the first and held — no ding, for the cards are the dings.
    secret: [
        [0, 0.3, 329.63, 0.085],
        [0.16, 0.55, 493.88, 0.085]
    ],
    // A medal of Ruleta: a chord held, with its fifth above it.
    medal: [
        [0, 0.5, 392, 0.065],
        [0, 0.5, 493.88, 0.065],
        [0, 0.5, 587.33, 0.07],
        [0.02, 0.6, 783.99, 0.075]
    ]
};

/**
 * The tones of a ring. Pure: nothing here is the browser's.
 * @param {Ring} kind
 * @returns {{ at: number, seconds: number, hz: number, gain: number }[]}
 */
export function tones(kind) {
    /** @param {[number, number, number, number]} note */
    const voice = ([at, seconds, hz, gain]) => [
        { at, seconds, hz, gain },
        { at, seconds: seconds * 0.7, hz: hz * 2, gain: gain * 0.28 }
    ];
    return (NOTES[kind] ?? NOTES.open).flatMap(voice);
}

/** Whether the timers may ring in this browser: on until the player turns them off. */
export function soundOn() {
    try {
        return window.localStorage.getItem(KEY) !== '0';
    } catch {
        // A browser that refuses storage hears the timers.
        return true;
    }
}

/** Remember whether the timers may ring. @param {boolean} on */
export function setSound(on) {
    try {
        window.localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
        // A browser that refuses storage keeps it for this visit only.
    }
}

/** The browser's tone-maker, once woken by a touch; null when it cannot be had. @type {AudioContext | null} */
let maker = null;

/**
 * Wake the tones. Browsers let them sound only after the player has touched
 * the page, so this is called from that first touch; it does nothing a page
 * may not do.
 * @returns {AudioContext | null}
 */
export function unlock() {
    try {
        // Older Safari keeps its tone-maker under another name.
        const scope = /** @type {typeof globalThis & { webkitAudioContext?: typeof AudioContext }} */ (window);
        const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
        if (Ctor) {
            maker ??= new Ctor();
            const audio = maker;
            if (audio?.state === 'suspended') void audio.resume().catch(() => {});
        }
    } catch {
        maker = null;
    }
    return maker;
}

/**
 * Strike the tones, each at its moment. Says whether anything sounded:
 * nothing does when the site is muted, or when the player has not touched
 * the page.
 * @param {{ at: number, seconds: number, hz: number, gain: number }[]} list
 * @returns {boolean}
 */
function strike(list) {
    const audio = maker;
    if (!soundOn() || !audio || audio.state !== 'running') return false;
    try {
        const now = audio.currentTime;
        for (const { at, seconds, hz, gain } of list) {
            const osc = audio.createOscillator();
            const loud = audio.createGain();
            const start = now + at + 0.01;
            osc.type = 'sine';
            osc.frequency.value = hz;
            // A strike and a fade, never a click.
            loud.gain.setValueAtTime(0.0001, start);
            loud.gain.exponentialRampToValueAtTime(gain, start + 0.012);
            loud.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
            osc.connect(loud);
            loud.connect(audio.destination);
            osc.start(start);
            osc.stop(start + seconds + 0.03);
            // The nodes leave the page's sound once their tone is done.
            osc.onended = () => {
                osc.disconnect();
                loud.disconnect();
            };
        }
        return true;
    } catch {
        return false;
    }
}

/**
 * Ring once. Says whether anything sounded: nothing does when the site is
 * muted, or when the player has not touched the page.
 * @param {Ring} kind
 * @returns {boolean}
 */
export function ring(kind) {
    return strike(tones(kind));
}

/** The steps a card's note may rise on: five notes of the scale, and their octave. */
const STEPS = Object.freeze([0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]);

/**
 * One note of the marks of the Aduana and of the cards that turn at its
 * result: the further a card stands among those turning now, the higher its
 * note — five notes up the scale, and no further. Says whether anything
 * sounded.
 * @param {number} step
 * @returns {boolean}
 */
export function note(step) {
    const hz = 523.25 * 2 ** (STEPS[Math.max(0, Math.min(step, STEPS.length - 1))] / 12);
    return strike([
        { at: 0, seconds: 0.16, hz, gain: 0.06 },
        { at: 0, seconds: 0.11, hz: hz * 2, gain: 0.017 }
    ]);
}

/**
 * The wheel of Ruleta turning: a tick now, and others slower and slower for
 * as long as the wheel turns. Nothing is kept when the site is muted. The
 * page stops the ticks when the wheel has stopped.
 * @param {number} ms how long the wheel turns
 * @returns {() => void} to stop the ticks
 */
export function ticking(ms) {
    let at = 0;
    let wait = 55;
    let timer = 0;
    const step = () => {
        // Muted, or not woken by a touch: nothing to keep counting.
        if (!ring('tick')) return;
        at += wait;
        wait *= 1.08;
        if (at < ms) timer = window.setTimeout(step, wait);
    };
    step();
    return () => window.clearTimeout(timer);
}

/**
 * To be called once by the page: the first touch or key wakes the tones, and
 * every later touch wakes them again should the browser have put them back
 * to sleep.
 */
export function listenForTouch() {
    window.addEventListener('pointerdown', unlock, { passive: true, capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
}
