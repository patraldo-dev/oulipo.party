// Types for the duel's word engine and server flow.
//
// The modules themselves are plain JavaScript, like the rest of src/lib;
// they carry JSDoc against these declarations so that `svelte-check` can
// hold them to the same bar whatever a file happens to be named.

export type Lang = 'en' | 'es' | 'fr';
export type VerbPolicy = 'strict' | 'families';

/** Which verb policy a text is read under. */
export interface Policy {
    verbs: VerbPolicy;
}

/** One letter run of a text. Offsets index the normalized text. */
export interface Token {
    form: string;
    key: string;
    fn: boolean;
    content: boolean;
    start: number;
    end: number;
    line: number;
}

/** One word family of a text, with the surface forms it took. */
export interface WordType {
    key: string;
    display: string;
    forms: Record<string, number>;
    count: number;
    first: number;
}

export interface Analysis {
    lang: Lang;
    verbs: VerbPolicy;
    types: WordType[];
    vocabSize: number;
    contentTokens: number;
    functionTokens: number;
    shortTokens: number;
    totalTokens: number;
}

/** A marked word: where it sits and which family it belongs to. */
export interface Span {
    key: string;
    form: string;
    start: number;
    end: number;
    line: number;
}

/** One sent word and what it did to the draft. */
export interface Rope {
    key: string;
    forms: string[];
    hit: boolean;
    draftCount: number;
    draftForms: string[];
}

export interface Verdict {
    ropes: Rope[];
    invalid: string[];
    hits: number;
    misses: number;
    score: number;
    muzzlePct: number;
    draftTokens: number;
    draftTypes: number;
    storyTypes: number;
    storyTokens: number;
}

/** The contract every language file fulfils in the same shape. */
export interface LangConfig {
    code: Lang;
    minWordLength: number;
    apostrophe: 'split' | 'english';
    foldChars: Record<string, string> | null;
    functionSet: Set<string>;
    verbs: VerbPolicy;
    verbFamilyMap: Map<string, string>;
    fold: (form: string) => string | null;
    tiers: number[];
}

// ── Server side ────────────────────────────────────────────────────────

export type Row = Record<string, any>;

/** What the duel needs from D1 (and what the test double provides). */
export interface Statement {
    first(): Promise<Row | null>;
    all(): Promise<{ results?: Row[] }>;
    run(): Promise<{ meta?: { changes?: number } | void }>;
}
export interface Db {
    prepare(query: string): { bind(...args: unknown[]): Statement };
}

/** What the games need from the Workers AI binding. The language models on the
 *  account answer in one of two shapes: `{ response }`, or an OpenAI-style
 *  completion with the text under its first choice. An embedding model takes
 *  texts instead of messages and answers `{ data, shape }`. */
export interface Engine {
    run(
        model: string,
        input:
            | {
                  messages: { role: string; content: string }[];
                  max_tokens: number;
                  temperature: number;
                  /** For a model that reasons before it answers: how much to think. */
                  reasoning_effort?: 'low' | 'medium' | 'high';
              }
            | { text: string[] }
    ): Promise<{ response?: unknown; choices?: { message?: { content?: string }; text?: string }[]; data?: unknown; shape?: unknown }>;
}

export interface RewriteView {
    status: 'pending' | 'writing' | 'clean' | 'escaped';
    attempts: number;
    violations: string[];
    text: string;
    spans: Span[];
}

/** A side bet, as the result card shows it. */
export interface WagerOutcome {
    word: string;
    /** 'uses' — she used it — or 'absent' — she never did. */
    side: string;
    stake: number;
    /** 'open' until the round locks, then 'won', 'lost' or 'void'. */
    status: string;
    payout: number;
}

/** Who took an exchange: the member or him. Settled the moment it locks, by the hits. */
export type ExchangeOutcome = 'you' | 'him';

/** One exchange of the day, as it went: who took it and the marks of its sent words. */
export interface DayExchange {
    outcome: ExchangeOutcome;
    /** 🟢 per hit, 🔴 per miss, in the order the words were sent. */
    marks: string;
}

/**
 * The day's duel, first to two exchanges. Derived from today's rounds, never
 * stored: each locked round is an exchange, and `DUEL.pinHits` of his words
 * or more takes it.
 */
export interface DayDuel {
    mine: number;
    his: number;
    rounds: number;
    decided: boolean;
    winner: 'you' | 'him' | null;
    /** In the order they were locked. */
    exchanges: DayExchange[];
}

/** A duel of the day with its number: 1 is the day's, later ones were played again. */
export type CurrentDuel = DayDuel & { no: number };

