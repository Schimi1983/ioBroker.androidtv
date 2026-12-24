import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import * as tls from 'node:tls';
import {
    computePairingSecret,
    generateClientCertificate,
    parseTvIdentity,
    rsaPartsFromDer,
    rsaPartsFromPem,
} from './certificate';
import type { PairingError } from './pairing';
import { PairingSession } from './pairing';
import {
    FrameDecoder,
    MessageWriter,
    decodeMessage,
    decodeVarint,
    encodeVarint,
    frame,
    getBytes,
    getMessage,
    getNumber,
} from './protobuf';
import { RemoteConnection, resolveKeyCode } from './remote';

const client = generateClientCertificate('ioBroker');
const tv = generateClientCertificate('atvremote/darcy/darcy/SHIELD Android TV/AA:BB:CC:DD:EE:FF');

/**
 * Starts a TLS server that behaves like the Android TV Remote Service.
 *
 * @param onSocket - Called per client connection with a frame subscription
 * @param opts - Extra TLS server options
 * @param listenPort - Fixed port (to simulate a TV that comes back), default: random
 */
async function startTv(
    onSocket: (socket: tls.TLSSocket, frames: (cb: (m: Map<number, (number | Buffer)[]>) => void) => void) => void,
    opts: Partial<tls.TlsOptions> = {},
    listenPort = 0,
): Promise<{ server: tls.Server; port: number; sockets: Set<tls.TLSSocket> }> {
    const sockets = new Set<tls.TLSSocket>();
    const server = tls.createServer(
        { cert: tv.cert, key: tv.key, requestCert: true, rejectUnauthorized: false, ...opts },
        socket => {
            const decoder = new FrameDecoder();
            const handlers: ((m: Map<number, (number | Buffer)[]>) => void)[] = [];
            socket.on('data', chunk => {
                for (const raw of decoder.push(chunk)) {
                    const msg = decodeMessage(raw);
                    handlers.forEach(h => h(msg));
                }
            });
            socket.on('error', () => undefined);
            sockets.add(socket);
            socket.on('close', () => sockets.delete(socket));
            onSocket(socket, cb => handlers.push(cb));
        },
    );
    server.on('tlsClientError', () => undefined);
    server.listen(listenPort, '127.0.0.1');
    await once(server, 'listening');
    return { server, port: (server.address() as AddressInfo).port, sockets };
}

const send = (socket: tls.TLSSocket, w: MessageWriter): boolean => socket.write(frame(w.finish()));
const outer = (): MessageWriter => new MessageWriter().uint(1, 2).uint(2, 200);

describe('protobuf', () => {
    it('round-trips varints incl. multi-byte values', () => {
        for (const v of [0, 1, 127, 128, 300, 16384, 2 ** 31, 2 ** 40]) {
            assert.equal(decodeVarint(encodeVarint(v), 0)?.value, v);
        }
    });

    it('decodes nested messages', () => {
        const buf = new MessageWriter().uint(1, 5).message(2, new MessageWriter().string(1, 'abc')).finish();
        const msg = decodeMessage(buf);
        assert.equal(getNumber(msg, 1), 5);
        assert.equal(getBytes(getMessage(msg, 2)!, 1)?.toString(), 'abc');
    });

    it('reassembles frames split at arbitrary positions', () => {
        const a = frame(Buffer.alloc(200, 1));
        const b = frame(Buffer.from('xyz'));
        const all = Buffer.concat([a, b]);
        const dec = new FrameDecoder();
        const got: Buffer[] = [];
        for (let i = 0; i < all.length; i++) {
            got.push(...dec.push(all.subarray(i, i + 1)));
        }
        assert.deepEqual(
            got.map(f => f.length),
            [200, 3],
        );
    });
});

