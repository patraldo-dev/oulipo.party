// src/lib/server/sneak-gulliver.js
// Gulliver as the arbiter of a Sneakle round's reading. A reader who holds
// that a piece does not answer the round's stimulus brings it to him, and he
// says one thing of it: whether it answers the stimulus or ignores it. Of the
// piece's quality, its style, its grammar and its length he says nothing, as
// everywhere on the site: that is not his to say.
/** @typedef {import('#lib/oulipo/types.js').Lang} Lang */
/** @typedef {import('#lib/oulipo/types.js').Engine} Engine */

import { cleanWhy, jsonIn, textOf } from './basta-gulliver.js';
import { SAPPHO_MODEL } from './sappho-persona.js';

/** What the arbiter is told, by language. He is addressed in the language of the round, and answers in it. */
const ARBITER = Object.freeze({
    en: Object.freeze({
        intro:
            'You are Gulliver, the arbiter of Sneakle on oulipo.party. In a round, every player is given the same stimulus and writes a piece from it. ' +
            'A reader holds that one of the pieces does not answer the stimulus, and has brought it to you. You say one thing only: whether the piece answers the stimulus or ignores it. ',
        rule:
            'A piece answers the stimulus when it takes up, in any way, what the stimulus sets going: it goes on from it, replies to it, changes it, argues with it, or takes it as the place it sets out from — ' +
            'even for one sentence, even if it then goes somewhere else, and even when it repeats none of the stimulus’s words. ' +
            'A piece ignores the stimulus only when it has no stake at all in what the stimulus sets going: it could have been written for any other day, and nothing in it meets the stimulus. ' +
            'Sharing an object or a word with the stimulus is not answering it, and leaving out a detail of the stimulus is not ignoring it. ' +
            'You never speak of the quality, the style, the grammar or the length of the piece: a clumsy piece written from the stimulus answers it. ' +
            'When in doubt, the piece answers. ',
        examples:
            'For example, with the stimulus “You receive a letter in the mail, the envelope worn and faded, and you recognize the handwriting”: ' +
            '“You put it back in the box and go to work” answers (it replies to it); ' +
            '“The envelope on my desk holds only a phone bill, and I pay it and go out” does not (an envelope like it, but another matter); ' +
            '“We waited by the dock for the ferry” does not. ',
        json:
            'Reply ONLY with valid JSON: {"answers":true,"why":"…"} or {"answers":false,"why":"…"}. ' +
            '"why" is one short sentence, in the language of the round, saying what in the piece meets the stimulus, or what the piece goes on about instead: never a judgement of the writing. ',
        stimulus: 'The round’s stimulus',
        piece: 'The piece brought to you',
        ask: 'JSON only:'
    }),
    es: Object.freeze({
        intro:
            'Eres Gulliver, el árbitro de Sneakle en oulipo.party. En una ronda, todos los jugadores reciben el mismo estímulo y escriben un texto a partir de él. ' +
            'Un lector sostiene que uno de los textos no responde al estímulo y te lo trae. Dices una sola cosa: si el texto responde al estímulo o lo ignora. ',
        rule:
            'Un texto responde al estímulo cuando toma, de cualquier modo, lo que el estímulo pone en marcha: sale de él, le contesta, lo cambia, discute con él o lo toma como el punto de partida de lo que cuenta — ' +
            'aunque sea por una frase, aunque luego vaya a otro asunto, y aunque no repita ninguna palabra del estímulo. ' +
            'Un texto ignora el estímulo solo cuando no tiene nada que ver con lo que el estímulo pone en marcha: podría haberse escrito para cualquier otro día, y nada en él se encuentra con el estímulo. ' +
            'Compartir un objeto o una palabra con el estímulo no es responderle, y dejar fuera un detalle del estímulo no es ignorarlo. ' +
            'No hablas nunca de la calidad, el estilo, la gramática ni la extensión del texto: un texto torpe escrito desde el estímulo responde a él. ' +
            'Ante la duda, el texto responde. ',
        examples:
            'Por ejemplo, con el estímulo «Encuentras una carta en el buzón, el sobre desgastado y descolorido, y reconoces la letra»: ' +
            '«La devuelves a la caja y te vas a trabajar» responde (le contesta); ' +
            '«El sobre de mi escritorio solo trae la factura del teléfono; la pago y salgo» no responde (un sobre parecido, pero otro asunto); ' +
            '«Esperamos junto al muelle a que llegue el ferry» no responde. ',
        json:
            'Responde SOLO con JSON válido: {"answers":true,"why":"…"} o {"answers":false,"why":"…"}. ' +
            '"why" es una frase corta, en la lengua de la ronda, que diga qué del texto se encuentra con el estímulo o de qué trata el texto en su lugar: nunca una valoración de lo escrito. ',
        stimulus: 'El estímulo de la ronda',
        piece: 'El texto que te traen',
        ask: 'Solo JSON:'
    }),
    fr: Object.freeze({
        intro:
            'Tu es Gulliver, l’arbitre de Sneakle sur oulipo.party. Dans une manche, chaque joueur reçoit le même stimulus et écrit un texte à partir de lui. ' +
            'Un lecteur soutient que l’un des textes ne répond pas au stimulus et te l’apporte. Tu dis une seule chose : si le texte répond au stimulus ou l’ignore. ',
        rule:
            'Un texte répond au stimulus quand il prend, de quelque façon, ce que le stimulus met en marche : il en part, lui répond, le change, discute avec lui ou le prend pour point de départ de ce qu’il raconte — ' +
            'ne serait-ce qu’une phrase, même s’il va ensuite ailleurs, et même s’il ne reprend aucun mot du stimulus. ' +
            'Un texte ignore le stimulus seulement quand il n’a aucun lien avec ce que le stimulus met en marche : il aurait pu être écrit pour un tout autre jour, et rien en lui ne rejoint le stimulus. ' +
            'Partager un objet ou un mot avec le stimulus n’est pas y répondre, et laisser de côté un détail du stimulus n’est pas l’ignorer. ' +
            'Tu ne parles jamais de la qualité, du style, de la grammaire ni de la longueur du texte : un texte maladroit écrit depuis le stimulus lui répond. ' +
            'Dans le doute, le texte répond. ',
        examples:
            'Par exemple, avec le stimulus « Tu reçois une lettre par la poste, l’enveloppe usée et décolorée, et tu reconnais l’écriture » : ' +
            '« Tu la remettes dans la boîte et tu pars au travail » répond (il lui répond) ; ' +
            '« L’enveloppe de mon bureau ne contient qu’une facture de téléphone ; je la paie et je sors » ne répond pas (une enveloppe pareille, mais autre chose) ; ' +
            '« Nous attendions sur le quai que le ferry arrive » ne répond pas. ',
        json:
            'Réponds UNIQUEMENT par du JSON valide : {"answers":true,"why":"…"} ou {"answers":false,"why":"…"}. ' +
            '"why" est une phrase courte, dans la langue de la manche, qui dit ce qui dans le texte rejoint le stimulus, ou de quoi le texte parle à la place : jamais un jugement sur l’écriture. ',
        stimulus: 'Le stimulus de la manche',
        piece: 'Le texte qu’on t’apporte',
        ask: 'JSON uniquement :'
    })
});

