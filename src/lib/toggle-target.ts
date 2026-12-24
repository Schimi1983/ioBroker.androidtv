/** A sent key counts as "on its way" for this time, then the state reported by the TV decides again. */
export const TOGGLE_FEEDBACK_MS = 5_000;

/**
 * Target of a toggle key (POWER, VOLUME_MUTE) that was sent but not reported back by the TV yet.
 *
 * Such a key only switches to the other state: sent a second time before the TV has reported the first one, it would
 * undo it. Until then the target counts as the state of the TV. The time limit starts with the key that was sent last
 * and is not extended by further commands, so a TV that ignored the key accepts the next command after a few seconds.
 */
export class ToggleTarget {
    private target: { value: boolean; until: number } | undefined;

    /** @param now - Monotonic clock in ms (a corrected system time must not extend the waiting time) */
    public constructor(private readonly now: () => number = () => performance.now()) {}

    /** Whether a key is on its way, i.e. the report of the TV is still to come. */
    public get pending(): boolean {
        return this.target !== undefined && this.now() < this.target.until;
    }

    /**
     * State the TV has once all keys sent so far have taken effect.
     *
     * @param reported - State last reported by the TV, undefined if unknown
     */
    public expected(reported: boolean | undefined): boolean | undefined {
        return this.target && this.pending ? this.target.value : reported;
    }

    /**
     * Notes that the toggle key was sent.
     *
     * @param value - State the key leads to
     */
    public sent(value: boolean): void {
        this.target = { value, until: this.now() + TOGGLE_FEEDBACK_MS };
    }

    /**
     * Takes over a report of the TV. A contradicting one does not end the waiting: after two quick commands it can
     * still belong to the first key.
     *
     * @param value - Reported state
     */
    public reported(value: boolean): void {
        if (this.target?.value === value) {
            this.target = undefined;
        }
    }

    /** Forgets the target, e.g. when the connection is lost: the TV reports its state when it is back. */
    public clear(): void {
        this.target = undefined;
    }
}

/**
 * Whether the VOLUME_MUTE key has to be sent to mute or unmute the device.
 *
 * @param wanted - Desired state
 * @param muted - Known mute state, undefined counts as not muted (otherwise "false" would mute the device)
 * @param assumed - Whether `muted` is only the target of an earlier key, because the device does not report it
 * @param key - Key sent before that may still be on its way
 */
export function needsMuteKey(
    wanted: boolean,
    muted: boolean | undefined,
    assumed: boolean,
    key: ToggleTarget,
): boolean {
    // The device may have been unmuted with its own remote control since then, which the adapter does not notice: the
    // next "mute" must still work. "false" only takes back what the adapter did.
    if (wanted && assumed && !key.pending) {
        return true;
    }
    return (key.expected(muted) ?? false) !== wanted;
}
