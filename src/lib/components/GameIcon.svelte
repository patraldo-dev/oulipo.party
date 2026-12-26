<script>
    /**
     * One of the game's tiles: a flat square of one bright colour with a
     * simple glyph drawn as geometry, so it stays crisp from a phone up to
     * the hero. Decorative unless a label is given: the heading beside it
     * says what it is.
     * @type {{ icon: 'duel' | 'siege' | 'sneak' | 'smuggle' | 'vanish' | 'basta' | 'snowball' | 'miroir' | 'ruleta' | 'customs' | 'prompt' | 'write' | 'send' | 'score' | 'sappho' | 'board' | 'coin' | 'chat' | 'voice', size?: number, label?: string }}
     */
    let { icon, size = 40, label = '' } = $props();

    /** Editorial pastel tiles paired with crisp ink-black glyphs. */
    const TILES = {
        /** Duel: periwinkle blue. */
        duel: ['#9ec2ff', '#121212'],
        /** Siege: warm coral. */
        siege: ['#f0a198', '#121212'],
        /** The room game where each player hides their own words: dusty lilac. */
        sneak: ['#cbb2e8', '#121212'],
        /** Smuggle: a page of writing with one word slipping out of line. Seafoam-mint. */
        smuggle: ['#b5e0d5', '#121212'],
        /** Vanish: a banned letter struck clean through. Spelling Bee butter-gold. */
        vanish: ['#f7da21', '#121212'],
        /** Basta: a sheet of ruled lines with its letter standing on it. Warm apricot. */
        basta: ['#f5c182', '#121212'],
        /** Snowball: three balls stacked, each larger than the last — its medals. Dusty rose. */
        snowball: ['#f2b5cf', '#121212'],
        /** Miroir: a hand mirror whose glass holds lines of a poem. Pale steel blue. */
        miroir: ['#a9c8e0', '#121212'],
        /** Ruleta: a wheel of eight slices with a pointer over it. Soft sage green. */
        ruleta: ['#c9e5b0', '#121212'],
        /** The Aduana: a travelling bag on the counter, a stamp on its side. Soft kraft. */
        customs: ['#f2d2a9', '#121212'],
        /** Today's prompt: Spelling Bee butter-gold. */
        prompt: ['#f7da21', '#121212'],
        /** Your piece: Strands seafoam-mint. */
        write: ['#b5e0d5', '#121212'],
        /** The words you send: warm apricot. */
        send: ['#f5c182', '#121212'],
        /** The score: Connections lilac. */
        score: ['#cbb2e8', '#121212'],
        /** Gulliver's own writing: dusty rose. */
        sappho: ['#f2b5cf', '#121212'],
        /** The day's board: Spelling Bee gold trophy. */
        board: ['#f7da21', '#121212'],
        /** The purse: soft sage. */
        coin: ['#a8d5a2', '#121212'],
        /** The chat of a room: periwinkle blue. */
        chat: ['#9ec2ff', '#121212'],
        /** The voice of a room: dusty lilac. */
        voice: ['#cbb2e8', '#121212']
    };
    const [background, glyph] = $derived(TILES[icon]);
    const across = $derived(Math.round(size * 0.72));
</script>

<span
    class="tile"
    style="width: {size}px; height: {size}px; background: {background}; color: {glyph}; border-radius: {Math.round(size * 0.26)}px"
    role={label ? 'img' : undefined}
    aria-label={label || undefined}
    aria-hidden={label ? undefined : 'true'}
