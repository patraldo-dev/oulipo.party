<!-- src/lib/components/RoomClock.svelte
     The clock of a room before it is lit: a row of lengths, side by side.
     Anyone at their sheet may choose one, once two at least are writing with
     the room open, and the choice holds for every sheet in the room
     (src/lib/server/room-clock.js). Once lit, the row gives way to the clock
     itself, in the sheet's own line (WritingClock.svelte, under `room`). -->
<script>
    import { fill, t } from '#lib/i18n/index.js';
    import { CLOCK } from '#lib/oulipo/clock-rules.js';

    /**
     * `canOpen` is the server's word that this player may light it now — false
     * while they are the only one writing with the room open, and the row says
     * so. `disabled` is the page's own reason for holding still. `onpick` is
     * given the length chosen, in minutes.
     * @type {{ canOpen?: boolean, disabled?: boolean, onpick?: (minutes: number) => void }}
     */
    let { canOpen = false, disabled = false, onpick = () => {} } = $props();
</script>

<div class="room-clock">
    <span class="label">{$t('clock.room_label')}</span>
    <div class="lengths" role="group" aria-label={$t('clock.room_label')}>
        {#each CLOCK.minutes as n (n)}
            <button class="chip length" type="button" onclick={() => onpick(n)} disabled={!canOpen || disabled} title={$t(canOpen ? 'clock.room_hint' : 'clock.room_alone')}>
                {fill($t('clock.minutes'), { n })}
            </button>
        {/each}
    </div>
    <p class="note">{$t(canOpen ? 'clock.room_hint' : 'clock.room_alone')}</p>
</div>

<style>
    /* One line with the sheet's clock: the label, then the lengths as chips. */
    .room-clock {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.35rem 0.6rem;
        margin: 0 0 0.7rem;
        font-size: 0.86rem;
        color: var(--text-muted);
    }
    .label {
        font-weight: 600;
        margin-right: 0.3rem;
    }
    .lengths {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 0.3rem;
    }
    .room-clock .length {
        padding: 0.25rem 0.7rem;
        font-size: 0.88rem;
        font-variant-numeric: tabular-nums;
    }
    .room-clock .length:disabled {
        opacity: 0.55;
    }
    .note {
        flex-basis: 100%;
        margin: 0;
        font-weight: 600;
        color: var(--text-dim);
    }
</style>