/** A round of the duel as the player sees it. */
export interface RoundView {
    id: string;
    date: string;
    locale: Lang;
    policy: Policy;
    story: string;
    ropes: Rope[];
    ropeCount: number;
    storyTypes: number;
    hits: number;
    misses: number;
    score: number;
    /** The pot the piece played for: its words ÷ 15. */
    pot: number;
    /** What one hit paid under the wager sent: pot ÷ sent. */
    pays: number;
    /** The craft grade 0–3, or null for a round the model never graded. */
    craft: number | null;
    /** Points paid back for hit words she smuggled into her rewrite; null until the rewrite settles. */
    jailbreak: number | null;
    /** Hit words he had already written in an earlier round today; null for old rounds. */
    echoHits: number | null;
    /** What those echoing hits paid, already inside the score. */
    echoBonus: number | null;
    /** The round's side bets, settled at lock. */
    wagers: WagerOutcome[];
    /** The member's purse when the view was made; null when nobody asked. */
    purse: number | null;
    /** The day's duel this round belongs to. */
    /** The round's own duel — the day's, or one played again — as it stands after it. */
    duel: CurrentDuel;
    /** Which named wager the count was, as the index into `duel.contract.0…5`. */
    contractName: number;
    muzzlePct: number;
    tier: number;
    /** The minutes this round was given under the writing clock, and the seconds of writing it took; null without the clock. */
    timedMinutes: number | null;
    clockSeconds: number | null;
    draft: { text: string; tokens: number; spans: Span[] };
    rewrite: RewriteView;
}

/**
 * One member's day on the duel's board: the exchanges they took and lost.
 * The points are not on the board.
 */
export interface BoardRow {
    /** The member's id. */
    id: string;
    mine: boolean;
    name: string;
    /** The exchanges the day counts that were written under the clock — each with its number in the day — in the order they were locked. */
    clocks: { exchange: number; timedMinutes: number; clockSeconds: number }[];
    /** Exchanges taken today: a round with `DUEL.pinHits` of his words or more. */
    taken: number;
    /** Exchanges left to him today. */
    lost: number;
    /** The day's hits, in all: what breaks a tie. */
    hits: number;
    rounds: number;
}

// ── Siege ──────────────────────────────────────────────────────────

/** What a sent word was beside its hit or miss. A hit only one player sent is
 *  original; a hit every player sent is unanimous; a word among the prompt's
 *  own words earns no bonus either way. */
export type WordTag = 'plain' | 'original' | 'unanimous' | 'prompt';

export interface ScoredRope extends Rope {
    tag: WordTag;
}

/** One player's standing in a resolved siege. */
export interface SiegePlayer {
    userId: string;
    ropes: ScoredRope[];
    hits: number;
    misses: number;
    original: number;
    unanimous: number;
    bonus: number;
    score: number;
    storyTypes: number;
    /**
     * The minutes this round was given under the writing clock, and the
     * seconds of writing it took; null without the clock. Only the server's
     * view sets them (src/lib/server/siege.js): the scoring itself has no clock.
     */
    timedMinutes?: number | null;
    clockSeconds?: number | null;
}

/** A resolved siege: every player's words against the same hidden piece. */
export interface SiegeScore {
    players: SiegePlayer[];
    /** Every distinct word anyone sent, and every form of them: what her rewrite has to avoid. */
    union: { keys: string[]; forms: string[] };
    /** The share of her piece that anyone's hits put off-limits. */
    muzzlePct: number;
}

/** One player as the room's table lists them. */
export interface SiegeRow {
    userId: string;
    name: string;
    mine: boolean;
    rank: number;
    hits: number;
    misses: number;
    original: number;
    unanimous: number;
    bonus: number;
    score: number;
    /** The minutes this round was given under the clock, and the seconds of writing it took; null without the clock. */
    timedMinutes: number | null;
    clockSeconds: number | null;
}

/** What a player may see of a room. Before a round resolves nobody's words leave the server, and neither does the hidden piece. */
export interface SiegeView {
    code: string;
    locale: Lang;
    date: string;
    status: 'writing' | 'resolved' | 'lapsed';
    /** none: not counted in yet; the page's first ask does that. writing: in for
     *  today and not locked yet. locked: in, and locked. out: sitting out today.
     *  late: the round is over and this player never locked. */
    you: 'none' | 'writing' | 'locked' | 'out' | 'late';
    /** The day's prompt, once it has been written. */
    prompt: string;
    promptReady: boolean;
    /** How many have locked, and how many more are counted in for today. */
    locked: number;
    present: number;
    players: { userId: string; name: string; locked: boolean; mine: boolean }[];
    /** Only once the round has resolved. */
    result: {
        players: number;
        unionSize: number;
        muzzlePct: number;
        mine: SiegePlayer | null;
        table: SiegeRow[];
        draft: { text: string; spans: Span[] };
        rewrite: RewriteView;
    } | null;
    earlier: { date: string; status: 'resolved' | 'lapsed'; score: number | null }[];
    /** The clock the room lit for today's round: the times, and where it stands. Null while the room has none. */
    clock: RoomClockView | null;
    /** The round is being written without a clock, this player is at their sheet, and two at least have the room open: the player may light it. */
    canOpenClock: boolean;
    /** The room's clock is lit, its sheet not open yet, and this player lit it: they may put it out. */
    canDropClock: boolean;
    /** The server's own now when the view was made, for the page to count the clock to. */
    serverNow: number;
}

/** The clock of a room's round, as the page takes it from the server. */
export interface RoomClockView {
    minutes: number;
    startsAt: number;
    endsAt: number;
    /** count: the sheet is covered and ten is counted. run: the sheet takes text. low: the last seconds. out: it ran out, or a whole piece stopped it. */
    phase: 'count' | 'run' | 'low' | 'out';
    /** Whoever stopped the clock with a whole piece, while it ran; null while it runs its course. */
    stoppedBy: string | null;
}

// ── Smuggle ────────────────────────────────────────────────────────────

