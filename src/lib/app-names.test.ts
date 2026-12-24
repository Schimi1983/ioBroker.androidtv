import assert from 'node:assert/strict';
import { appDisplayName } from './app-names';

describe('app names', () => {
    it('uses the name of an app favorite whose link is the package', () => {
        assert.equal(
            appDisplayName('org.xbmc.kodi', [{ name: 'Mein Kodi', link: 'org.xbmc.kodi' }], 'de'),
            'Mein Kodi',
        );
    });

    it('knows common apps and the home screen', () => {
        assert.equal(appDisplayName('com.netflix.ninja', [], 'de'), 'Netflix');
        assert.equal(appDisplayName('com.google.android.tvlauncher', [], 'de'), 'Startbildschirm');
        assert.equal(appDisplayName('com.amazon.tv.launcher', [], 'en'), 'Home screen');
        assert.equal(appDisplayName('com.amazon.tv.inputpreference.service', [], 'de'), 'TV-Eingang (HDMI)');
    });

    it('keeps the package name of unknown apps', () => {
        assert.equal(appDisplayName('com.example.player', [], 'de'), 'com.example.player');
    });
});
