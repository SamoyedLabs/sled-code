#!/usr/bin/env python3
"""Focused Nitro release tests; no network, signing or publishing."""
import copy
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch
import zlib

import nitro_project

spec = importlib.util.spec_from_file_location('nitro_release', Path(__file__).with_name('nitro-mobile-release.py'))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

NOW = datetime(2027, 3, 1, tzinfo=timezone.utc)
UPDATE = dict(runtime='a' * 64, sha256='b' * 64)
PROFILES = {m.base.NOTIFICATIONS_PROFILE: 'profile'}


def baseline(**changes):
    return dict(dict(runtimeVersion='a' * 64, bundleSha256='c' * 64, build='18', sdkName=m.base.IOS_SDK, uploaded=True,
                     extensions=[m.base.NOTIFICATIONS_BUNDLE], verifiedAt=(NOW - timedelta(days=3)).isoformat()), **changes)


def tag(name, draft=False, assets=()):
    return dict(tag_name=name, draft=draft, assets=list(assets))


class NitroReleaseTest(unittest.TestCase):
    def test_only_javascript_changes_skip_testflight(self):
        for expected, native, published in [
                ('native', None, None),
                ('ota', baseline(), None),
                ('ota', baseline(), dict(sha256='d' * 64)),
                ('none', baseline(bundleSha256='b' * 64), None),
                ('none', baseline(), dict(sha256='b' * 64)),
                # Reverting to what the TestFlight build contains still has to replace the update.
                ('ota', baseline(bundleSha256='b' * 64), dict(sha256='d' * 64)),
                ('native', baseline(runtimeVersion='e' * 64), None),
                ('native', baseline(sdkName='iphoneos26.0'), None),
                ('native', baseline(extensions=[]), None),
                ('native', baseline(verifiedAt=(NOW - timedelta(days=61)).isoformat()), None)]:
            with self.subTest(expected=expected, native=native, published=published), \
                    patch.dict(os.environ, PROFILES, clear=True):
                self.assertEqual(m.decide(UPDATE, native, published, NOW), expected)

    def test_a_new_extension_profile_ships_with_a_testflight_build(self):
        with patch.dict(os.environ, dict(PROFILES, SLED_IOS_WIDGETS_PROVISIONING_PROFILE='profile'), clear=True):
            self.assertEqual(m.decide(UPDATE, baseline(), None, NOW), 'native')

    def test_a_commit_is_released_once_and_never_beside_an_interrupted_build(self):
        sha = 'd' * 40
        self.assertTrue(m.pending(sha, [tag('sled-nitro-native-18'), tag('sled-mobile-' + sha)]))
        self.assertFalse(m.pending(sha, [tag('sled-nitro-' + sha)]))
        for name in ('sled-mobile-', 'sled-nitro-'):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'reconcile'):
                m.pending(sha, [tag(name + 'e' * 40, draft=True)])

    def test_both_apps_share_one_build_number_sequence(self):
        self.assertEqual(m.base.next_build([tag('sled-ios-native-17'), tag('sled-ios-native-9')]), '18')
        self.assertEqual(m.base.next_build([tag('sled-ios-native-17'), tag('sled-nitro-native-18'), tag('v2.6.2')]), '19')
        with self.assertRaisesRegex(ValueError, 'baseline'):
            m.base.next_build([])

    def test_the_update_is_uploaded_before_the_file_that_announces_it(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(m.base, 'gh') as gh, \
                patch.object(m, 'commit_time', return_value=1234):
            output = Path(temp)
            bytecode = output / 'main.hbc'
            bytecode.write_bytes(b'bytecode' * 1000)
            update = dict(runtime='a' * 64, sha256=hashlib.sha256(bytecode.read_bytes()).hexdigest())
            assets = [dict(name=f'main-{index:02}.hbc.z', created_at=f'2027-01-{index:02}') for index in range(1, 13)]
            m.publish_update([tag(m.ota_tag('a' * 64), assets=assets)], 'd' * 40, update, bytecode, output)
            calls = [call.args for call in gh.call_args_list]
            manifest = json.loads((output / 'update.json').read_text())
            self.assertEqual([Path(call[3]).name for call in calls if call[1] == 'upload'], [manifest['bundle'], 'update.json'])
            self.assertEqual(manifest['createdAt'], 1234)
            self.assertEqual(zlib.decompress((output / manifest['bundle']).read_bytes(), -15), bytecode.read_bytes())
            self.assertEqual([call[3] for call in calls if call[1] == 'delete-asset'],
                             ['main-03.hbc.z', 'main-02.hbc.z', 'main-01.hbc.z'])


class NitroProjectTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which('plutil'), 'reads an Xcode project')
    def test_extensions_without_a_profile_are_left_out(self):
        source = m.ROOT / 'apps/mobile-nitro/ios/ReactNitro.xcodeproj/project.pbxproj'
        with tempfile.TemporaryDirectory() as temp:
            xcodeproj = Path(temp)
            shutil.copyfile(source, xcodeproj / 'project.pbxproj')
            dropped = nitro_project.sign_project(
                xcodeproj, 'C' * 40, 'app-profile', {m.base.NOTIFICATIONS_BUNDLE: 'extension-profile'})
            self.assertEqual(dropped, [m.BUNDLE + '.sharing', m.BUNDLE + '.widgets'])
            project = nitro_project.plistlib.loads((xcodeproj / 'project.pbxproj').read_bytes())
        objects = project['objects']
        targets = {objects[key]['name']: objects[key] for key in objects[project['rootObject']]['targets']}
        self.assertEqual(set(targets), {'ReactNitro', 'ReactNitroNotifications'})
        embedded = [objects[objects[file]['fileRef']]['path'] for phase in targets['ReactNitro']['buildPhases']
                    if objects[phase]['isa'] == 'PBXCopyFilesBuildPhase' for file in objects[phase]['files']]
        self.assertEqual(embedded, ['ReactNitroNotifications.appex'])
        self.assertEqual(len(targets['ReactNitro']['dependencies']), 1)
        profiles = {name: nitro_project.release_settings(objects, target)['PROVISIONING_PROFILE_SPECIFIER']
                    for name, target in targets.items()}
        self.assertEqual(profiles, dict(ReactNitro='app-profile', ReactNitroNotifications='extension-profile'))
        with self.assertRaisesRegex(ValueError, 'does not have'):
            nitro_project.sign(copy.deepcopy(project), 'C' * 40, 'app-profile', {'com.example.gone': 'x'})


if __name__ == '__main__':
    unittest.main()
