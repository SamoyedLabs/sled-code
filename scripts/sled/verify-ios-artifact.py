#!/usr/bin/env python3
"""Verify this private Sled iOS archive or exported IPA without disclosing signing secrets."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile
import zipfile


def signature(bundle):
    entitlements = plistlib.loads(subprocess.check_output(
        ['codesign', '-d', '--entitlements', ':-', str(bundle)], stderr=subprocess.DEVNULL))
    profile = plistlib.loads(subprocess.check_output(
        ['security', 'cms', '-D', '-i', str(bundle / 'embedded.mobileprovision')], stderr=subprocess.DEVNULL))
    return entitlements, profile


def is_nitro(app):
    return (app / 'main.hbc').is_file()


def verify_expo_updates(app):
    updates = plistlib.loads((app / 'Expo.plist').read_bytes())
    if updates.get('EXUpdatesRuntimeVersion') == 'file:fingerprint':
        updates['EXUpdatesRuntimeVersion'] = (app / 'EXUpdates.bundle/fingerprint').read_text().strip()
    assert updates['EXUpdatesEnabled'] is True, 'OTA disabled'
    assert updates['EXUpdatesURL'] == 'https://u.expo.dev/707658f3-e37c-410c-b0fd-74aadb09e855', 'Wrong OTA destination'
    assert updates['EXUpdatesRequestHeaders']['expo-channel-name'] == 'sled-private', 'Wrong channel'
    runtime = updates['EXUpdatesRuntimeVersion']
    assert re.fullmatch('[0-9a-f]{40}', runtime), 'Expected fingerprint runtime'
    assert (app / 'main.jsbundle').is_file(), 'Missing embedded JS'
    return dict(runtimeVersion=runtime, channel='sled-private')


def verify_nitro(app, info):
    runtime = info['SledUpdateRuntime']
    assert re.fullmatch('[0-9a-f]{64}', runtime), 'Instant updates have no runtime'
    assert re.fullmatch('[1-9][0-9]*', info['SledUpdateCreatedAt']), 'Instant updates have no date'
    extensions = []
    for path in sorted((app / 'PlugIns').glob('*.appex')):
        extension = plistlib.loads((path / 'Info.plist').read_bytes())
        signed, _ = signature(path)
        assert signed['application-identifier'] == 'WYW7983W9W.' + extension['CFBundleIdentifier'], 'Wrong extension identity'
        extensions.append(extension['CFBundleIdentifier'])
    return dict(runtimeVersion=runtime, updateUrl=info['SledUpdateURL'], extensions=sorted(extensions),
                bundleSha256=hashlib.sha256((app / 'main.hbc').read_bytes()).hexdigest())


def verify_notifications(app, info, entitlements):
    """A push build without its extension, or whose two halves share no folder, shows no project icons."""
    extension = app / 'PlugIns' / ('ReactNitroNotifications.appex' if is_nitro(app) else 'SledNotifications.appex')
    extension_info = plistlib.loads((extension / 'Info.plist').read_bytes())
    signed, _ = signature(extension)
    groups = signed.get('com.apple.security.application-groups')
    assert signed['application-identifier'] == entitlements['application-identifier'] + '.notifications', 'Wrong notification extension identity'
    assert groups and groups == entitlements.get('com.apple.security.application-groups'), 'App and notification extension share no App Group'
    assert groups == [extension_info['T3AppGroup']], 'Notification extension reads another App Group'
    assert entitlements.get('com.apple.developer.usernotifications.communication') is True, 'Communication notifications not signed'
    for key in ('CFBundleVersion', 'CFBundleShortVersionString'):
        assert extension_info[key] == info[key], 'Notification extension version differs from the app'


def verify(app, distribution):
    info = plistlib.loads((app / 'Info.plist').read_bytes())
    subprocess.run(['codesign', '--verify', '--deep', '--strict', str(app)], check=True, capture_output=True)
    entitlements, profile = signature(app)
    assert info['CFBundleIdentifier'] == 'com.samoyedlabs.sled', 'Wrong app identity'
    assert entitlements['application-identifier'] == 'WYW7983W9W.com.samoyedlabs.sled', 'Wrong signing identity'
    assert entitlements['com.apple.developer.team-identifier'] == 'WYW7983W9W', 'Wrong team'
    assert profile['TeamIdentifier'] == ['WYW7983W9W'], 'Wrong profile team'
    if distribution:
        assert not entitlements.get('get-task-allow', False), 'Distribution permits debugging'
        assert 'ProvisionedDevices' not in profile and not profile.get('ProvisionsAllDevices'), 'Not an App Store profile'
    if 'aps-environment' in entitlements:
        verify_notifications(app, info, entitlements)
    if is_nitro(app):
        assert 'aps-environment' in entitlements, 'Push notifications not signed'
        delivery = verify_nitro(app, info)
    else:
        delivery = verify_expo_updates(app)
    if distribution and 'aps-environment' in entitlements:
        assert entitlements['aps-environment'] == 'production', 'TestFlight needs production push'
    assert (app / 'Frameworks/LiveKitWebRTC.framework/LiveKitWebRTC').is_file(), 'Missing WebRTC binary'
    print(json.dumps({'bundleIdentifier': info['CFBundleIdentifier'], 'version': info['CFBundleShortVersionString'],
                      'build': info['CFBundleVersion'], 'team': profile['TeamIdentifier'][0],
                      'sdkName': info['DTSDKName'],
                      **delivery, 'signatureVerified': True,
                      'appStoreProfile': distribution, 'embeddedJS': True, 'webRTC': True}, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifact', type=Path)
    args = parser.parse_args()
    if args.artifact.suffix == '.ipa':
        with tempfile.TemporaryDirectory(prefix='sled-ipa-') as directory:
            with zipfile.ZipFile(args.artifact) as archive:
                archive.extractall(directory)
            apps = list(Path(directory).glob('Payload/*.app'))
            if len(apps) != 1:
                parser.error('Expected one app in IPA')
            verify(apps[0], True)
    else:
        apps = list((args.artifact / 'Products/Applications').glob('*.app'))
        if len(apps) != 1:
            parser.error('Expected one app in archive')
        verify(apps[0], False)


if __name__ == '__main__':
    main()