describe('certificate', () => {
    it('creates a usable RSA-2048 certificate', () => {
        assert.equal(rsaPartsFromPem(client.cert).modulus.length, 512);
        assert.equal(rsaPartsFromPem(client.cert).exponent, '010001');
    });

    it('accepts only a PIN whose check byte matches', () => {
        const c = rsaPartsFromPem(client.cert);
        const s = rsaPartsFromPem(tv.cert);
        const valid = [...Array(256).keys()]
            .map(b => `${b.toString(16).padStart(2, '0')}ABCD`)
            .filter(p => computePairingSecret(c, s, p));
        assert.equal(valid.length, 1);
        assert.throws(() => computePairingSecret(c, s, '12345'));
    });

    it('parses name and MAC of a SHIELD certificate', () => {
        const der = Buffer.from(tv.cert.replace(/-----[^-]+-----|\s/g, ''), 'base64');
        assert.deepEqual(parseTvIdentity(der), { name: 'SHIELD Android TV', mac: 'AA:BB:CC:DD:EE:FF' });
    });

    it('resolves key names', () => {
        assert.equal(resolveKeyCode('home'), 3);
        assert.equal(resolveKeyCode('KEYCODE_DPAD_UP'), 19);
        assert.equal(resolveKeyCode('26'), 26);
        assert.equal(resolveKeyCode('nope'), undefined);
    });
});

describe('pairing with a simulated TV', () => {
    it('completes the handshake and sends the correct secret', async () => {
        let pin = '';
        let receivedSecret: Buffer | undefined;
        const { server, port } = await startTv((socket, onMsg) => {
            onMsg(msg => {
                if (msg.has(10)) {
                    send(socket, outer().message(11, new MessageWriter().string(1, 'SHIELD')));
                } else if (msg.has(20)) {
                    send(socket, outer().message(20, new MessageWriter().uint(3, 1)));
                } else if (msg.has(30)) {
                    // TV now displays the code; derive a valid one from both certificates
                    const c = rsaPartsFromDer(socket.getPeerX509Certificate()!.raw);
                    const s = rsaPartsFromPem(tv.cert);
                    for (let b = 0; b < 256 && !pin; b++) {
                        const p = `${b.toString(16).padStart(2, '0').toUpperCase()}1F2E`;
                        if (computePairingSecret(c, s, p)) {
                            pin = p;
                        }
                    }
                    send(socket, outer().message(31, new MessageWriter()));
                } else if (msg.has(40)) {
                    receivedSecret = getBytes(getMessage(msg, 40)!, 1);
                    send(socket, outer().message(41, new MessageWriter().bytes(1, receivedSecret)));
                }
            });
        });
        let session: PairingSession | undefined;
        try {
            session = new PairingSession({
                host: '127.0.0.1',
                port,
                clientName: 'ioBroker',
                certificate: client,
            });
            await session.start();
            const wrong = pin.slice(0, 2) === '00' ? `01${pin.slice(2)}` : `00${pin.slice(2)}`;
            await session.finish(wrong).then(
                () => assert.fail('wrong PIN accepted'),
                (e: PairingError) => assert.equal(e.code, 'wrongPin'),
            );
            await session.finish(pin);
            const expected = computePairingSecret(rsaPartsFromPem(client.cert), rsaPartsFromPem(tv.cert), pin);
            assert.equal(receivedSecret?.equals(expected!), true);
        } finally {
            session?.close();
            server.close();
        }
    });

    it('reports a connection error for a closed port', async () => {
        const session = new PairingSession({ host: '127.0.0.1', port: 1, clientName: 'x', certificate: client });
        await session.start().then(
            () => assert.fail('should fail'),
            (e: PairingError) => assert.equal(e.code, 'connect'),
        );
    });
});

