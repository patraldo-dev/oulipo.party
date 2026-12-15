// src/lib/sound.js
// What the site's timers say aloud: a ding when a sheet opens under the
// clock, three when the clock runs out. Nothing between — no tick-tock.
// The tones are the browser's own, so no file is carried; they are off when
// the player turns them off, which the browser remembers; and they stay
// silent until the player has touched the page, as browsers insist. A timer
// that cannot be heard still runs and still shows.

/** What is rung: 'open' when a sheet opens, 'end' when a clock runs out. @typedef {'open' | 'end'} Ring */
/** One tone: when it starts after the ring begins, how long it sounds, how high, how loud. @typedef {{ at: number, seconds: number, hz: number, gain: number }} Tone */

/** Where the browser keeps whether the timers may ring: '0' for never. */
const KEY = 'oulipo.party:sound';

/**
 * The tones of a ring, counted in seconds from when it begins. Each is a
 * note with its octave under it, which is what makes a ding a ding. Pure:
 * nothing here is the browser's.
 * @param {Ring} kind
 * @returns {{ at: number, seconds: number, hz: number, gain: number }[]}
 */
export function tones(kind) {
    /** @param {number} at @param {number} seconds @param {number} hz @param {number} gain */
    const note = (at, seconds, hz, gain) => [
        { at, seconds, hz, gain },
        { at, seconds: seconds * 0.7, hz: hz * 2, gain: gain * 0.28 }
    ];
    return kind === 'end' ? [0, 0.27, 0.54].flatMap((at) => note(at, 0.22, 880, 0.1)) : note(0, 0.26, 1174.66, 0.085);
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
 * Ring once. Says whether anything sounded: nothing does when the timers are
 * muted, or when the player has not touched the page.
 * @param {Ring} kind
 * @returns {boolean}
 */
export function ring(kind) {
    const audio = maker;
    if (!soundOn() || !audio || audio.state !== 'running') return false;
    try {
        const now = audio.currentTime;
        for (const { at, seconds, hz, gain } of tones(kind)) {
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
        }
        return true;
    } catch {
        return false;
    }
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
