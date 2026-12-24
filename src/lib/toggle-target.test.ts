import assert from 'node:assert/strict';
import { needsMuteKey, TOGGLE_FEEDBACK_MS, ToggleTarget } from './toggle-target';

/** Simulated TV side: key presses are counted, the clock is set by the test. */
function setup(): {
    clock: { now: number };
    target: ToggleTarget;
    /** Same decision as in the adapter: true if the toggle key has to be sent */
    command: (reported: boolean | undefined, wanted: boolean) => boolean;
} {
    const clock = { now: 1_000 };
    const target = new ToggleTarget(() => clock.now);
    return {
        clock,
        target,
        command: (reported, wanted) => {
            if (target.expected(reported) === wanted) {
                return false;
            }
            target.sent(wanted);
            return true;
        },
    };
}

describe('toggle keys', () => {
    it('sends the key once for the same command repeated before the TV has reported', () => {
        const { clock, target, command } = setup();
        assert.equal(command(false, true), true);
        clock.now += 500;
        assert.equal(command(false, true), false);
        assert.equal(target.pending, true);
        target.reported(true);
        assert.equal(target.pending, false);
        assert.equal(command(true, true), false);
    });

    it('sends the key again for the opposite command while the TV is still starting', () => {
        const { clock, target, command } = setup();
        assert.equal(command(false, true), true);
        clock.now += 2_000;
        assert.equal(command(false, false), true);
        // the late report of the first key does not make the adapter forget the second one
        target.reported(true);
        assert.equal(target.expected(true), false);
        target.reported(false);
        assert.equal(target.pending, false);
        assert.equal(target.expected(false), false);
    });

    it('accepts the command again after a few seconds if the TV did not react', () => {
        const { clock, target, command } = setup();
        assert.equal(command(false, true), true);
        clock.now += TOGGLE_FEEDBACK_MS - 1;
        assert.equal(command(false, true), false); // must not extend the waiting time
        clock.now += 1;
        assert.equal(target.pending, false);
        assert.equal(command(false, true), true);
    });

    it('relies on the reported state after a lost connection', () => {
        const { target, command } = setup();
        assert.equal(command(false, true), true);
        target.clear();
        assert.equal(target.expected(false), false);
        assert.equal(target.expected(undefined), undefined);
        assert.equal(command(false, true), true);
    });
});

describe('mute key', () => {
    it('follows the reported state and never mutes a device on "false"', () => {
        const { target } = setup();
        assert.equal(needsMuteKey(true, true, false, target), false);
        assert.equal(needsMuteKey(true, false, false, target), true);
        assert.equal(needsMuteKey(false, true, false, target), true);
        assert.equal(needsMuteKey(false, false, false, target), false);
        assert.equal(needsMuteKey(true, undefined, false, target), true);
        assert.equal(needsMuteKey(false, undefined, false, target), false);
    });

    it('mutes a device without mute report again, it may have been unmuted elsewhere', () => {
        const { clock, target } = setup();
        target.sent(true);
        assert.equal(needsMuteKey(true, true, true, target), false); // the key is still on its way
        clock.now += TOGGLE_FEEDBACK_MS;
        assert.equal(needsMuteKey(true, true, true, target), true);
        assert.equal(needsMuteKey(false, true, true, target), true);
        assert.equal(needsMuteKey(false, false, true, target), false);
    });
});
