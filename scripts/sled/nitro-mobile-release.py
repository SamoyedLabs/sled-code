#!/usr/bin/env python3
"""Hosted releases of the Nitro iPhone app, selected by SLED_MOBILE_CLIENT=nitro.

It replaces the React Native app in place: same App ID, same signing secrets as
hosted-mobile-release.py, and one build number sequence shared by both.

A push that only changes application JavaScript is published as an update that installed apps
download themselves (apps/mobile-nitro/Modules/T3Platform/ios/SledUpdates.swift). The files are
assets of the GitHub release `sled-nitro-ota-<runtime>`. Anything else is a TestFlight build.

SLED_IOS_WIDGETS_PROVISIONING_PROFILE and SLED_IOS_SHARING_PROVISIONING_PROFILE (base64) are
optional: without one, that extension is left out of the app. Adding one makes the next release a
TestFlight build.

`release --dry-run` signs and verifies a build without uploading or recording anything.
Run `vp run prepare:native` in apps/mobile-nitro first.
"""
import argparse
from contextlib import ExitStack
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zlib

from native_build_diagnostics import publish_progress, retain_errors

spec = importlib.util.spec_from_file_location('mobile_release', Path(__file__).with_name('hosted-mobile-release.py'))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

ROOT, REPO, BUNDLE, TEAM = base.ROOT, base.REPO, base.BUNDLE, base.TEAM
RELEASE_TAG = 'sled-nitro-'
NATIVE_TAG = 'sled-nitro-native-'
PROFILES = {base.NOTIFICATIONS_PROFILE: base.NOTIFICATIONS_BUNDLE,
            'SLED_IOS_WIDGETS_PROVISIONING_PROFILE': BUNDLE + '.widgets',
            'SLED_IOS_SHARING_PROVISIONING_PROFILE': BUNDLE + '.sharing'}
# TestFlight stops opening a build 90 days after its upload, however new its JavaScript is.
MAXIMUM_BUILD_AGE = timedelta(days=60)
KEPT_BUNDLES = 10


def ota_tag(runtime):
    return 'sled-nitro-ota-' + runtime[:16]


def ota_url(runtime):
    return f'https://github.com/{REPO}/releases/download/{ota_tag(runtime)}'


def extensions():
    return {variable: bundle for variable, bundle in PROFILES.items() if os.environ.get(variable)}


def bundle_update(output):
    value = json.loads(base.run(['node', 'scripts/ios-update.ts', str(output)],
                                cwd=ROOT / 'apps/mobile-nitro', capture=True))
    for key in ('runtime', 'sha256'):
        if not re.fullmatch('[0-9a-f]{64}', value[key]):
            raise ValueError(f'Invalid update {key}')
    return value


def native_baseline(items, output):
    """The newest uploaded Nitro build, or None before the first."""
    candidates = [r for r in items if not r['draft'] and re.fullmatch(NATIVE_TAG + '[1-9][0-9]*', r['tag_name'])]
    if not candidates:
        return None
    latest = max(candidates, key=lambda r: int(r['tag_name'].removeprefix(NATIVE_TAG)))
    base.gh('release', 'download', latest['tag_name'], '--repo', REPO, '--pattern', 'baseline.json',
            '--dir', str(output), '--clobber')
    baseline = json.loads((output / 'baseline.json').read_text())
    if baseline.get('uploaded') is not True or latest['tag_name'] != NATIVE_TAG + str(baseline['build']):
        raise ValueError('Nitro baseline does not describe an uploaded build')
    return baseline


def published_update(items, runtime, output):
    """The update.json that apps with this runtime read now, or None."""
    release = next((r for r in items if r['tag_name'] == ota_tag(runtime)), None)
    if not release or not any(asset['name'] == 'update.json' for asset in release['assets']):
        return None
    base.gh('release', 'download', ota_tag(runtime), '--repo', REPO, '--pattern', 'update.json',
            '--dir', str(output), '--clobber')
    return json.loads((output / 'update.json').read_text())


