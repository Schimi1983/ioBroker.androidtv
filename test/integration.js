const path = require('path');
const { tests } = require('@iobroker/testing');

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Certificate handling and device objects', getHarness => {
            let harness;
            before(() => {
                harness = getHarness();
            });

            it('creates the client certificate, restarts and creates device objects', async function () {
                this.timeout(60_000);
                const instanceId = 'system.adapter.androidtv.0';
                const obj = await harness.objects.getObjectAsync(instanceId);
                obj.native.devices = [
                    { enabled: true, name: 'Test TV', host: '127.0.0.1', enableIme: true },
                    { enabled: true, name: 'Fire TV Küche', host: '127.0.0.2', connection: 'adb', adbPort: 5555 },
                    { enabled: false, name: 'Old TV', host: '127.0.0.3' },
                ];
                await harness.objects.setObjectAsync(instanceId, obj);
                // stale "connected" from an earlier run must be reset for the disabled device
                await harness.objects.setObjectAsync('androidtv.0.Old_TV.info.connected', {
                    type: 'state',
                    common: { name: 'Connected', type: 'boolean', role: 'indicator.connected', read: true, write: false },
                    native: {},
                });
                await harness.states.setStateAsync('androidtv.0.Old_TV.info.connected', { val: true, ack: true });
                await harness.objects.setObjectAsync('androidtv.0.Old_TV.power', {
                    type: 'state',
                    common: { name: 'Power', type: 'boolean', role: 'switch.power', read: true, write: true },
                    native: {},
                });
                await harness.states.setStateAsync('androidtv.0.Old_TV.power', { val: true, ack: true });

                // First start generates the certificate and stores it in the adapter file storage
                await harness.startAdapterAndWait();
                await new Promise(resolve => setTimeout(resolve, 8_000));

                const file = await new Promise((resolve, reject) =>
                    harness.objects.readFile('androidtv.0', 'client-certificate.json', null, (err, data) =>
                        err ? reject(err) : resolve(data),
                    ),
                );
                const stored = JSON.parse(file.toString());
                if (!stored.cert.includes('BEGIN CERTIFICATE')) {
                    throw new Error('client certificate missing');
                }
                if (!stored.key || stored.key.includes('PRIVATE KEY')) {
                    throw new Error('client key missing or stored unencrypted');
                }

                const power = await harness.objects.getObjectAsync('androidtv.0.Test_TV.power');
                if (!power || power.common.role !== 'switch.power') {
                    throw new Error('device objects not created');
                }
                const app = await harness.objects.getObjectAsync('androidtv.0.Test_TV.apps.Netflix');
                if (!app) {
                    throw new Error('app button not created');
                }
                const remoteButtons = [
                    ['red', 'PROG_RED'],
                    ['green', 'PROG_GREEN'],
                    ['yellow', 'PROG_YELLOW'],
                    ['blue', 'PROG_BLUE'],
                    ['guide', 'GUIDE'],
                    ['input', 'TV_INPUT'],
                    ['hdmi1', 'TV_INPUT_HDMI_1'],
                    ['hdmi2', 'TV_INPUT_HDMI_2'],
                    ['hdmi3', 'TV_INPUT_HDMI_3'],
                    ['hdmi4', 'TV_INPUT_HDMI_4'],
                    ['tv', 'TV'],
                    ['subtitle', 'CAPTIONS'],
                    ['audioTrack', 'MEDIA_AUDIO_TRACK'],
                    ['enter', 'ENTER'],
                ];
                for (const [id, key] of remoteButtons) {
                    const button = await harness.objects.getObjectAsync(`androidtv.0.Test_TV.keys.${id}`);
                    if (
                        !button ||
                        button.common.type !== 'boolean' ||
                        button.common.write !== true ||
                        button.native.key !== key
                    ) {
                        throw new Error(`remote button ${id} missing or mapped incorrectly`);
                    }
                }
                const sendNumber = await harness.objects.getObjectAsync('androidtv.0.Test_TV.sendNumber');
                if (
                    !sendNumber ||
                    sendNumber.common.type !== 'string' ||
                    sendNumber.common.read !== false ||
                    sendNumber.common.write !== true
                ) {
                    throw new Error('sendNumber state missing or not writable string');
                }
                const adbKeyFile = await new Promise((resolve, reject) =>
                    harness.objects.readFile('androidtv.0', 'adb-key.json', null, (err, data) =>
                        err ? reject(err) : resolve(data),
                    ),
                );
                if (JSON.parse(adbKeyFile.toString()).key.includes('PRIVATE KEY')) {
                    throw new Error('ADB key stored unencrypted');
                }
                if (!(await harness.objects.getObjectAsync('androidtv.0.Fire_TV_Kueche.media.state'))) {
                    throw new Error('media states missing for ADB device');
                }
                if (await harness.objects.getObjectAsync('androidtv.0.Fire_TV_Kueche.info.pairingRequired')) {
                    throw new Error('remote-only state created for ADB-only device');
                }
                if (await harness.objects.getObjectAsync('androidtv.0.Test_TV.media.state')) {
                    throw new Error('media states created for remote-only device');
                }

                const connected = await harness.states.getStateAsync('androidtv.0.Test_TV.info.connected');
                if (connected && connected.val === true) {
                    throw new Error('unreachable TV reported as connected');
                }

                // Device Manager (dm-utils) answers with both configured devices
                const send = (command, message) =>
                    new Promise(resolve => harness.sendTo('androidtv.0', command, message, resolve));
                const info = await send('dm:instanceInfo', {});
                if (
                    info?.apiVersion !== 'v3' ||
                    !info.actions?.some(a => a.id === 'add') ||
                    !info.actions?.some(a => a.id === 'discover')
                ) {
                    throw new Error(`device manager instance info invalid: ${JSON.stringify(info)}`);
                }
                const list = await send('dm:loadDevices', {});
                const ids = (list?.add ?? []).map(d => d.id).sort();
                if (ids.join() !== 'Fire_TV_Kueche,Old_TV,Test_TV') {
                    throw new Error(`device manager list invalid: ${JSON.stringify(list)}`);
                }
                const tv = list.add.find(d => d.id === 'Test_TV');
                if (!tv.actions.some(a => a.id === 'enable/disable')) {
                    throw new Error('enable/disable action missing (switch on the card would be read-only)');
                }
                const oldConnected = await harness.states.getStateAsync('androidtv.0.Old_TV.info.connected');
                if (oldConnected?.val !== false) {
                    throw new Error(`disabled device still reported as connected: ${JSON.stringify(oldConnected)}`);
                }
                const oldPower = await harness.states.getStateAsync('androidtv.0.Old_TV.power');
                if (oldPower?.val !== false) {
                    throw new Error(`disabled device still reported as on: ${JSON.stringify(oldPower)}`);
                }
                const unknown = await send('noSuchCommand', {});
                if (unknown?.error !== 'unknown command') {
                    throw new Error(`unknown command not answered: ${JSON.stringify(unknown)}`);
                }
                // Commands that cannot be carried out are confirmed: disabled device and unreachable TV
                for (const [id, val, expected] of [
                    ['Old_TV.power', true, false],
                    ['Test_TV.launchApp', 'https://www.netflix.com/title', 'https://www.netflix.com/title'],
                    ['Test_TV.muted', true, false],
                ]) {
                    await harness.states.setStateAsync(`androidtv.0.${id}`, { val, ack: false });
                    await new Promise(resolve => setTimeout(resolve, 1_000));
                    const state = await harness.states.getStateAsync(`androidtv.0.${id}`);
                    if (state?.val !== expected || state.ack !== true) {
                        throw new Error(`rejected command ${id} not confirmed: ${JSON.stringify(state)}`);
                    }
                }
                const controlState = await send('dm:deviceControlState', { deviceId: 'Test_TV', controlId: 'power' });
                if (!controlState || controlState.result?.error || controlState.error) {
                    throw new Error(`control state not readable: ${JSON.stringify(controlState)}`);
                }
            });
        });
    },
});