/** Highlight kind on a finished Smuggle piece. */
export type SmuggleKind = 'smuggled' | 'caught' | 'decoy';

/** One highlighted word in a finished Smuggle piece. */
export interface SmuggleSpan {
    start: number;
    end: number;
    kind: SmuggleKind;
    word: string;
}

/** One contiguous slice of a finished Smuggle piece for rendering. */
export interface SmuggleSegment {
    text: string;
    kind: SmuggleKind | null;
}

/** What anyone — signed in or not — may see before submitting today's Smuggle. */
export interface SmuggleDayView {
    date: string;
    locale: Lang;
    prompt: string;
    /** The five words to weave in. Gulliver's piece stays hidden until submission. */
    words: string[];
}

/** A page played again, as it is written under: the day's page's shape with the page's number in its day — 2 is the first played again. */
export type SmuggleReplayPage = SmuggleDayView & { replay: number };

/** One completed Smuggle play, returned on submit and on reloads the same day. */
export interface SmuggleEntryView {
    id: string;
    date: string;
    locale: Lang;
    prompt: string;
    words: string[];
    story: string;
    wordCount: number;
    guesses: string[];
    spotted: string[];
    smuggledWords: string[];
    /** Dealt words the piece does not hold — a round under the clock need not use all five. Neither caught nor smuggled. */
    absent: string[];
    decoys: string[];
    smuggled: number;
    spottedCount: number;
    /** The minutes this round was given under the clock, and the seconds of writing it took; null without the clock. */
    timedMinutes: number | null;
    clockSeconds: number | null;
    note: string;
    /** How Gulliver went about it: 'scan' when the customs scanner ranked the words, 'blind' when he guessed. */
    scanner: 'scan' | 'blind';
    /** Gulliver's own hidden piece for today, revealed once the member submits. */
    gulliverPiece: string;
    /** 2 and later on a page played again that day — kept, scoring nothing; absent on the day's page. */
    replay?: number;
}

/** One member's standing on today's Smuggle board. */
export interface SmuggleBoardRow {
    id: string;
    mine: boolean;
    name: string;
    smuggled: number;
    wordCount: number;
    /** The minutes this round was given under the clock, and the seconds of writing it took; null without the clock. */
    timedMinutes: number | null;
    clockSeconds: number | null;
}

/** One player's place in a Sneakle room's table. */
export interface SneakRow {
    userId: string;
    name: string;
    mine: boolean;
    rank: number;
    /** Points won for words that got past the readers. */
    smuggled: number;
    /** Points won and lost by what this player picked in the others' pieces. */
    caught: number;
    /** Points besides the words: for stopping the clock of the room, or for a challenge. */
    bonus: number;
    score: number;
}

/** One player's piece after a Sneakle round resolves: what they were dealt, who caught what, and what each reader picked. */
export interface SneakPieceView {
    userId: string;
    name: string;
    story: string;
    words: string[];
    /** Dealt words no reader picked, and those at least one reader did. */
    smuggled: string[];
    spotted: string[];
    /** Dealt words the piece does not hold: nobody's. */
    absent: string[];
    /** Words a reader picked that were never dealt. */
    decoys: string[];
    caughtBy: { word: string; names: string[] }[];
    reads: { readerId: string; name: string; mine: boolean; hits: string[]; decoys: string[]; points: number }[];
    /** Gulliver took this piece out of the round on a challenge: its words earned nobody anything. */
    voided: boolean;
    /** Brought to Gulliver in the reading: who brought it, and what he said. */
    challenge: SneakRuling | null;
}

/** Gulliver's ruling on a piece brought to him in a round's reading: whether it answers the round's stimulus, and nothing else. */
export interface SneakRuling {
    /** 'out': he took the piece from the round. 'in': he let it stand. */
    verdict: 'in' | 'out';
    /** His one line: what in the piece meets the stimulus, or what it goes on about instead. */
    why: string;
    /** Who brought the piece to him. */
    by: string;
    /** This player brought it. */
    mine: boolean;
}

