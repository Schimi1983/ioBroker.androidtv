# Older changes
## 0.2.3 (2026-11-12)

- (Schimi) Device and app IDs are now unique regardless of upper/lower case
- (Schimi) Reconnect interval, playback update interval and ADB port are checked in the adapter, not only in the settings page
- (Schimi) README: links to the supported products
- (Schimi) Pairing and connection status texts in all 11 languages (was English/German only)
- (Schimi) The object for the internal files is now created from io-package.json

## 0.2.2 (2026-10-31)

- (Schimi) Object names translated into all 11 languages

## 0.2.1 (2026-10-31)

- (Schimi) Clearer error text for an invalid MAC address, translated into all languages
- (Schimi) Fast forward and rewind buttons use the official roles `button.fastforward` / `button.fastreverse`

## 0.2.0 (2026-10-29)

- (Schimi) Wake-on-LAN: `power` = on also switches on devices in deep standby without network (enter the MAC address in the device settings; optional broadcast address in the expert settings)
- (Schimi) Faster reconnect after Wake-on-LAN

## 0.1.2 (2026-10-29)

- (Schimi) Repository checker: removed news entry of the unpublished version 0.0.1, added CHANGELOG_OLD.md

## 0.1.1 (2026-10-29)

- (Schimi) README: note on Fire TV deep standby

## 0.1.0 (2026-10-29)

- (Schimi) Initial release
- (Schimi) NVIDIA SHIELD, Android TV and Google TV via the Android TV Remote protocol v2: pairing in the instance settings, power, current app, volume/mute, remote keys, app links and text input
- (Schimi) Amazon Fire TV and optional playback info via ADB network debugging: title, subtitle, play/pause, position, starting apps by app ID
- (Schimi) Automatic reconnect after standby or power loss, connection errors only in the debug log
- (Schimi) Support links (GitHub Sponsors, PayPal)
