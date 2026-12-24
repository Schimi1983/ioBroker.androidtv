import assert from 'node:assert/strict';
import { NumberKeySequencer } from './number-key-sequencer';
import type { Timers } from './timers';

function controlledTimers(): {
    timers: Timers;
    delays: number[];
    advance: () => void;
    isWaiting: () => boolean;
} {
    let callback: (() => void) | undefined;
    const delays: number[] = [];
    return {
        timers: {
            setTimeout: (next, ms) => {
                callback = next;
                delays.push(ms);
                return undefined;
            },
            clearTimeout: () => {
                callback = undefined;
            },
        },
        delays,
        advance: () => {
            const next = callback;
            callback = undefined;
            next?.();
        },
        isWaiting: () => callback !== undefined,
    };
}

async function flush(): Promise<void> {
    await new Promise<void>(resolve => setImmediate(resolve));
}

describe('number key sequencer', () => {
    it('validates full ASCII digit strings of 1 to 20 characters', () => {
        const sequence = new NumberKeySequencer(() => Promise.resolve());
        for (const invalid of [null, 0, '', '123456789012345678901', '１２３', '12a', '1\n']) {
            assert.throws(() => sequence.enqueue(invalid), /1 to 20 ASCII digits/);
        }
    });

    it('accepts values at the 1- and 20-digit boundaries', async () => {
        const timer = controlledTimers();
        const keys: string[] = [];
        const sequence = new NumberKeySequencer(key => {
            keys.push(key);
            return Promise.resolve();
        }, timer.timers);
        const oneDigit = sequence.enqueue('0');
        const twentyDigits = sequence.enqueue('1'.repeat(20));

        await flush();
        assert.equal(keys[0], 'KEYCODE_0');
        assert.equal(await oneDigit, true);
        await flush();
        assert.deepEqual(keys.slice(0, 2), ['KEYCODE_0', 'KEYCODE_1']);
        while (timer.isWaiting()) {
            timer.advance();
            await flush();
        }

        assert.equal(await twentyDigits, true);
        assert.equal(keys.length, 21);
        assert.equal(timer.delays.length, 19);
    });

    it('preserves leading zeros, repeats identical writes, and queues complete sequences with the 150ms gap', async () => {
        const timer = controlledTimers();
        const keys: string[] = [];
        const sequence = new NumberKeySequencer(key => {
            keys.push(key);
            return Promise.resolve();
        }, timer.timers);
        const first = sequence.enqueue('012');
        const second = sequence.enqueue('34');
        const repeated = sequence.enqueue('34');

        await flush();
        assert.deepEqual(keys, ['KEYCODE_0']);
        for (let index = 0; index < 4; index++) {
            assert.equal(timer.isWaiting(), true);
            assert.equal(timer.delays[index], 150);
            timer.advance();
            await flush();
        }

        assert.deepEqual(await Promise.all([first, second, repeated]), [true, true, true]);
        assert.deepEqual(keys, [
            'KEYCODE_0',
            'KEYCODE_1',
            'KEYCODE_2',
            'KEYCODE_3',
            'KEYCODE_4',
            'KEYCODE_3',
            'KEYCODE_4',
        ]);
    });

    it('cancels the active and queued sequences', async () => {
        const timer = controlledTimers();
        const keys: string[] = [];
        const sequence = new NumberKeySequencer(key => {
            keys.push(key);
            return Promise.resolve();
        }, timer.timers);
        const active = sequence.enqueue('123');
        const queued = sequence.enqueue('45');

        await flush();
        assert.deepEqual(keys, ['KEYCODE_1']);
        sequence.cancel();

        assert.deepEqual(await Promise.all([active, queued]), [false, false]);
        assert.equal(timer.isWaiting(), false);
        assert.deepEqual(keys, ['KEYCODE_1']);
    });
});