/** A Sneakle room as one player sees it. */
export interface SneakView {
    code: string;
    locale: Lang;
    date: string;
    status: 'writing' | 'guessing' | 'resolved' | 'lapsed';
    you: 'none' | 'writing' | 'out' | 'guessing' | 'guessed' | 'late' | 'done';
    prompt: string;
    promptReady: boolean;
    /** The five dealt to this player, and to nobody else. */
    words: string[];
    locked: number;
    present: number;
    players: { userId: string; name: string; locked: boolean; mine: boolean; guessed: boolean }[];
    /** The others' pieces, once the round is open for reading. Never before. */
    pieces: {
        userId: string;
        name: string;
        story: string;
        guessed: boolean;
        /** Gulliver took it from the round on a challenge: read by nobody, earning nobody anything. */
        voided: boolean;
        /** Brought to Gulliver in the reading: who brought it, and what he said. */
        challenge: SneakRuling | null;
    }[];
    /** The rulings Gulliver has given in the round, each by who brought the piece. */
    challenges: { target: string; challenger: string; verdict: 'in' | 'out'; why: string; mine: boolean }[];
    /** While the round is read, this player may still bring one piece to Gulliver: once each. */
    canChallenge: boolean;
    result: {
        players: number;
        table: SneakRow[];
        mine: {
            smuggled: number;
            caught: number;
            score: number;
            /** Points besides the words: for stopping the clock of the room, or for a challenge. */
            bonus: number;
            /** The minutes this piece's round was given under the clock, and the seconds of writing it took; null without the clock. */
            timedMinutes: number | null;
            clockSeconds: number | null;
            /** The minutes this player's reading was given under a clock, and the seconds it took; null without one. */
            readTimedMinutes: number | null;
            readClockSeconds: number | null;
        } | null;
        pieces: SneakPieceView[];
    } | null;
    /** The round shown: the room's latest, numbered in the room from its first. */
    roundId: string;
    roundNo: number;
    roundDate: string;
    /** The rounds before this one that ended. */
    earlier: { no: number; date: string; status: 'resolved' | 'lapsed'; score: number | null }[];
    /** Everyone in the room now, in the order they entered it. */
    members: SneakMember[];
    /** This player runs the room: they may take a player out of it, and hand it on. */
    host: boolean;
    /** Whoever runs the room has not been seen for a while, so this player may take it. */
    canTakeHost: boolean;
    /** The round is over, and this player may open the next one now. */
    canNext: boolean;
    /** Why not, when `canNext` is false: nobody else is at the table, or the day's rounds are spent. */
    nextWhy: '' | 'alone' | 'limit';
    /** The clock the room lit for the round shown: the times, and where it stands. Null while the room has none. */
    clock: RoomClockView | null;
    /** The round is being written without a clock, this player is at their sheet, and two at least have the room open: the player may light it. */
    canOpenClock: boolean;
    /** The room's clock is lit, its sheet not open yet, and this player lit it or runs the room: they may put it out. */
    canDropClock: boolean;
    /** The server's own now when the view was made, for the page to count the clock to. */
    serverNow: number;
}

/** One member of a Sneakle room, as the room's list shows them. */
export interface SneakMember {
    userId: string;
    name: string;
    host: boolean;
    mine: boolean;
    /** Their page asked after the room a moment ago. */
    here: boolean;
    /** Counted in the round under way. */
    playing: boolean;
    /** Stepped out of the round under way by their own choice. */
    out: boolean;
    locked: boolean;
    guessed: boolean;
}

/** One Sneakle room a player belongs to, for the door. */
export interface SneakRoomRow {
    code: string;
    locale: Lang;
    members: number;
    status: 'idle' | 'writing' | 'guessing' | 'resolved' | 'lapsed';
    present: number;
    locked: number;
    youLocked: boolean;
    youGuessed: boolean;
    canLeave: boolean;
}

/** One member's standing on today's Sneakle board. */
export interface SneakBoardRow {
    id: string;
    mine: boolean;
    name: string;
    rank: number;
    score: number;
    smuggled: number;
    caught: number;
    rooms: number;
    /** How many of the day's rounds this member wrote under the clock. */
    timed: number;
}

// ── Vanish ─────────────────────────────────────────────────────────────

/** One Vanish lipogram step (1, 2, or 3) for a day and language: cleared, or — sent as the writing clock ran out — kept as an attempt that was not. */
export interface VanishEntryView {
    id: string;
    date: string;
    locale: Lang;
    step: number;
    letter: string;
    story: string;
    wordCount: number;
    /** Whether the step was cleared. One that was not clears nothing, and the day ends there. */
    cleared: boolean;
    /** How many banned letters the kept text holds. */
    slips: number;
    /** The minutes this step was given under the clock, and the seconds of writing it took; null without the clock. */
    timedMinutes: number | null;
    clockSeconds: number | null;
}

/** One member's standing on today's Vanish board. */
/** A pass of Vanish played again, as the page reads it: its number in its day (from 2), its three letters, and the steps it holds already — as the day's are read. */
export interface VanishReplayPass {
    pass: number;
    letters: [string, string, string];
    entries: VanishEntryView[];
}

export interface VanishBoardRow {
    id: string;
    mine: boolean;
    name: string;
    steps: number;
    totalWords: number;
    /** Only the cleared steps that were written under the clock, each with its time. */
    clocks: { step: number; timedMinutes: number; clockSeconds: number }[];
}

// ── Snowball ──────────────────────────────────────────────────────────

/** One ball of Snowball for a day and language, in one of its forms: the day's (`replay` 1), or one rolled again after it — kept, scoring nothing. */
export interface SnowballEntryView {
    id: string;
    date: string;
    locale: Lang;
    /** `words`, `letters` or `single`. */
    form: string;
    /** The ball's number in its form's day: 1 is the day's ball, the one that counts. */
    replay: number;
    story: string;
    lineCount: number;
    /** How far the ball rolled: the lines in a row, from the first, that keep the rule. */
    reached: number;
    /** The medals that far: 0, 1, 2 or 3. */
    medals: number;
    wordCount: number;
    letterCount: number;
    /** How many lines of the kept text, from the first that broke the rule, do not stand. */
    slips: number;
    /** The minutes this ball was given under the clock, and the seconds of writing it took; null without the clock. */
    timedMinutes: number | null;
    clockSeconds: number | null;
}

/** One member's standing on today's Snowball board of one form. */
export interface SnowballBoardRow {
    id: string;
    mine: boolean;
    name: string;
    /** The place on the board: those who came as far share it. */
    place: number;
    reached: number;
    medals: number;
    /** The day's ball's time, when it was written under the clock. */
    clocks: { step: number; timedMinutes: number; clockSeconds: number }[];
}