>
    <svg viewBox="0 0 64 64" width={across} height={across} fill="none">
        {#if icon === 'duel'}
            <rect x="8" y="12" width="35" height="25" rx="7" fill="currentColor" />
            <path d="M16 36 L11 47 L24 37 Z" fill="currentColor" />
            <circle cx="18" cy="24.5" r="2.7" fill={background} />
            <circle cx="25.5" cy="24.5" r="2.7" fill={background} />
            <circle cx="33" cy="24.5" r="2.7" fill={background} />
            <rect x="26" y="28" width="30" height="21" rx="6" fill={background} stroke="currentColor" stroke-width="3.5" />
            <circle cx="34" cy="38.5" r="2.2" fill="currentColor" />
            <circle cx="41" cy="38.5" r="2.2" fill="currentColor" />
            <circle cx="48" cy="38.5" r="2.2" fill="currentColor" />
        {:else if icon === 'siege'}
            <rect x="28" y="8" width="30" height="18" rx="6" fill="currentColor" />
            <path d="M50 25 L55 33 L44 26 Z" fill="currentColor" />
            <circle cx="38" cy="17" r="2.4" fill={background} />
            <circle cx="45" cy="17" r="2.4" fill={background} />
            <circle cx="52" cy="17" r="2.4" fill={background} />
            <rect x="6" y="24" width="30" height="20" rx="6" fill="currentColor" />
            <path d="M14 43 L10 52 L23 44 Z" fill="currentColor" />
            <circle cx="16" cy="34" r="2.6" fill={background} />
            <circle cx="24" cy="34" r="2.6" fill={background} />
            <circle cx="32" cy="34" r="2.6" fill={background} />
            <rect x="30" y="38" width="27" height="16" rx="5.5" fill={background} stroke="currentColor" stroke-width="3.5" />
            <circle cx="39" cy="46" r="2.1" fill="currentColor" />
            <circle cx="46" cy="46" r="2.1" fill="currentColor" />
            <circle cx="53" cy="46" r="2.1" fill="currentColor" />
        {:else if icon === 'smuggle'}
            <rect x="11" y="8" width="42" height="48" rx="7" fill="currentColor" />
            <rect x="18.5" y="17" width="27" height="4.6" rx="2.3" fill={background} />
            <rect x="18.5" y="26.2" width="13.5" height="4.6" rx="2.3" fill={background} />
            <rect x="36" y="24.4" width="10" height="4.6" rx="2.3" fill={background} transform="rotate(-18 41 26.7)" />
            <rect x="18.5" y="35" width="21" height="4.6" rx="2.3" fill={background} />
            <rect x="18.5" y="43.8" width="15" height="4.6" rx="2.3" fill={background} />
        {:else if icon === 'sneak'}
            <!-- A piece of prose as word bars, and a magnifier going over it. -->
            <rect x="6" y="11" width="43" height="31" rx="7" fill="currentColor" />
            <rect x="13" y="19" width="13" height="4.6" rx="2.3" fill={background} />
            <rect x="29" y="19" width="10" height="4.6" rx="2.3" fill={background} />
            <rect x="13" y="27.5" width="8" height="4.6" rx="2.3" fill={background} />
            <rect x="23" y="27.5" width="16" height="4.6" rx="2.3" fill={background} />
            <circle cx="43" cy="41" r="10.5" fill={background} stroke="currentColor" stroke-width="4" />
            <path d="M50.5 48.5 L58 56" stroke="currentColor" stroke-width="5" stroke-linecap="round" />
        {:else if icon === 'vanish'}
            <!-- A bold editorial E crossed clean out: the lipogram's signature mark. -->
            <path
                d="M21 15 H45 M21 15 V49 M21 32 H40 M21 49 H45"
                stroke="currentColor"
                stroke-width="6.2"
                stroke-linecap="round"
                stroke-linejoin="round"
            />
            <path d="M13 51 L51 13" stroke={background} stroke-width="9.5" stroke-linecap="round" />
            <path d="M13 51 L51 13" stroke="currentColor" stroke-width="4.8" stroke-linecap="round" />
        {:else if icon === 'basta'}
            <!-- The paper sheet of a Basta round: its letter in the corner, the lines of the categories beside it. -->
            <rect x="9" y="7" width="46" height="50" rx="8" fill="currentColor" />
            <path
                d="M19 17 V35 M19 17 H25 A4.5 4.5 0 0 1 25 26 H19 M19 26 H27 A4.5 4.5 0 0 1 27 35 H19"
                stroke={background}
                stroke-width="3.6"
                stroke-linecap="round"
                stroke-linejoin="round"
            />
            <rect x="34" y="17.7" width="13" height="4" rx="2" fill={background} />
            <rect x="34" y="25.7" width="10" height="4" rx="2" fill={background} />
            <rect x="17.5" y="43" width="29.5" height="4" rx="2" fill={background} />
        {:else if icon === 'snowball'}
            <!-- Three balls stacked, the small one up: the medals a snowball earns as it grows. -->
            <circle cx="32" cy="11" r="7.5" fill="currentColor" />
            <circle cx="32" cy="29" r="9.5" fill="currentColor" />
            <circle cx="32" cy="51" r="12" fill="currentColor" />
            <circle cx="29.5" cy="9" r="2" fill={background} opacity="0.55" />
            <circle cx="29" cy="27" r="2.5" fill={background} opacity="0.55" />
            <circle cx="28.5" cy="48.5" r="3" fill={background} opacity="0.55" />
        {:else if icon === 'miroir'}
            <!-- A hand mirror: its glass holds lines of a poem, and its handle stands under it. -->
            <ellipse cx="32" cy="24" rx="16.5" ry="18.5" fill="currentColor" />
            <rect x="23" y="14" width="13" height="2.6" rx="1.3" fill={background} />
            <rect x="26" y="19" width="10" height="2.6" rx="1.3" fill={background} />
            <rect x="22.5" y="24" width="14" height="2.6" rx="1.3" fill={background} />
            <rect x="25" y="29" width="9" height="2.6" rx="1.3" fill={background} />
            <rect x="24.5" y="42" width="15" height="4.5" rx="2.25" fill="currentColor" />
            <rect x="28" y="44" width="8" height="16" rx="4" fill="currentColor" />
        {:else if icon === 'ruleta'}
            <!-- A wheel of eight slices, and a pointer standing over it. -->
            <circle cx="32" cy="35" r="19.5" fill="currentColor" />
            <path d="M32 35V15.5M32 35l13.8-13.8M32 35h19.5M32 35l13.8 13.8M32 35v19.5M32 35 18.2 48.8M32 35H12.5M32 35 18.2 21.2" stroke={background} stroke-width="2.3" />
            <circle cx="32" cy="35" r="4" fill={background} />
            <path d="M32 12.5 25.5 4.5h13Z" fill="currentColor" />
        {:else if icon === 'customs'}
            <!-- A travelling bag on the counter: its handle up, two lines of writing on it, and a stamp with a tick. -->
            <path d="M25 22 V15 A7 7 0 0 1 39 15 V22" stroke="currentColor" stroke-width="4.5" fill="none" stroke-linecap="round" />
            <rect x="10" y="21" width="44" height="33" rx="7" fill="currentColor" />
            <rect x="17.5" y="30" width="17" height="4.4" rx="2.2" fill={background} />
            <rect x="17.5" y="39" width="11" height="4.4" rx="2.2" fill={background} />
            <circle cx="44" cy="41.5" r="7.5" fill={background} stroke="currentColor" stroke-width="2.4" />
            <path d="M40.5 41.5 L43 44 L47.5 39" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round" />
        {:else if icon === 'prompt'}
            <path d="M32 9 C34.6 25 39 29.4 55 32 C39 34.6 34.6 39 32 55 C29.4 39 25 34.6 9 32 C25 29.4 29.4 25 32 9 Z" fill="currentColor" />
        {:else if icon === 'write'}
            <path d="M15 49 L17 41 L39 19 L45 25 L23 47 Z" fill="currentColor" />
            <path d="M35 23 L41 29" stroke={background} stroke-width="2.5" />
        {:else if icon === 'send'}
            <path d="M12 32 H48 M36 19 L49 32 L36 45" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" />
        {:else if icon === 'score'}
            <path d="M14 34 L26 46 L50 18" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" />
        {:else if icon === 'sappho'}
            <path d="M16 20 H29 V33 C29 41 24 46 17 48 L15 42 C19 41 21 39 22 35 H16 Z" fill="currentColor" />
            <path d="M37 20 H50 V33 C50 41 45 46 38 48 L36 42 C40 41 42 39 43 35 H37 Z" fill="currentColor" />
        {:else if icon === 'board'}
            <path d="M20 13 H44 V25 A12 12 0 0 1 20 25 Z" fill="currentColor" />
            <path d="M32 37 V47" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" />
            <path d="M22 52 H42" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" />
        {:else if icon === 'coin'}
            <circle cx="32" cy="32" r="18" fill="currentColor" />
            <circle cx="32" cy="32" r="12" fill="none" stroke={background} stroke-width="2.5" opacity="0.8" />
            <path d="M32 24 V40 M27 28 H37 M27 36 H37" stroke={background} stroke-width="3" stroke-linecap="round" />
        {:else if icon === 'chat'}
            <!-- A speech bubble with three words in it: the chat of a room. -->
            <rect x="8" y="11" width="48" height="34" rx="9" fill="currentColor" />
            <path d="M19 44 L14 56 L31 45 Z" fill="currentColor" />
            <circle cx="22" cy="28" r="3" fill={background} />
            <circle cx="32" cy="28" r="3" fill={background} />
            <circle cx="42" cy="28" r="3" fill={background} />
        {:else if icon === 'voice'}
            <!-- A microphone standing on its holder: the voice of a room. -->
            <rect x="24" y="8" width="16" height="27" rx="8" fill="currentColor" />
            <path d="M24 15 H40" stroke={background} stroke-width="2.6" stroke-linecap="round" />
            <path d="M16 30 C16 40 23 45 32 45 C41 45 48 40 48 30" stroke="currentColor" stroke-width="5" fill="none" stroke-linecap="round" />
            <path d="M32 45 V56" stroke="currentColor" stroke-width="5" stroke-linecap="round" />
        {/if}
    </svg>
</span>

<style>
    /* The slight shade along the bottom is what a key on a keyboard has. */
    .tile {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        padding: 0;
        vertical-align: middle;
        box-shadow: inset 0 -0.08em 0 rgba(0, 0, 0, 0.1);
    }
    svg {
        display: block;
    }
</style>
