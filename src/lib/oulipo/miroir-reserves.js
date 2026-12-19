// src/lib/oulipo/miroir-reserves.js
// The lines written by hand for Miroir. Gulliver is asked three times for a
// pool; what his writings still leave short of ten comes from here, so that a
// day is never left without a pool for want of a line or two. Ten lines of ●
// Six words in a language, five for every word of ●● First word and seven for
// every forbidden letter of ●●● No letter — each holding its rule by the code
// that holds his (tests/miroir.test.js asks it of every line), each
// standing on its own, of the things a day's pools speak of. They are not
// told apart on the page: in the pool they are only lines.
/** @typedef {import('./types.js').Lang} Lang */
/** @typedef {import('./miroir-rules.js').MiroirTerms} MiroirTerms */

/** @typedef {readonly string[]} Five */

/**
 * The reserve, by language and mirror. The words and the letters are keyed
 * as the rules write them (`FIRSTS`, `FORBIDDEN` of miroir-rules.js).
 */
const RESERVE = Object.freeze({
    es: Object.freeze({
        count: Object.freeze([
            'La luna llena la cocina entera',
            'Se oye un tren muy lejano',
            'El pan ya huele a mañana',
            'La lluvia lava los tejados viejos',
            'Todavía queda café en la taza',
            'Un gato cruza la plaza desierta',
            'La niebla va borrando el camino',
            'Se encienden las luces del mercado',
            'El río sigue su curso tranquilo',
            'Cae una hoja seca en silencio'
        ]),
        first: Object.freeze({
            Hoy: Object.freeze(['Hoy la luna llegó antes que nadie', 'Hoy el pan está más caliente que ayer', 'Hoy el río baja con menos prisa', 'Hoy las cortinas bailan con el viento', 'Hoy hasta el silencio suena distinto']),
            Si: Object.freeze(['Si escuchas, el tren todavía se oye', 'Si llueve, la plaza queda vacía', 'Si la niebla sube, no se ve el puerto', 'Si cierro los ojos, huele a pan', 'Si esperas un poco, vuelve la luz']),
            Como: Object.freeze(['Como cada mañana, el café sale primero', 'Como un gato, la tarde se estira larga', 'Como si supiera, el río sigue su curso', 'Como de lejos, la ciudad se oye respirar', 'Como siempre, la luna encuentra su tejado']),
            'Quizá': Object.freeze(['Quizá el invierno se quede una semana más', 'Quizá el barco vuelva con la marea', 'Quizá mañana amanezca sin niebla', 'Quizá el gato sueña con el mercado', 'Quizá la lluvia también descanse hoy']),
            Aunque: Object.freeze(['Aunque sople el viento, la lámpara sigue encendida', 'Aunque la cocina esté apagada, huele a pan', 'Aunque nadie lo diga, el puerto está contento', 'Aunque caiga la noche, el río no se detiene', 'Aunque el café se enfríe, la charla sigue']),
            Nunca: Object.freeze(['Nunca llega tarde la primera luz del invierno', 'Nunca dos mañanas huelen igual en el mercado', 'Nunca el mar repite la misma ola', 'Nunca se acaba del todo el rumor del tren', 'Nunca duerme del todo la ciudad'])
        }),
        lipogram: Object.freeze({
            e: Object.freeze(['La luna baña la ciudad', 'Un gato ronca junto al balcón', 'La lluvia moja la plaza', 'La mañana guarda calma', 'Un barco va hacia alta mar', 'Tu voz ilumina mi cuarto', 'La cocina guarda olor a pan']),
            a: Object.freeze(['El tren corre sobre el puente', 'El cielo sigue gris', 'El sol se pone muy lento', 'Los niños duermen sin ruido', 'El viento mece los tilos', 'El río corre entre los cerros', 'El tren viene por el puente']),
            o: Object.freeze(['La luna está alta', 'La lluvia cae en la plaza', 'La sala está en penumbra', 'La música llega desde la calle', 'El café está caliente', 'La tarde se va lentamente', 'Las estrellas miran la ciudad', 'La niebla tapa la ventana']),
            s: Object.freeze(['La luna brilla en el tejado', 'El gato duerme en la cocina', 'Un tren va por el puente', 'La lluvia moja la ciudad', 'La mañana trae calma', 'El río baja hacia el mar', 'La taza aún humea']),
            r: Object.freeze(['La luna ilumina la casa', 'El gato está en la cocina', 'La noche cae en la ciudad', 'La taza aún humea', 'El café está caliente', 'La sopa sabe a domingos', 'La lluvia moja la plaza', 'La luna sale de las nubes'])
        })
    }),
    en: Object.freeze({
        count: Object.freeze([
            'The kettle hums its little tune',
            'Rain taps softly on the skylight',
            'The cat claims the warm chair',
            'A train sighs somewhere far off',
            'The bread is still warm inside',
            'The moon rides over the rooftops',
            'Fog slowly erases the far shore',
            'The river keeps its own pace',
            'Someone upstairs is playing a violin',
            'The lamp outlasts another long storm'
        ]),
        first: Object.freeze({
            Today: Object.freeze(['Today the bread was warm before sunrise', 'Today the river carries more leaves than usual', 'Today the market opens under a gray sky', 'Today even the sparrows seem to hurry', 'Today the kettle sings a little longer']),
            If: Object.freeze(['If you listen, the fog has a sound', 'If the wind turns, the harbor will smell of salt', 'If the rain stops, the square fills again', 'If the cat stays, the afternoon is complete', 'If the lamp holds, the night can come']),
            Like: Object.freeze(['Like a slow thought, the river rounds the bend', 'Like every morning, the bread remembers the oven', 'Like a promise, the first light touches the roofs', 'Like an old song, the market hums along', 'Like the tide, the day comes back']),
            Maybe: Object.freeze(['Maybe the moon follows the same road home', 'Maybe the train is later than the fog', 'Maybe the garden remembers the rain', 'Maybe tomorrow the sea will be calmer', 'Maybe the cat knows where the warmth goes']),
            Although: Object.freeze(['Although the kitchen is dark, the bread is still warm', 'Although the wind is cold, the square is full', 'Although nobody speaks, the room is not silent', 'Although the tide is out, the boats are waiting', 'Although night falls, the bakery glows']),
            Never: Object.freeze(['Never has the library smelled so much of rain', 'Never does the river hurry the same way twice', 'Never trust a sky that clear in the afternoon', 'Never does the market sleep past dawn', 'Never is the last train entirely empty'])
        }),
        lipogram: Object.freeze({
            e: Object.freeze(['Rain falls on dark roofs', 'A cat naps by your door', 'Morning brings a soft wind', 'Boats rock in calm harbors', 'That light on your wall is gold', 'A warm loaf sits by your window', 'Stars pop out, two by two']),
            a: Object.freeze(['The moon is up', 'Coffee keeps me here', 'The kettle whistles softly', 'Night settles on the town', 'The wind turns the book’s corner', 'Snow covers the rooftops', 'This bed is still soft']),
            o: Object.freeze(['The rain arrives at last', 'A candle flickers in the hall', 'The kettle sings', 'Spring returns, tender and green', 'The market wakes at first light', 'Stars light the dark blue field', 'Laughter carries far at night']),
            t: Object.freeze(['Rain falls on dark roofs', 'A dog sleeps here', 'Morning arrives in silence', 'Moonrise over calm sea', 'Coffee warms my hands', 'Snow covers sleepy hills', 'Harbor bells keep singing']),
            s: Object.freeze(['The rain fell all night', 'A cat curled up on my chair', 'The kettle hummed a little tune', 'Morning came without a cloud', 'The moon hung over the water', 'I left the window open', 'Warm bread, cold butter'])
        })
    }),
    fr: Object.freeze({
        count: Object.freeze([
            'La lune lave les toits anciens',
            'Le café fume encore tout seul',
            'Un train passe lentement au loin',
            'La pluie lave la place vide',
            'Le chat fait la sieste dehors',
            'Tout le pain sent encore bon',
            'La brume efface le petit chemin',
            'Une feuille tombe sans un bruit',
            'La marée revient tout doucement ici',
            'Le fleuve suit son propre cours'
        ]),
        first: Object.freeze({
            'Aujourd’hui': Object.freeze(['Aujourd’hui le pain a levé plus tôt', 'Aujourd’hui la pluie s’est arrêtée à midi', 'Aujourd’hui la mer paraît plus calme', 'Aujourd’hui le chat dort sur le rebord', 'Aujourd’hui le marché sent le citron']),
            Si: Object.freeze(['Si tu tends l’oreille, le four respire encore', 'Si le vent se lève, les toits se mettent à chanter', 'Si la brume descend, le port disparaît', 'Si on attend un peu, le train revient', 'Si le café refroidit, la conversation continue']),
            Comme: Object.freeze(['Comme chaque matin, la lumière entre par la fenêtre', 'Comme un chat, la journée s’étire lentement', 'Comme si de rien n’était, le fleuve continue', 'Comme une promesse, le pain garde sa chaleur', 'Comme toujours, la lune retrouve les toits']),
            'Peut-être': Object.freeze(['Peut-être la pluie reviendra avant le soir', 'Peut-être le bateau rentrera avec la marée', 'Peut-être le chat rêve du marché', 'Peut-être demain la brume sera plus légère', 'Peut-être le café restera chaud plus longtemps']),
            'Bien que': Object.freeze(['Bien que la nuit tombe, le port reste éveillé', 'Bien que le four soit éteint, le pain est chaud', 'Bien que personne ne parle, la cuisine est pleine', 'Bien que le vent souffle, la lampe tient bon', 'Bien que le café refroidisse, on reste à table']),
            Jamais: Object.freeze(['Jamais la mer ne répète la même vague', 'Jamais le marché ne dort après l’aube', 'Jamais deux matins ne sentent le même pain', 'Jamais le train n’arrive tout à fait à l’heure', 'Jamais la ville ne dort tout à fait'])
        }),
        lipogram: Object.freeze({
            e: Object.freeze(['Un chat dort sur un banc', 'Un point luit sur ton toit', 'Tout va, aucun souci', 'Un pont court sur un lac', 'Il fait bon aujourd’hui', 'Tout finira un matin', 'Un avion fait un bond là-haut']),
            a: Object.freeze(['Le thé refroidit dehors', 'Le soir tombe sur le port', 'Une lumière luit ici', 'Le vin sent bon ce soir', 'Le vent souffle doucement', 'Le ciel se remplit d’étoiles', 'Le livre reste ouvert']),
            s: Object.freeze(['La lune éclaire la ville', 'Le chat dort au coin du feu', 'Le café fume encore', 'La pluie tombe toute la nuit', 'Une feuille tombe doucement', 'La mer paraît calme', 'Le vent porte une odeur de pain']),
            i: Object.freeze(['La lune se lève au large', 'Le café fume encore', 'Une chanson monte de la mer', 'Le chat dort sur le canapé', 'Une averse a tout lavé', 'Le café sent bon chez nous', 'La mer reste belle et bleue']),
            t: Object.freeze(['La lune se lève sur la ville', 'Le café fume encore', 'La soupe bouillonne sur le feu', 'Une chanson passe au loin', 'La pluie caresse les carreaux', 'Le pain a une bonne odeur', 'La mer se repose'])
        })
    })
});