// ── Miroir ─────────────────────────────────────────────────────────────

/** A day's pool of one mirror of Miroir, as a page may have it before any poem is sent: the lines in the order they are shown. */
export interface MiroirPoolView {
    /** `count`, `first` or `lipogram`. */
    mirror: string;
    /** What the day asks: the word every line of `first` begins with, and the letter no line of `lipogram` carries. */
    terms: { first: string; forbidden: string };
    /** What the lines all speak of. */
    subject: string;
    /** Ten lines, in the order the pool is shown in. */
    lines: string[];
}

/** A poem of Miroir: six lines of a pool, and the place each had in it as shown, counted from one. */
export interface MiroirPoemView {
    poem: string[];
    order: number[];
}

/** A poem a player sent for a day and language in one mirror: the day's (`replay` 1), or one made again after it — kept, counting nothing. */
export interface MiroirEntryView {
    id: string;
    date: string;
    locale: Lang;
    /** `count`, `first` or `lipogram`. */
    mirror: string;
    /** The poem's number in its mirror's day: 1 is the day's poem, the one that counts. */
    replay: number;
    poem: string[];
    /** Where each line stood in the pool as it is shown, counted from one. */
    order: number[];
    /** Which of the two poems the player keeps: their own or Gulliver's; nothing yet. */
    choice: '' | 'mine' | 'gulliver';
}

// ── Miroir in a room ───────────────────────────────────────────────────

/** A phase of a round of Miroir in a room. */
export type MiroirRoomPhase = 'writing' | 'assembling' | 'voting' | 'done';

/** A player of the room as the round sees them. */
export interface MiroirRoomPlayer {
    userId: string;
    name: string;
    mine: boolean;
    here: boolean;
    /** They sent their three lines — or their poem, or their vote — for the phase the round is in; `wrote`, `made` and `voted` each hold once they are done. */
    wrote: boolean;
    made: boolean;
    voted: boolean;
}

/** A line of the round's pool, in the order the pool is shown. */
export interface MiroirRoomLineView {
    id: number;
    text: string;
    mine: boolean;
    /** Who wrote it: from the voting on, and never while the poems are being made. */
    by: string | null;
}

/** A poem of the round: six places of the pool as it is shown. */
export interface MiroirRoomPoemView {
    id: string;
    mine: boolean;
    by: string;
    places: number[];
}

/** A vote of the round, as it is read once the round is over. */
export interface MiroirRoomVoteView {
    voter: string;
    poem: string | null;
    line: string | null;
    /** The poem and the line as they are kept, to count a vote to one of them. */
    poemId: string | null;
    lineId: number | null;
}

/** A round of Miroir in a room, as one player sees it. */
export interface MiroirRoomRoundView {
    id: string;
    no: number;
    day: string;
    /** `count`, `first` or `lipogram`. */
    mirror: string;
    terms: { first: string; forbidden: string };
    phase: MiroirRoomPhase;
    players: MiroirRoomPlayer[];
    /** This player's own: their three lines as they sent them (null in a place not written), their poem, their vote. */
    mine: { lines: (string | null)[]; poem: number[] | null; votes: { poem: string | null; line: number | null } };
    /** The pool, from the assembling on; empty while the lines are being written. */
    pool: MiroirRoomLineView[];
    /** Every poem, from the voting on. */
    poems: MiroirRoomPoemView[];
    /** Every vote, once the round is over. */
    votes: MiroirRoomVoteView[];
    /** The points of the round, most first, once it is over: of everyone who played and whoever is in the room, with nothing where nothing was given. */
    points: { userId: string; name: string; mine: boolean; points: number }[];
    /** Those who took the round, once it is over: none when no point was given. */
    leaders: string[];
    /** Gulliver brought his lines to this round. */
    his: boolean;
}

/** A room of Miroir as one player sees it. */
export interface MiroirRoomView {
    code: string;
    locale: Lang;
    date: string;
    /** The room's latest round's phase, or `idle` when it has none. */
    status: 'idle' | MiroirRoomPhase;
    now: number;
    members: { userId: string; name: string; host: boolean; mine: boolean; here: boolean }[];
    /** This player runs the room. */
    host: boolean;
    canTakeHost: boolean;
    /** A round may be opened now, by this player. */
    canOpen: boolean;
    /** This player runs the room, and the round is under way: they may close its phase. */
    canClose: boolean;
    nextWhy: '' | 'alone' | 'limit';
    round: MiroirRoomRoundView | null;
    /** The room's points of the day, most first — and among equals in points, whoever took more rounds first: the players', and Gulliver's. */
    tally: { userId: string; name: string; mine: boolean; points: number; rounds: number }[];
    /** The day's rounds before the latest one, with who took each. */
    earlier: { no: number; mirror: string; leaders: string[]; points: number }[];
}

/** A room of Miroir the player is in, for the door: how its latest round stands. */
export interface MiroirRoomRow {
    code: string;
    locale: Lang;
    members: number;
    status: 'idle' | MiroirRoomPhase;
}

// ── Ruleta in a room ───────────────────────────────────────────────────

/** A round of Ruleta in a room is under way or over. */
export type RuletaRoomPhase = 'playing' | 'done';

