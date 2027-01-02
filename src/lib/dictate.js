// src/lib/dictate.js
// Saying a phrase aloud in Ruleta: the browser's own listening, put into the
// field as the words are heard — to be seen, set right, and then sent by the
// player's own hand; nothing is sent for being heard. The browser does the
// listening and the transcribing (SpeechRecognition): nothing of the voice
// reaches the site, and only the text the player sends does.
// Written on 2027-01-01 at the user's word: "el botón decirle en ruleta es la
// opción de dar la respuesta de manera oral … mejor dar una oportunidad de ver
// y corregir la transcripción, aparecer en el campo de escribir la respuesta".

/** How a listening ended. @typedef {'quiet' | 'touch' | 'refused' | 'failed' | 'gone'} Why */

/**
 * Whether this browser listens at all: Chrome, Edge and Safari do; Firefox and
 * some embedded browsers do not.
 * @returns {boolean}
 */
export function canDictate() {
    if (typeof window === 'undefined') return false;
    const scope = /** @type {typeof globalThis & { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }} */ (window);
    return Boolean(scope.SpeechRecognition ?? scope.webkitSpeechRecognition);
}

/** The language the browser listens in, as it names it. @param {string} lang */
const TONGUE = Object.freeze({ es: 'es-MX', en: 'en-US', fr: 'fr-FR' });

/**
 * Listen in the page's language until the speaker stops or `stop` is called.
 * `heard` is given what was made of the voice so far — final once it has
 * settled — and `done` how the listening ended.
 * @param {string} lang
 * @param {{ heard: (text: string, final: boolean) => void, done: (why: Why) => void }} calls
 * @returns {{ stop: () => void }}
 */
export function dictate(lang, calls) {
    const scope = /** @type {typeof globalThis & { SpeechRecognition?: new () => any, webkitSpeechRecognition?: new () => any }} */ (window);
    const Ctor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
    if (!Ctor) {
        calls.done('gone');
        return { stop() {} };
    }
    const ear = new Ctor();
    ear.lang = TONGUE[/** @type {keyof typeof TONGUE} */ (lang)] ?? lang;
    // What is heard comes as it comes, and the listening ends by itself when the speaker is quiet.
    ear.interimResults = true;
    ear.continuous = false;
    let settled = '';
    let over = false;
    let byTouch = false;
    /** @param {Why} why */
    const done = (why) => {
        if (over) return;
        over = true;
        calls.done(why);
    };
    ear.onresult = (/** @type {any} */ event) => {
        let final = '';
        let heard = '';
        for (let at = Number(event.resultIndex) || 0; at < event.results.length; at++) {
            const one = event.results[at];
            const words = String(one?.[0]?.transcript ?? '');
            if (one?.isFinal) final += words;
            else heard += words;
        }
        settled += final;
        calls.heard(settled + heard, final !== '' && heard === '');
    };
    ear.onend = () => done(byTouch ? 'touch' : 'quiet');
    ear.onerror = (/** @type {any} */ event) => {
        const why = String(event?.error ?? '');
        done(why === 'not-allowed' || why === 'service-not-allowed' ? 'refused' : why === 'no-speech' || why === 'aborted' ? 'quiet' : 'failed');
    };
    try {
        ear.start();
    } catch {
        done('failed');
    }
    return {
        stop() {
            if (over) return;
            byTouch = true;
            try {
                ear.stop();
            } catch {
                done('touch');
            }
        }
    };
}
