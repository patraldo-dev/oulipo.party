<!-- src/lib/components/RoomShare.svelte
     The code of a room, shared from where the room shows it. One touch opens
     the phone's own sheet of sharing, with a message that names the game, the
     room's code and its address; where a browser has no such sheet, or it was
     closed without sharing, the message is copied instead, as «Copiar el
     enlace» does. The user asked for it on 2027-01-01 after a room of Basta:
     on a telephone, to copy a code and paste it elsewhere is a long way round. -->
<script>
    import { fill, t } from '#lib/i18n/index.js';

    /**
     * @type {{
     *   code: string,
     *   path: string,
     *   game: string,
     *   disabled?: boolean,
     *   onsaid?: (key: string) => void
     * }}
     */
    let { code, path, game, disabled = false, onsaid } = $props();
    // `code`: the room's code.
    // `path`: the room's own address on the site, as `/basta/sala/ABCDE`.
    // `game`: the key of the game's name in this language, as `hub.basta_title`.
    // `onsaid`: hears what came of it, as the key of a text the page already shows.

    /** What the message says: the game, the code and the address, in the language of the page. */
    const message = $derived(fill($t('sneak.share_room_text'), { game: $t(game), code, url: `${location.origin}${path}` }));

    /** Share the room; where there is no sheet to share with, copy what it would say. */
    async function share() {
        if (typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: `oulipo.party · ${$t(game)}`, text: message });
                return;
            } catch (error) {
                // The sheet was closed without sharing: nothing is said, and nothing is copied.
                if (/** @type {Error} */ (error)?.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(message);
            onsaid?.('sneak.room_shared_copy');
        } catch {
            onsaid?.('siege.copy_failed');
        }
    }
</script>

<button type="button" class="btn-secondary small" {disabled} onclick={share}>{$t('sneak.share_room')}</button>