/** One move of a round of Ruleta in a room, as the players see it. */
export interface RuletaRoomMoveView {
    /** A letter asked for, a hint taken, a naming, a turn passed, or the ending. */
    type: 'letter' | 'hint' | 'guess' | 'pass' | 'end';
    /** Who made it, by the name they go by; empty when nobody did. */
    by: string;
    mine: boolean;
    letter: string;
    found: boolean;
    /** The slice a letter was asked under, and the kind a naming named. */
    slice: string;
    points: number;
    /** A naming that was the phrase or the secret. */
    ok: boolean;
    /** A naming of another secret the phrase keeps as well. */
    weaker: boolean;
    /** A naming that said the phrase; an ending that said it or completed it. */
    phrase: boolean;
    /** `time` or `gone` for a turn passed; how the round ended for the ending; the kind and parameter a naming named. */
    why: string;
    /** What was said when the phrase was said, as the table may read it; empty for every other move. */
    said: string;
}

/** A round of Ruleta in a room, as one player sees it. */
export interface RuletaRoomRoundView {
    id: string;
    no: number;
    day: string;
    phase: RuletaRoomPhase;
    /** The phrase with its letters hidden until they are asked for; whole once the round is over. */
    words: string[];
    /** The letters asked for, in order, and whether each is in the phrase. */
    asked: { letter: string; found: boolean; by: string }[];
    /** The last moves of the round, oldest first. */
    trail: RuletaRoomMoveView[];
    /** The slice the wheel gave and that waits to be played; empty when none does. */
    slice: string;
    /** Whose turn it is, how long it has, and how many seconds a verdict still stands before it begins (0 once it has begun); null once the round is over. */
    turn: { userId: string; name: string; mine: boolean; left: number; holds: number } | null;
    turnNo: number;
    /** The key of the hint the wheel gave this player alone, and only to them; empty when they took none. */
    hint: string;
    /** The points of the round so far, most first: of everyone in the room and everyone who played. */
    scores: { userId: string; name: string; mine: boolean; points: number }[];
    /** How the round ended, who ended it, and when, by the server's clock; once it is over. */
    end: { how: 'rule' | 'phrase' | 'complete' | 'closed'; by: string; mine: boolean; at: number | null } | null;
    /** The secret, once the round is over. */
    secret: { kind: string; param: string } | null;
}

/** A room of Ruleta as one player sees it. */
export interface RuletaRoomView {
    code: string;
    locale: Lang;
    date: string;
    /** The room's latest round's phase, or `idle` when it has none. */
    status: 'idle' | RuletaRoomPhase;
    now: number;
    members: { userId: string; name: string; host: boolean; mine: boolean; here: boolean }[];
    /** This player runs the room. */
    host: boolean;
    canTakeHost: boolean;
    /** A round may be opened now, by this player. */
    canOpen: boolean;
    /** This player runs the room, and a round is under way: they may close it. */
    canClose: boolean;
    nextWhy: '' | 'alone' | 'limit';
    round: RuletaRoomRoundView | null;
    /** The room's points of the day, most first — and among equals in points, whoever took more rounds first. */
    tally: { userId: string; name: string; mine: boolean; points: number; rounds: number }[];
    /** The day's rounds before the latest one, with who took each. */
    earlier: { no: number; how: string; by: string; points: number }[];
}

/** A room of Ruleta the player is in, for the door: how its latest round stands. */
export interface RuletaRoomRow {
    code: string;
    locale: Lang;
    members: number;
    status: 'idle' | RuletaRoomPhase;
}

// ── Basta ──────────────────────────────────────────────────────────────

/** One line of a closed Basta sheet: the answer, the verdict on it, and its points. */
export interface BastaRowView {
    id: string;
    word: string;
    /** Set by code where the answer was left blank, does not begin with the letter (or, in Al revés, end with it), holds a letter the variant forbids, is not the five letters Literario asks, or repeats another line of the sheet. */
    fault: '' | 'blank' | 'not_letter' | 'not_end' | 'forbidden' | 'not_five' | 'repeated';
    valid: boolean;
    /** Why Gulliver did not let it stand; empty where it stands, and where code settled it. */
    why: string;
    /** How many others at the table wrote the same answer. */
    others: number;
    points: number;
    /** What Gulliver wrote in this category; empty where he left it blank. */
    gulliver: string;
}

/** A round of Basta closed on a day, in one language. */
export interface BastaEntryView {
    id: string;
    date: string;
    locale: Lang;
    letter: string;
    seconds: number;
    score: number;
    rows: BastaRowView[];
    /** How many sat at the table besides the player: Gulliver, and up to seven who closed a round before. */
    table: number;
    /** The variant played: `classico`, or one of the second wall. */
    variant: string;
    /** The letter a round of this variant may not hold (Sin E); empty where any may. */
    forbidden: string;
    /** 2 and later on a round played again that day — kept, scoring nothing; absent on the day's round. */
    replay?: number;
}

/** A round of Basta played again, as the page reads it before its sheet closes: never Gulliver's. */
export interface BastaReplayRound {
    variant: string;
    /** The round's number in its day: 2 is the first played again. */
    replay: number;
    letter: string;
    /** The letter it may not hold (Sin E); empty where any may. */
    forbidden: string;
    seconds: number;
}

/** One member's standing on today's Basta board. */
export interface BastaBoardRow {
    id: string;
    mine: boolean;
    name: string;
    score: number;
    seconds: number;
}

