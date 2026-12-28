// What a page keeps while it is open, and lets go when it goes: the report
// on the front end of 2026-12-27 found the voice of a room still being made
// after its page left it (the microphone left open, the page still asking
// who is in the voice), the hearing watched only on its first connection,
// the chips of the Duel's picker lighting another word than the one tapped,
// a file put into a sheet the clock had taken meanwhile, a note of the help
// cleared though it had been written over meanwhile, the tones' nodes never
// leaving the page's sound, and two frames that outlived their components.
// What each does is held by the walks; what each says is held here.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** @param {string} where */
const source = (where) => readFileSync(new URL(`../src/${where}`, import.meta.url), 'utf8');

describe('the voice of a room, when its page goes', () => {
    const voice = source('lib/components/RoomVoice.svelte');
    const unmount = voice.slice(voice.lastIndexOf('return () => {'));

    it('lets go as the page going away does: a try in flight gives up, nothing is shown again, and the sound is closed', () => {
        assert.match(unmount, /pageLeaving\(\);/, 'the cleanup does not do what the page going away does');
        assert.match(unmount, /shown = false;/, 'the voice could be drawn again');
        assert.match(unmount, /audio\?\.close/, 'the sound of the page is never closed');
    });

    it('makes no connection once the microphone is had and the page is gone', () => {
        assert.match(voice, /stream = await microphone\(\);\s+if \(over\(\)\) throw 'left';/, 'the microphone’s connection is made after the page left');
    });

    it('watches every hearing where it is made, and not the first alone', () => {
        const made = voice.indexOf('receiving = { pc: made };');
        assert.ok(made > 0, 'the hearing is not made where it can be watched');
        assert.match(voice.slice(made, made + 480), /addEventListener\('connectionstatechange'/, 'a hearing made anew is not watched');
        assert.doesNotMatch(voice, /receiving\?\.pc\.addEventListener/, 'a hearing is watched only where enter() finds one already made');
    });

    it('sends no answer for a connection the page has let go', () => {
        assert.match(voice, /if \(out\(\) \|\| receiving\?\.pc !== heard\) return true;/, 'the answer is posted whatever happened meanwhile');
    });
});

describe('the chat of a room, when its page goes', () => {
    const chat = source('lib/components/RoomChat.svelte');
    it('drops what an asking brings back after the page is gone: nothing rings for it', () => {
        assert.match(chat, /asking = false;\s+if \(!alive\) return;/, 'an asking that comes back after the page went is taken as news');
        assert.match(chat.slice(chat.lastIndexOf('return () => {')), /alive = false;/, 'the page going does not say so');
    });
});

describe('the picker of the Duel', () => {
    const picker = source('lib/components/WordPicker.svelte');
    it('walks the piece again for a new pattern alone: a chip tapped or a word taken out is left as the player set it', () => {
        const effects = picker.split('$effect(');
        assert.equal(effects.length, 3, 'the picker is looked for where it has two effects');
        assert.match(effects[2], /untrack\(\(\) => \{/, 'the walk again reads the slider and the choice, and so runs on every tap');
    });
});

describe('a sheet under the clock', () => {
    const sheet = source('lib/components/WritingSpace.svelte');
    it('brings no file into a box the clock took while the file was being read', () => {
        assert.match(sheet, /const whole = await readPieceFile\(file\);\s+\/\/[^\n]*\n\s+if \(clockHeld\) return;/, 'the box is not looked at again after the reading');
    });
});

describe('the help', () => {
    const help = source('lib/components/HelpPopover.svelte');
    it('clears the note that was sent, and not one written over it meanwhile', () => {
        assert.match(help, /const sent = note;/, 'what is sent is not kept apart from what stands in the box');
        assert.match(help, /if \(await reportOther\(sent\) && note === sent\) note = '';/, 'the box is cleared whatever it holds');
    });
});

describe('the tones', () => {
    const sound = source('lib/sound.js');
    it('let their nodes go once their tone is done', () => {
        assert.match(sound, /osc\.onended = \(\) => \{\s+osc\.disconnect\(\);\s+loud\.disconnect\(\);/, 'every tone leaves two nodes in the page’s sound');
    });
});

describe('two frames', () => {
    it('the ink is not begun on a page that went between its two frames, and a new text counts its marks from the start', () => {
        const ink = source('lib/components/InkText.svelte');
        assert.match(ink, /cancelAnimationFrame\(raf2\);/, 'the second frame is not let go');
        assert.match(ink, /\$effect\(\(\) => \{\s+void text;\s+settled = 0;\s+\}\);/, 'the marks of a text before are counted with the new one’s');
    });
    it('the wave is not begun on a page that went before its frame', () => {
        const wave = source('lib/components/Wave.svelte');
        assert.equal(wave.match(/cancelAnimationFrame\(frame\);/g)?.length, 2, 'the wave’s frame is let go neither when it starts over nor when it goes');
    });
});