def decide(update, baseline, published, now=None):
    if (baseline is None or baseline['runtimeVersion'] != update['runtime']
            or baseline['sdkName'] != base.IOS_SDK
            or baseline['extensions'] != sorted(extensions().values())
            or (now or datetime.now(timezone.utc)) - datetime.fromisoformat(baseline['verifiedAt']) > MAXIMUM_BUILD_AGE):
        return 'native'
    current = published['sha256'] if published else baseline['bundleSha256']
    return 'none' if update['sha256'] == current else 'ota'


def pending(sha, items):
    """False once this commit was handled. An interrupted build of either app must be looked at first."""
    if any(r['draft'] and re.fullmatch('(sled-mobile-|sled-nitro-)[0-9a-f]{40}', r['tag_name']) for r in items):
        raise ValueError('An earlier mobile release is unresolved; reconcile it before continuing')
    return not any(r['tag_name'] == RELEASE_TAG + sha for r in items)


def commit_time(sha):
    return int(base.run(['git', 'show', '-s', '--format=%ct', sha], capture=True).strip())


def publish_update(items, sha, update, bytecode, output):
    tag = ota_tag(update['runtime'])
    release = next((r for r in items if r['tag_name'] == tag), None)
    if not release:
        base.gh('release', 'create', tag, '--repo', REPO, '--target', sha, '--prerelease',
                '--title', 'Sled iOS updates ' + update['runtime'][:12],
                '--notes', 'JavaScript updates that installed Sled apps download. Do not edit or delete.')
    name = f'main-{update["sha256"][:16]}.hbc.z'
    # Raw deflate is what Foundation's NSData.decompressed(using: .zlib) reads.
    compress = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = output / name
    packed.write_bytes(compress.compress(bytecode.read_bytes()) + compress.flush())
    manifest = output / 'update.json'
    base.write(manifest, dict(runtime=update['runtime'], sha256=update['sha256'], bundle=name,
                              createdAt=commit_time(sha), sourceSha=sha))
    # The manifest last: from then on every app looks for the bundle it names.
    base.gh('release', 'upload', tag, str(packed), '--repo', REPO, '--clobber')
    base.gh('release', 'upload', tag, str(manifest), '--repo', REPO, '--clobber')
    old = sorted((a for a in (release or {}).get('assets', []) if a['name'].endswith('.hbc.z') and a['name'] != name),
                 key=lambda a: a['created_at'], reverse=True)[KEPT_BUNDLES - 1:]
    for asset in old:
        base.gh('release', 'delete-asset', tag, asset['name'], '--repo', REPO, '--yes')


