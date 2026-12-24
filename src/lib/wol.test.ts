import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { magicPacket, parseMac, sendWakeOnLan, wolTargets } from './wol';

describe('wake-on-lan', () => {
    it('parses MAC addresses in common notations', () => {
        assert.equal(parseMac('AA:bb:cc:dd:ee:ff')?.toString('hex'), 'aabbccddeeff');
        assert.equal(parseMac('aa-bb-cc-dd-ee-ff')?.toString('hex'), 'aabbccddeeff');
        assert.equal(parseMac('aabbccddeeff')?.toString('hex'), 'aabbccddeeff');
        assert.equal(parseMac('00:00:00:00:00:00'), undefined);
        assert.equal(parseMac('aa:bb'), undefined);
        assert.equal(parseMac(undefined), undefined);
    });

    it('builds the magic packet', () => {
        const packet = magicPacket(Buffer.from('aabbccddeeff', 'hex'));
        assert.equal(packet.length, 102);
        assert.equal(packet.subarray(0, 6).toString('hex'), 'ffffffffffff');
        assert.equal(packet.subarray(96).toString('hex'), 'aabbccddeeff');
    });

    it('sends to broadcast, directed broadcast and the device itself', () => {
        assert.deepEqual(
            [...wolTargets('192.168.20.105')].sort(),
            [...['255.255.255.255', '192.168.20.255', '192.168.20.105']].sort(),
        );
        assert.ok(wolTargets('192.168.20.105', '10.0.0.255').includes('10.0.0.255'));
        assert.deepEqual(wolTargets('fd00::5'), ['fd00::5']);
        assert.ok(!wolTargets('192.168.20.105', 'nonsense').includes('nonsense'));
    });

    it('delivers the packet via UDP', async () => {
        const server = createSocket('udp4');
        await new Promise<void>(resolve => server.bind(0, '127.0.0.1', resolve));
        const received = new Promise<Buffer>(resolve => server.once('message', msg => resolve(msg)));
        try {
            const sent = await sendWakeOnLan('aa:bb:cc:dd:ee:ff', ['127.0.0.1'], server.address().port);
            assert.equal(sent, 3);
            const msg = await received;
            assert.equal(msg.length, 102);
        } finally {
            server.close();
        }
    });

    it('rejects invalid MAC addresses', async () => {
        await sendWakeOnLan('xx', ['127.0.0.1']).then(
            () => assert.fail('accepted'),
            (e: Error) => assert.match(e.message, /Invalid MAC/),
        );
    });
});