// ── Basta in a room ────────────────────────────────────────────────────

/** One line of a sheet scored in a room: what was written, what it got, and who else wrote it. */
export interface BastaRoomLine extends BastaRowView {
    /** The key of the text that names the line (`basta.cat_*`). */
    label: string;
    /** Who else at the table wrote the same answer, Gulliver among them. */
    also: string[];
}

/** One sheet of a round in a room, as it is read once the round is scored. */
export interface BastaRoomSheet {
    userId: string;
    name: string;
    mine: boolean;
    /** The sheet reached the server before the clock's grace was over. */
    closed: boolean;
    /** Gulliver was asked as often as he is asked, and could not read it: what code could not settle does not stand. */
    unread: boolean;
    score: number;
    rows: BastaRoomLine[];
}

/** The table of a round in a room, once it is made. */
export interface BastaRoomTable {
    standings: { userId: string; name: string; mine: boolean; score: number; gulliver: boolean; unread: boolean }[];
    /** Every sheet, this player's first. */
    sheets: BastaRoomSheet[];
    /** Gulliver's own sheet, scored as any other. Null when he wrote none this round. */
    gulliver: { score: number; rows: BastaRoomLine[] } | null;
}

/** The room's latest round, as one player sees it. */
export interface BastaRoomRound {
    id: string;
    no: number;
    day: string;
    variant: string;
    /** Told from just before the start, and never sooner: empty until then. */
    letter: string;
    forbidden: string;
    seconds: number;
    /** When the clock starts and ends for the whole table, in milliseconds from the epoch, by the server's clock. */
    startsAt: number;
    endsAt: number;
    /** This player had the room open when the round opened, and has a sheet in it. */
    inRound: boolean;
    /** This player's sheet: what they closed, and its lines once the round is scored. */
    mine: ({ answers: Record<string, string>; seconds: number } & BastaRoomSheet) | null;
    /** Who has a sheet in the round, and whether it is closed. Never a word before the table. */
    players: { userId: string; name: string; mine: boolean; closed: boolean }[];
    /** Gulliver's sheet, with the table and never before it. */
    gulliver: Record<string, string> | null;
    table: BastaRoomTable | null;
}

/** A room of Basta, as one player sees it. */
export interface BastaRoomView {
    code: string;
    locale: Lang;
    date: string;
    /** `idle` when the room has no round to show; then where its latest round stands. */
    status: 'idle' | 'countdown' | 'playing' | 'judging' | 'scored';
    /** The server's clock when the view was made, in milliseconds from the epoch, to read the round's times by. */
    now: number;
    round: BastaRoomRound | null;
    /** Everyone in the room now, in the order they entered it. */
    members: { userId: string; name: string; host: boolean; mine: boolean; here: boolean; playing: boolean }[];
    /** This player runs the room: they may take a player out of it, and hand it on. */
    host: boolean;
    /** Whoever runs the room has not been seen for a while, so this player may take it. */
    canTakeHost: boolean;
    /** A round may be opened now: the last one is over, and another player has the room open. */
    canOpen: boolean;
    /** Why not, when `canOpen` is false: nobody else has the room open, or the day's rounds are spent. */
    nextWhy: '' | 'alone' | 'limit';
    /** The room's standings for the day, over its scored rounds: most points first. Gulliver is one of the players (`userId: 'gulliver'`). */
    tally: { userId: string; name: string; mine: boolean; score: number; rounds: number }[];
    /** The rounds before the latest one, today, that were scored. */
    earlier: { no: number; variant: string; letter: string; score: number | null }[];
}

/** One Basta room a player belongs to, for the door. */
export interface BastaRoomRow {
    code: string;
    locale: Lang;
    members: number;
    status: 'idle' | 'countdown' | 'playing' | 'judging' | 'scored';
    /** The variant of the room's latest round; empty where there is none. */
    variant: string;
}

// ── Shared to Discord ──────────────────────────────────────────────────

/** A result of today as it goes to the site's Discord channel: the site's own lines over one player's numbers. */
export interface ShareCard {
    /** The game as the server names it; `sneak`, `siege` and `basta-room` are rooms. */
    game: 'smuggle' | 'vanish' | 'duel' | 'basta' | 'sneak' | 'siege' | 'basta-room' | 'snowball' | 'miroir';
    /** The game's day the result belongs to. */
    day: string;
    locale: Lang;
    /** What names the result inside its game: the day and the language alone (and the variant, for Basta), the round's id in a room. */
    roundKey: string;
    /** The sharer as the card names them: their display name, or a guest's label. Empty when nothing is left of a name. */
    author: string;
    title: string;
    description: string;
    /** Short lines under the description: a number under its name. */
    fields: { name: string; value: string }[];
    /** The stripe along the card's side, in the game's colour. */
    color: number;
    /** Where the card's title leads: the game's page. */
    url: string;
    /** The picture of that page the site keeps for links; empty where there is none. */
    image: string;
    footer: string;
}

// ── Ruleta ─────────────────────────────────────────────────────────────