describe('remote connection with a simulated TV', () => {
    it('negotiates, reports state and sends keys and app links', async () => {
        const received: Map<number, (number | Buffer)[]>[] = [];
        const { server, port } = await startTv((socket, onMsg) => {
            send(
                socket,
                new MessageWriter().message(
                    1,
                    new MessageWriter()
                        .uint(1, 0x267)
                        .message(
                            2,
                            new MessageWriter().string(1, 'SHIELD Android TV').string(2, 'NVIDIA').string(6, '5.2'),
                        ),
                ),
            );
            onMsg(msg => {
                received.push(msg);
                if (msg.has(1)) {
                    send(socket, new MessageWriter().message(2, new MessageWriter().uint(1, 0x267)));
                } else if (msg.has(2)) {
                    send(socket, new MessageWriter().message(40, new MessageWriter().bool(1, true)));
                    send(
                        socket,
                        new MessageWriter().message(50, new MessageWriter().uint(6, 100).uint(7, 25).bool(8, false)),
                    );
                    send(
                        socket,
                        new MessageWriter().message(
                            20,
                            new MessageWriter().message(1, new MessageWriter().string(12, 'com.netflix.ninja')),
                        ),
                    );
                }
            });
        });
        const conn = new RemoteConnection({
            host: '127.0.0.1',
            port,
            certificate: client,
            enableIme: true,
            reconnectMaxMs: 5000,
        });
        try {
            const ready = once(conn, 'ready');
            const app = once(conn, 'currentApp');
            const volume = once(conn, 'volume');
            conn.start();
            const [info, peer] = await ready;
            assert.partialDeepStrictEqual(info, { model: 'SHIELD Android TV', vendor: 'NVIDIA', appVersion: '5.2' });
            assert.equal(parseTvIdentity(peer).mac, 'AA:BB:CC:DD:EE:FF');
            assert.equal((await app)[0], 'com.netflix.ninja');
            assert.deepEqual((await volume)[0], { level: 25, max: 100, muted: false });
            assert.equal(conn.isOn, true);

            conn.sendKey('HOME');
            conn.launchApp('org.xbmc.kodi');
            await new Promise(r => setTimeout(r, 200));
            const key = received.find(m => m.has(10));
            assert.equal(getNumber(getMessage(key!, 10)!, 1), 3);
            const link = received.find(m => m.has(90));
            assert.equal(getBytes(getMessage(link!, 90)!, 1)?.toString(), 'market://launch?id=org.xbmc.kodi');
            const cfg = received.find(m => m.has(1));
            assert.equal(getNumber(getMessage(cfg!, 1)!, 1), 0x267 & (1 | 2 | 4 | 32 | 64 | 512));
        } finally {
            conn.stop();
            server.close();
        }
    });

    it('emits "unpaired" when the TV rejects the client certificate', async function () {
        this.timeout(10_000);
        // A TV that only trusts its own certificate rejects our unknown client cert during the TLS handshake.
        // Node's TLS server closes without alert (a real SHIELD sends "certificate unknown"), so this takes the
        // "silent close" path that needs several attempts.
        const { server, port } = await startTv(() => undefined, { rejectUnauthorized: true, ca: [tv.cert] });
        const conn = new RemoteConnection({
            host: '127.0.0.1',
            port,
            certificate: client,
            enableIme: true,
            reconnectMaxMs: 100,
            reconnectMinMs: 20,
        });
        try {
            const unpaired = once(conn, 'unpaired');
            conn.start();
            await unpaired;
        } finally {
            conn.stop();
            server.close();
        }
    });
});

/**
 * Behaves like a paired TV: configure → set active → start (screen on).
 *
 * @param socket - Client connection
 * @param onMsg - Frame subscription
 */
function pairedTv(socket: tls.TLSSocket, onMsg: (cb: (m: Map<number, (number | Buffer)[]>) => void) => void): void {
    send(socket, new MessageWriter().message(1, new MessageWriter().uint(1, 0x267)));
    onMsg(msg => {
        if (msg.has(1)) {
            send(socket, new MessageWriter().message(2, new MessageWriter().uint(1, 0x267)));
        } else if (msg.has(2)) {
            send(socket, new MessageWriter().message(40, new MessageWriter().bool(1, true)));
        }
    });
}