/**
 * The lines written by hand for a mirror's pool in a language, those that
 * hold the rule of the day's terms. Never more than a pool's worth is needed
 * of them: they fill what Gulliver's writings leave short.
 * @param {Lang} locale
 * @param {string} mirror
 * @param {MiroirTerms} terms
 * @returns {string[]}
 */
export function reserveLines(locale, mirror, terms) {
    const book = RESERVE[locale] ?? RESERVE.en;
    if (mirror === 'count') return [...book.count];
    if (mirror === 'first') return [...(book.first[/** @type {keyof typeof book.first} */ (terms.first)] ?? [])];
    if (mirror === 'lipogram') return [...(book.lipogram[/** @type {keyof typeof book.lipogram} */ (terms.forbidden)] ?? [])];
    return [];
}

/** Every reserve line with what it is held to, for the test that asks it of each. @returns {{ locale: Lang, mirror: string, terms: MiroirTerms, line: string }[]} */
export function everyReserveLine() {
    /** @type {{ locale: Lang, mirror: string, terms: MiroirTerms, line: string }[]} */
    const out = [];
    for (const [locale, book] of Object.entries(RESERVE)) {
        for (const line of book.count) out.push({ locale: /** @type {Lang} */ (locale), mirror: 'count', terms: { first: '', forbidden: '' }, line });
        for (const [word, lines] of Object.entries(book.first)) {
            for (const line of lines) out.push({ locale: /** @type {Lang} */ (locale), mirror: 'first', terms: { first: word, forbidden: '' }, line });
        }
        for (const [letter, lines] of Object.entries(book.lipogram)) {
            for (const line of lines) out.push({ locale: /** @type {Lang} */ (locale), mirror: 'lipogram', terms: { first: '', forbidden: letter }, line });
        }
    }
    return out;
}