/** A turn's mark on a round's trail. */
export interface RuletaMark {
    /** A letter asked for, a hint taken, a naming — or the turn the wheel took (2027-01-01). */
    type: 'letter' | 'hint' | 'guess' | 'lose';
    letter?: string;
    found?: boolean;
    /** The slice was double or nothing, and the letter was in the phrase: the turn was not spent. */
    refunded?: boolean;
    right?: boolean;
    /** The secret named is true of the phrase too, but a lesser truth than the day's. */
    weaker?: boolean;
    /** It was the phrase that was said. */
    phrase?: boolean;
    /** The kind of the secret that was named, and its parameter, as they were named. */
    kind?: string;
    param?: string;
    /** The naming was the last chance: the turns were spent, it cost no turn, and the round ended on it. */
    last?: boolean;
}

/** A round of Ruleta as a page may have it: the phrase with its letters hidden while the round is open, and whole with its secret once it is over. */
export interface RuletaRoundView {
    id: string;
    date: string;
    locale: Lang;
    /** The round's number in its day: 1 is the day's round, the one that counts. */
    replay: number;
    /** One string a word: a letter not yet asked is a line, a letter asked is shown as the phrase writes it, and an apostrophe or a hyphen as it stands. Whole once the round is over or the phrase is said. */
    words: string[];
    /** The letters asked for, in order, and whether each is in the phrase. */
    asked: { letter: string; found: boolean }[];
    trail: RuletaMark[];
    /** The turns spent, of the eight a round holds. */
    turns: number;
    left: number;
    /** The slice the wheel gave and nobody has played yet; '' while none is pending. */
    slice: string;
    /** The slice the wheel gave with this very answer and took back at once — the one that loses the turn, spent already; '' in any other answer. */
    gave: string;
    /** A key of the page's language naming the kind of the secret, once the wheel has given a hint; '' before. */
    hint: string;
    phraseSaid: boolean;
    over: boolean;
    won: boolean;
    /** Three for the secret named with five turns or more to spare, two for the secret named later, one for the phrase said alone, nothing for a round that ran out. */
    medal: 0 | 1 | 2 | 3;
    how: '' | 'rule' | 'phrase';
    /** The secret — its kind, its parameter and the phrase — once the round is over; null before. */
    secret: { kind: string; param: string; phrase: string } | null;
    /** The turns the round had to spare when it ended. */
    endedLeft: number;
}

export interface RuletaBoardRow {
    id: string;
    mine: boolean;
    name: string;
    /** The place on the board: those who came out alike share it. */
    place: number;
    medal: number;
    left: number;
    how: '' | 'rule' | 'phrase';
}

// ── The Aduana ──────────────────────────────────
/** A piece of the day's text as the page prints it: a string where no word stands alone, or one word with the key a mark names (`the line:the word's number in it`) and what stands in its place — the word itself where nothing was changed, so that before an inspection no word looks different from another. */
export type CustomsPiece = string | { k: string; w: string };

/** The day of the Aduana as the page sees it before an inspection: the text, the hints it may give and, for a lead of the encyclopedia, its credit — never which five words were changed. */
export interface CustomsDayView {
    date: string;
    locale: Lang;
    /** `text`: a text of literature, history or song; `encyclopedia`: the lead of an article. */
    register: 'text' | 'encyclopedia';
    /** `lines`: a verse or a paragraph on each line; `sentences`: the sentences of a lead, run on with a space between them. */
    flow: 'lines' | 'sentences';
    /** For each line of the text, its pieces. */
    lines: CustomsPiece[][];
    /** The hints a day may give: three of a text of the bank, none of a lead of the encyclopedia. */
    hints: number;
    credit: { title: string; link: string } | null;
}

/** Where the day's text comes from — said only once the inspection is made. */
export interface CustomsSourceView {
    register: 'text' | 'encyclopedia';
    /** What it is, for the first hint (`poem`, `fable`, `speech`…); `article` for a lead. */
    kind: string;
    title: string;
    author: string;
    anonymous: boolean;
    year: number | null;
    century: number | null;
    /** Where it was read: its Wikisource page, or the revision of its article. */
    link: string;
}

/** One of the five changed words of the day, as the inspection shows it. */
export interface CustomsFake {
    k: string;
    /** What it said. */
    word: string;
    /** What stands in its place. */
    with: string;
    /** Whether the player marked it. */
    found: boolean;
}

/** An inspection of the day's text as the player sees it once it is made. */
export interface CustomsRoundView {
    id: string;
    date: string;
    locale: Lang;
    /** How many of the five changed words were marked. */
    count: number;
    /** The hints taken before the inspection. */
    hints: number;
    /** The five changed words in the order of the text. */
    fakes: CustomsFake[];
    /** The five marks, in the order they were made. */
    marks: string[];
    /** The marks that fell on a word the text says itself. */
    wrong: string[];
    /** Five squares for a line of sharing: green for a changed word caught, white for one that slipped past. */
    squares: string;
}

/** What a player has of the day before and after the inspection. */
export interface CustomsMine {
    hints: number;
    round: CustomsRoundView | null;
}

/** What a hint says: the first, what the text is and when; the second, its title; the third, who wrote it. */
export interface CustomsHint {
    n: number;
    kind?: string;
    year?: number | null;
    century?: number | null;
    title?: string;
    author?: string;
    anonymous?: boolean;
}

export interface CustomsBoardRow {
    id: string;
    mine: boolean;
    name: string;
    /** The place on the table: those who came out alike share it. */
    place: number;
    found: number;
    hints: number;
}