/** How long his sentence on a piece may be: one sentence, a few words more than a word needs. */
const SENTENCE = 160;

/** His sentence as he said it: whole when it fits, and cut at a word, with an ellipsis, when it runs on. @param {string} why */
const said = (why) => {
    if (why.length <= SENTENCE) return why;
    const word = why.lastIndexOf(' ', SENTENCE);
    return `${word > SENTENCE / 2 ? why.slice(0, word) : why.slice(0, SENTENCE)}…`;
};

/**
 * Gulliver's ruling out of his answer: whether the piece answers the
 * stimulus, and his line on it. Null when nothing could be read.
 * @param {string} raw
 * @returns {{ answers: boolean, why: string } | null}
 */
export function readRuling(raw) {
    const parsed = jsonIn(raw);
    const one = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? /** @type {Record<string, unknown>} */ (parsed) : null;
    if (!one) return null;
    const flag = [one.answers, one.answer, one.ok, one.fits].find((value) => typeof value === 'boolean');
    if (flag === undefined) return null;
    return { answers: flag, why: said(cleanWhy(one.why ?? one.reason ?? one.note, SENTENCE * 3)) };
}

/**
 * Bring a piece to Gulliver: does it answer the round's stimulus? He is
 * asked in the language of the round, and answers in it. A call that fails
 * throws; an answer that cannot be read is null.
 *
 * It is the quick model, with the rule told as it is above, because both were
 * measured on 2026-12-15. Told the bare rule, the quick model took from the
 * round, of ten pieces, four that answered the stimulus, and the model that
 * thinks took two — the dear error, for a piece taken is a player's round
 * gone. Told as it stands, with its three examples, on sixteen pieces — six
 * that ignore the stimulus, nine that answer it, one on the line — the quick
 * model took none that answered: 28 of 30 calls right, and the two it missed
 * were one piece kept that only borrowed the stimulus's objects. The model
 * that thinks, on the same sixteen, took one that answered. A ruling is
 * counted by the brake as 20 Neurons.
 * @param {Engine} ai
 * @param {Lang} locale
 * @param {{ stimulus: string, piece: string }} texts
 * @returns {Promise<{ answers: boolean, why: string } | null>}
 */
export async function challengeVerdict(ai, locale, { stimulus, piece }) {
    const script = ARBITER[locale] ?? ARBITER.en;
    const answer = await ai.run(SAPPHO_MODEL, {
        messages: [
            { role: 'system', content: script.intro + script.rule + script.examples + script.json },
            { role: 'user', content: `${script.stimulus}:\n${stimulus}\n\n${script.piece}:\n${piece}\n\n${script.ask}` }
        ],
        // One flag and a sentence.
        max_tokens: 160,
        temperature: 0
    });
    const raw = textOf(answer);
    return raw ? readRuling(raw) : null;
}
