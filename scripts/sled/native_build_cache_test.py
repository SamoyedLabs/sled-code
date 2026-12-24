"""Native preparation reuse must follow native inputs, not unrelated JS edits."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from native_build_cache import NativePreparation, compile_jobs, configure_cache


class CacheTest(unittest.TestCase):
    def test_preparation_reuses_only_intact_matching_native_inputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, contents in (
                ('apps/mobile/ios/Podfile.lock', 'pods'),
                ('apps/mobile/ios/Pods/Manifest.lock', 'pods'),
                ('apps/mobile/ios/App.xcworkspace/contents.xcworkspacedata', 'workspace'),
                ('apps/mobile/ios/App.xcodeproj/project.pbxproj', 'project'),
                ('apps/mobile/modules/remote/Host.swift', 'native'),
                ('apps/mobile/app.config.ts', 'config'),
                ('apps/mobile/src/App.tsx', 'javascript'),
            ):
                p = root / name
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(contents)
            runtime = 'a' * 40
            env = {'SLED_EXPO_CHANNEL': 'private'}
            state = NativePreparation(root, env, 'toolchain', lambda: runtime)
            self.assertFalse(state.matches())
            state.record()
            self.assertTrue(state.matches())
            (root / 'apps/mobile/src/App.tsx').write_text('changed javascript')
            self.assertTrue(state.matches())
            for changed in ('native', 'configuration', 'pods', 'runtime', 'toolchain', 'channel'):
                with self.subTest(changed=changed):
                    if changed == 'native':
                        (root / 'apps/mobile/modules/remote/Host.swift').write_text('changed native')
                    elif changed == 'configuration':
                        (root / 'apps/mobile/app.config.ts').write_text('changed config')
                    elif changed == 'pods':
                        (root / 'apps/mobile/ios/Pods/Manifest.lock').write_text('missing installed pod')
                    elif changed == 'runtime':
                        runtime = 'b' * 40
                    elif changed == 'toolchain':
                        state.toolchain = 'new-toolchain'
                    else:
                        env['SLED_EXPO_CHANNEL'] = 'another-channel'
                    self.assertFalse(state.matches())
                    if changed == 'pods':
                        (root / 'apps/mobile/ios/Pods/Manifest.lock').write_text('pods')
                    state.record()
                    self.assertTrue(state.matches())

    def test_toolchains_and_checkout_databases_are_isolated_but_compiler_results_are_shared(self):
        with tempfile.TemporaryDirectory() as directory:
            env = {'SLED_IOS_CACHE_ROOT': directory}
            with patch('subprocess.check_output', return_value='toolchain-one'):
                first = configure_cache(dict(env), '/checkout/first')
                second = configure_cache(dict(env), '/checkout/second')
            storage = 'COMPILATION_CACHE_CAS_PATH='
            self.assertEqual([f for f in first['compiler'] if f.startswith(storage)],
                             [f for f in second['compiler'] if f.startswith(storage)])
            self.assertNotEqual(first['derivedData'], second['derivedData'])
            with patch('subprocess.check_output', return_value='toolchain-two'):
                other = configure_cache(dict(env), '/checkout/first')
            self.assertNotEqual(first['compiler'], other['compiler'])
            for language in ('SWIFT', 'CLANG'):
                self.assertIn(f'{language}_ENABLE_PREFIX_MAPPING=YES', first['compiler'])
            with patch('subprocess.check_output', return_value='toolchain-one'):
                disabled = configure_cache(dict(env), '/checkout/first', disabled=True)
            self.assertEqual(disabled['compiler'], ['COMPILATION_CACHE_ENABLE_CACHING=NO'])

    def test_path_mappings_cover_every_machine_specific_folder(self):
        with tempfile.TemporaryDirectory() as directory:
            def mapped(user):
                env = {'SLED_IOS_CACHE_ROOT': f'{directory}/{user}'}
                with patch('subprocess.check_output', return_value='toolchain'):
                    cache = configure_cache(env, f'/Users/{user}/checkout')
                value = next(f for f in cache['compiler'] if f.startswith('SWIFT_OTHER_PREFIX_MAPPINGS='))
                pairs = dict(pair.split('=') for pair in value.split('=', 1)[1].split(' '))
                self.assertIn(str(cache['derivedData']), pairs)
                self.assertIn(env['SLED_IOS_SWIFT_PACKAGE_DIR'], pairs)
                self.assertIn(f'/Users/{user}/checkout', pairs)
                return list(pairs.values())
            self.assertEqual(mapped('one'), mapped('two'))

    def test_only_our_macs_use_more_than_four_compile_jobs(self):
        self.assertEqual(compile_jobs({'RUNNER_ENVIRONMENT': 'github-hosted'}), 4)
        self.assertEqual(compile_jobs({'SLED_IOS_COMPILE_JOBS': '6'}), 6)
        with patch('os.cpu_count', return_value=16), patch('os.sysconf', side_effect=lambda name: {
                'SC_PAGE_SIZE': 2**14, 'SC_PHYS_PAGES': 24 * 2**16}[name]):
            self.assertEqual(compile_jobs({'RUNNER_ENVIRONMENT': 'self-hosted'}), 12)


if __name__ == '__main__':
    unittest.main()