describe('remote connection: outages', () => {
    it('reconnects after a power loss without warnings or a false "unpaired"', async function () {
        this.timeout(10_000);
        const tvA = await startTv(pairedTv);
        const logs: string[] = [];
        let unpaired = false;
        const conn = new RemoteConnection({
            host: '127.0.0.1',
            port: tvA.port,
            certificate: client,
            enableIme: true,
            reconnectMaxMs: 400,
            reconnectMinMs: 50,
        });
        conn.on('log', (level, msg) => logs.push(`${level}:${msg}`));
        conn.on('unpaired', () => (unpaired = true));
        let tvB: Awaited<ReturnType<typeof startTv>> | undefined;
        try {
            conn.start();
            await once(conn, 'ready');
            // power loss: TV disappears
            const disconnected = once(conn, 'disconnected');
            tvA.server.close();
            tvA.sockets.forEach(sock => sock.destroy());
            await disconnected;
            await new Promise(r => setTimeout(r, 1_500)); // several failed reconnects (ECONNREFUSED)
            // TV boots and comes back on the same port
            const ready = once(conn, 'ready');
            tvB = await startTv(pairedTv, {}, tvA.port);
            await ready;
            assert.equal(unpaired, false);
            assert.deepEqual(
                logs.filter(l => !l.startsWith('debug:')),
                [],
            );
            assert.ok(logs.filter(l => l.includes('ECONNREFUSED')).length > 1);
        } finally {
            conn.stop();
            tvB?.server.close();
        }
    });

    it('reports the lost connection on restart() even if the new one fails', async function () {
        this.timeout(10_000);
        const tvA = await startTv(pairedTv);
        const conn = new RemoteConnection({
            host: '127.0.0.1',
            port: tvA.port,
            certificate: client,
            enableIme: true,
            reconnectMaxMs: 400,
            reconnectMinMs: 50,
        });
        const reasons: string[] = [];
        conn.on('disconnected', reason => reasons.push(reason));
        try {
            conn.start();
            await once(conn, 'ready');
            tvA.server.close(); // no new connections, the existing one stays open
            conn.restart();
            assert.deepEqual(reasons, ['restart']);
            assert.equal(conn.isReady, false);
            conn.restart(); // not connected: nothing new to report
            await new Promise(r => setTimeout(r, 300));
            assert.deepEqual(reasons, ['restart']);
        } finally {
            conn.stop();
            tvA.sockets.forEach(sock => sock.destroy());
        }
    });

    it('detects a dead link without FIN (unplugged) via the idle timeout and recovers', async function () {
        this.timeout(10_000);
        let connections = 0;
        const tvA = await startTv((socket, onMsg) => {
            connections++;
            if (connections === 1) {
                pairedTv(socket, onMsg); // afterwards silent: no pings, no FIN – like a TV without power
            } else {
                pairedTv(socket, onMsg);
            }
        });
        const conn = new RemoteConnection({
            host: '127.0.0.1',
            port: tvA.port,
            certificate: client,
            enableIme: true,
            reconnectMaxMs: 400,
            reconnectMinMs: 50,
            idleTimeoutMs: 500,
        });
        try {
            conn.start();
            await once(conn, 'ready');
            await once(conn, 'disconnected'); // idle timeout fires – mock never pings
            await once(conn, 'ready');
            assert.ok(connections > 1);
        } finally {
            conn.stop();
            tvA.server.close();
        }
    });

    it('reports "unpaired" only after repeated silent closes', async function () {
        this.timeout(10_000);
        let attempts = 0;
        // accepts TLS but closes without sending anything (booting service or rejected certificate without alert)
        const tvA = await startTv(socket => {
            attempts++;
            socket.end();
        });
        const conn = new RemoteConnection({
            host: '127.0.0.1',
            port: tvA.port,
            certificate: client,
            enableIme: true,
            reconnectMaxMs: 100,
            reconnectMinMs: 20,
        });
        try {
            conn.start();
            await once(conn, 'unpaired');
            assert.equal(attempts, 5);
        } finally {
            conn.stop();
            tvA.server.close();
        }
    });
});
