// src/lib/voice.js
// The browser's side of the voice of a room: plain WebRTC, as the SFU of
// Cloudflare takes it (the Worker's side is src/lib/server/realtime.js). A
// page that speaks offers its microphone and is answered; a page that hears
// is offered to by the SFU and answers. In both the candidates are gathered
// first and travel inside the description, so each is one message. Nothing
// here knows of a room: that is RoomVoice.svelte.

/** How long to wait for a connection's candidates to be gathered, at most: what is gathered by then goes. */
const GATHER_MS = 8000;
/** How long to wait for a connection to be joined before it is given up. */
const JOIN_MS = 12_000;

/** The voice could not be had, and why: `code` is a key of the page's language. */
export class VoiceError extends Error {
    /** @param {string} code */
    constructor(code) {
        super(code);
        this.name = 'VoiceError';
        this.code = code;
    }
}

/**
 * Resolved when the connection's candidates are gathered, or when waiting
 * longer would be of no use.
 * @param {RTCPeerConnection} pc
 * @returns {Promise<void>}
 */
function gathered(pc) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((done) => {
        const changed = () => {
            if (pc.iceGatheringState === 'complete') stop();
        };
        /** @type {number} */
        const timer = window.setTimeout(stop, GATHER_MS);
        function stop() {
            window.clearTimeout(timer);
            pc.removeEventListener('icegatheringstatechange', changed);
            done();
        }
        pc.addEventListener('icegatheringstatechange', changed);
    });
}

/**
 * The microphone of this browser, as a room's voice takes it: everything the
 * browser can do against echo and noise is on. Nothing is heard by anybody
 * until this is asked for by a press.
 * @returns {Promise<MediaStream>}
 */
export async function microphone() {
    if (!navigator.mediaDevices?.getUserMedia) throw new VoiceError('no_mic');
    try {
        return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch {
        // Refused, or no microphone at all: the page says the same of both.
        throw new VoiceError('no_mic');
    }
}

/**
 * A connection set to send one track, and its offer, gathered, with the mid
 * the track goes under — what the server hands the SFU.
 * @param {RTCIceServer[]} iceServers @param {MediaStreamTrack} track
 * @returns {Promise<{ pc: RTCPeerConnection, offer: { type: 'offer', sdp: string }, mid: string }>}
 */
export async function speaker(iceServers, track) {
    const pc = new RTCPeerConnection({ iceServers });
    try {
        const sending = pc.addTransceiver(track, { direction: 'sendonly' });
        await pc.setLocalDescription(await pc.createOffer());
        await gathered(pc);
        const local = pc.localDescription;
        if (!local?.sdp || !sending.mid) throw new VoiceError('no_connection');
        return { pc, offer: { type: 'offer', sdp: local.sdp }, mid: sending.mid };
    } catch (error) {
        pc.close();
        throw error instanceof VoiceError ? error : new VoiceError('no_connection');
    }
}

/**
 * A connection set to receive what the SFU sends. Each track is given to
 * `onTrack` as it arrives, with the mid it came under, which is how the page
 * knows whose voice it is.
 * @param {RTCIceServer[]} iceServers @param {(mid: string, track: MediaStreamTrack) => void} onTrack
 */
export function hearer(iceServers, onTrack) {
    const pc = new RTCPeerConnection({ iceServers });
    pc.addEventListener('track', (/** @type {RTCTrackEvent} */ event) => onTrack(String(event.transceiver?.mid ?? ''), event.track));
    return pc;
}

/**
 * The SFU's offer taken, and answered: the answer, gathered, goes back
 * through the server.
 * @param {RTCPeerConnection} pc @param {{ type: 'offer', sdp: string }} offer
 * @returns {Promise<{ type: 'answer', sdp: string }>}
 */
export async function answerOf(pc, offer) {
    await pc.setRemoteDescription(offer);
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    const local = pc.localDescription;
    if (!local?.sdp) throw new VoiceError('no_connection');
    return { type: 'answer', sdp: local.sdp };
}

/**
 * Resolved when the connection is joined; refused when it fails, closes, or
 * is not joined within `ms`.
 * @param {RTCPeerConnection} pc @param {number} [ms]
 * @returns {Promise<void>}
 */
export function joined(pc, ms = JOIN_MS) {
    if (pc.connectionState === 'connected') return Promise.resolve();
    return new Promise((done, refused) => {
        /** @type {number} */
        const timer = window.setTimeout(stop, ms);
        const changed = () => {
            if (pc.connectionState === 'connected') stop();
            else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') stop(new VoiceError('no_connection'));
        };
        /** @param {VoiceError | null} [error] */
        function stop(error = null) {
            window.clearTimeout(timer);
            pc.removeEventListener('connectionstatechange', changed);
            if (error) refused(error);
            else done();
        }
        pc.addEventListener('connectionstatechange', changed);
    });
}

/**
 * A meter over a stream: how loud it is from moment to moment, for the ring
 * that lights when somebody speaks. A voice that arrives is played by an
 * audio element elsewhere, and the meter only taps it; the page's own
 * microphone is metered through the page's sound, into a gain of zero, so
 * that it is heard by nobody here.
 * @param {MediaStream} stream @param {AudioContext} context @param {{ silent?: boolean }} [options] silent for the page's own microphone
 * @returns {{ level(): number, stop(): void }}
 */
export function meter(stream, context, { silent = false } = {}) {
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.4;
    source.connect(analyser);
    const outlet = silent ? context.createGain() : null;
    if (outlet) {
        outlet.gain.value = 0;
        analyser.connect(outlet);
        outlet.connect(context.destination);
    }
    const buffer = new Float32Array(analyser.fftSize);
    return {
        /** 0 in silence, towards 1 when loud. */
        level() {
            analyser.getFloatTimeDomainData(buffer);
            let sum = 0;
            for (const sample of buffer) sum += sample * sample;
            return Math.sqrt(sum / buffer.length);
        },
        stop() {
            try {
                source.disconnect();
                analyser.disconnect();
                outlet?.disconnect();
            } catch {
                // Already gone.
            }
        }
    };
}