def native_build(sha, update, build, output, dry_run):
    tag = RELEASE_TAG + sha
    native = output / 'native'
    environment = dict(os.environ) if dry_run else dict(os.environ, SLED_MOBILE_PROGRESS_TAG=tag)
    settings = dict(SLED_UPDATE_RUNTIME=update['runtime'], SLED_UPDATE_CREATED_AT=commit_time(sha),
                    SLED_UPDATE_URL=ota_url(update['runtime']))
    with tempfile.TemporaryDirectory(prefix='sled-signing-') as temporary, ExitStack() as cleanup:
        credentials = Path(temporary) / 'credentials'
        try:
            publish_progress(dict(stage='signing-preparation', status='running',
                                  updatedAt=datetime.now(timezone.utc).isoformat()),
                             native / 'native-progress.json', environment)
            base.signing(credentials, cleanup, extensions())
            common = ['--app', 'nitro', '--team', TEAM, '--build-number', build,
                      '--credentials-dir', str(credentials), '--output-dir', str(native)]
            script = [sys.executable, 'scripts/testflight-ios.py']
            base.run([*script, 'archive', *common, '--manual-signing',
                      *(part for name, value in settings.items() for part in ('--build-setting', f'{name}={value}'))],
                     env=environment)
            base.run([*script, 'export', *common], env=environment)
            archive = native / 'T3CodeRemote.xcarchive'
            ipa, = (native / 'export').glob('*.ipa')
            evidence = [base.verify(archive), base.verify(ipa)]
            expected = dict(build=build, runtimeVersion=update['runtime'], bundleSha256=update['sha256'],
                            updateUrl=ota_url(update['runtime']), sdkName=base.IOS_SDK,
                            extensions=sorted(extensions().values()))
            for value in evidence:
                wrong = {key: value.get(key) for key, wanted in expected.items() if value.get(key) != wanted}
                if wrong:
                    raise ValueError(f'The built app is not the planned release, refusing upload: {wrong}')
            base.write(output / 'archive-validation.json', evidence[0])
            base.write(output / 'ipa-validation.json', evidence[1])
            if dry_run:
                print('Dry run: signed and verified, nothing uploaded', flush=True)
                return
            packed = output / f'Sled-{build}.xcarchive.zip'
            base.run(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', str(archive), str(packed)])
            base.gh('release', 'upload', tag, str(packed), str(ipa), '--repo', REPO)
            base.run([*script, 'upload', *common], env=environment)
            base.write(output / 'baseline.json', dict(
                evidence[1], uploaded=True, sourceSha=sha,
                ipaSha256=hashlib.sha256(ipa.read_bytes()).hexdigest(),
                verifiedAt=datetime.now(timezone.utc).isoformat()))
            base.gh('release', 'create', NATIVE_TAG + build, str(output / 'baseline.json'),
                    '--repo', REPO, '--target', sha, '--prerelease', '--title', 'Sled iOS native ' + build,
                    '--notes', 'Signed archive and IPA verified; TestFlight upload accepted. Native artifacts in ' + tag)
        finally:
            retain_errors(native, os.environ, credentials)


def resolve():
    sha = base.checked_main()
    if pending(sha, base.releases()) and os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as stream:
            stream.write('sha=' + sha + '\n')


def release(dry_run=False):
    sha = base.checked_main()
    required = [key for key in (*base.SECRETS, base.NOTIFICATIONS_PROFILE) if key != 'SLED_EXPO_TOKEN']
    missing = [key for key in required if not os.environ.get(key)]
    if missing:
        raise ValueError('Missing release settings: ' + ', '.join(missing))
    items = base.releases()
    if not dry_run and not pending(sha, items):
        print('This commit was already released')
        return
    output = ROOT / 'release-mobile'
    output.mkdir(exist_ok=False)
    bytecode = output / 'main.hbc'
    update = bundle_update(bytecode)
    baseline = native_baseline(items, output)
    mode = 'native' if dry_run else decide(update, baseline, published_update(items, update['runtime'], output))
    print('Release: ' + mode, flush=True)
    base.write(output / 'plan.json', dict(update, sourceSha=sha, mode=mode))
    tag = RELEASE_TAG + sha
    record = ['release', 'create', tag, '--repo', REPO, '--target', sha, '--title', 'Sled mobile ' + sha[:12]]
    if mode == 'native':
        if not dry_run:
            base.gh(*record, '--draft', '--notes', 'Reserved release; reconcile interrupted uploads before retrying.')
        native_build(sha, update, base.next_build(items), output, dry_run)
        if not dry_run:
            base.gh('release', 'edit', tag, '--repo', REPO, '--draft=false', '--prerelease',
                    '--notes', 'New TestFlight build of ' + sha + '.')
        return
    if mode == 'ota':
        publish_update(items, sha, update, bytecode, output)
    base.gh(*record, '--prerelease', '--notes',
            'Update for installed apps of ' + sha + '.' if mode == 'ota' else 'Nothing in the app changed.')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('resolve')
    commands.add_parser('release').add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    if args.command == 'resolve':
        resolve()
    else:
        release(args.dry_run)


if __name__ == '__main__':
    main()
