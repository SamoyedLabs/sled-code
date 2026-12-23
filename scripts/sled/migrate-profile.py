#!/usr/bin/env python3
"""Inventory or offline-copy T3 userdata to a separate Sled home. Never starts a server."""
import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile

LIVE = Path.home() / '.t3' / 'userdata'

CONNECT_TOP_LEVEL_SKIP = {
    'clerk',
    'connection-catalog.json',
    'relay-clients',
    'server-runtime.json',
    'server-owner.sqlite',
    'server-owner.sqlite-wal',
    'server-owner.sqlite-shm',
    'server-owner.sqlite-journal',
}

CONNECT_SECRET_SKIP_PREFIXES = (
    'cloud-endpoint-',
    'cloud-linked-user-id',
    'cloud-relay-',
    'cloud-mint-',
    'cloud-health-',
    'cloud-link-revoked',
    'cloud-cli-',
    'dpop-proof-',
    'peer-link-',
)

CONNECT_SQLITE_CLEAR_TABLES = (
    'peer_environment_links',
    'auth_pairing_links',
    'auth_sessions',
    'auth_connect_devices',
)


def safe_target(path):
    path = Path(path).expanduser().resolve()
    live = LIVE.resolve()
    if path == live.parent or path == live or live in path.parents or path in live.parents:
        raise ValueError('Destination overlaps the official live home')
    return path


def skip_for_connect_reset(relative):
    parts = relative.parts
    if not parts:
        return False
    if parts[0] in CONNECT_TOP_LEVEL_SKIP:
        return True
    if parts[0] == 'secrets' and len(parts) >= 2:
        if any(parts[1].startswith(prefix) for prefix in CONNECT_SECRET_SKIP_PREFIXES):
            return True
    return False


def entries(source, preserve_symlinks=False):
    source = Path(source).resolve()
    if not source.is_dir():
        raise ValueError('Source userdata directory is missing')
    result = []
    symlinks = []
    for path in sorted(source.rglob('*')):
        if path.is_symlink():
            if preserve_symlinks:
                result.append(path)
            else:
                symlinks.append(str(path.relative_to(source)))
            continue
        if path.is_file():
            result.append(path)
        elif not path.is_dir():
            raise ValueError('Special files require manual review')
    if symlinks:
        preview = ', '.join(symlinks[:3])
        extra = f' (+{len(symlinks) - 3} more)' if len(symlinks) > 3 else ''
        raise ValueError(
            f'Symlinks require manual review ({preview}{extra}); re-run with --preserve-symlinks to preserve them without following targets'
        )
    return result


def inventory(source, preserve_symlinks=False):
    files = entries(source, preserve_symlinks=preserve_symlinks)
    return {'source': str(source), 'files': len(files),
            'symlinks': sum(1 for p in files if p.is_symlink()),
            'bytes': sum(0 if p.is_symlink() else p.stat().st_size for p in files),
            'stateV2Present': (source / 'statev2.sqlite').is_file(),
            'settingsPresent': (source / 'settings.json').is_file(),
            'action': 'read-only; no values or credentials included'}


def stopped(source):
    if os.name == 'nt':
        raise ValueError('Windows apply is not verified: inventory only; use a tested offline backup/cutover on copethyself')
    if not shutil.which('lsof'):
        raise ValueError('lsof is required to verify the profile is stopped')
    result = subprocess.run(['lsof', '-t', '+D', str(source)], capture_output=True)
    if result.stdout.strip() or result.returncode not in (0, 1) or result.stderr.strip():
        raise ValueError('Profile may be open or inspection failed; quit its host and retry')


def snapshot_sqlite(path, target):
    # macOS SQLite can require writable sidecars even for a read-only WAL database.
    # Recover only the offline copy, letting SQLite rebuild its shared-memory index.
    with tempfile.TemporaryDirectory(dir=target.parent) as temporary:
        staged = Path(temporary).resolve() / 'snapshot.sqlite'
        shutil.copyfile(path, staged)
        for suffix in ('-wal', '-journal'):
            sidecar = path.with_name(path.name + suffix)
            if sidecar.exists():
                shutil.copyfile(sidecar, staged.with_name(staged.name + suffix))
        with closing(sqlite3.connect(staged)) as db:
            busy, _, _ = db.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()
            if busy:
                raise ValueError('SQLite backup checkpoint failed')
        with closing(sqlite3.connect(staged.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
            if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
                raise ValueError('SQLite backup integrity check failed')
        staged.rename(target)


def reset_connect_tables(db_path):
    with closing(sqlite3.connect(db_path)) as db:
        existing = {
            row[0]
            for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        for table in CONNECT_SQLITE_CLEAR_TABLES:
            if table in existing:
                db.execute(f'DELETE FROM {table}')
        db.commit()
        if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
            raise ValueError('SQLite integrity check failed after connect-state reset')


def snapshot(source, destination, preserve_symlinks=False, reset_connect_state=False):
    source = Path(source).resolve()
    files = entries(source, preserve_symlinks=preserve_symlinks)
    sidecars = set()
    destination.mkdir(mode=0o700)
    for path in files:
        relative = path.relative_to(source)
        if path in sidecars:
            continue
        if reset_connect_state and skip_for_connect_reset(relative):
            continue
        target = destination / relative
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if path.is_symlink():
            os.symlink(os.readlink(path), target)
            continue
        with path.open('rb') as stream:
            is_sqlite = stream.read(16) == b'SQLite format 3\x00'
        if is_sqlite:
            # Sorted entries put each database before its sidecars. Attachments can share the suffix.
            sidecars.update(path.with_name(path.name + suffix) for suffix in ('-wal', '-shm', '-journal'))
            snapshot_sqlite(path, target)
            if reset_connect_state and relative == Path('statev2.sqlite'):
                reset_connect_tables(target)
        else:
            shutil.copyfile(path, target)
        target.chmod(0o600)


def hashes(directory, preserve_symlinks=False):
    directory = Path(directory).resolve()
    result = {}
    for path in entries(directory, preserve_symlinks=preserve_symlinks):
        digest = hashlib.sha256()
        if path.is_symlink():
            digest.update(b'symlink:' + os.readlink(path).encode('utf-8'))
        else:
            with path.open('rb') as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(block)
        result[str(path.relative_to(directory))] = digest.hexdigest()
    return result


def copy_managed_tools(source, target_home):
    tools_source = Path(source).resolve().parent / 'tools'
    if not tools_source.is_dir():
        return []
    tools_target = target_home / 'tools'
    shutil.copytree(tools_source, tools_target, symlinks=True)
    return sorted(entry.name for entry in tools_target.iterdir())


def copy_provider_caches(source, target_home):
    caches_source = Path(source).resolve().parent / 'caches'
    if not caches_source.is_dir():
        return []
    copied = []
    caches_target = target_home / 'caches'
    for entry in sorted(caches_source.iterdir()):
        if entry.is_symlink() or not entry.is_file():
            continue
        if entry.suffix != '.json' or entry.name.endswith('-probe.json'):
            continue
        caches_target.mkdir(mode=0o700, parents=True, exist_ok=True)
        destination = caches_target / entry.name
        shutil.copyfile(entry, destination)
        destination.chmod(0o600)
        copied.append(entry.name)
    return copied


def apply(
    source,
    home,
    backup_root,
    preserve_symlinks=False,
    reset_connect_state=False,
    include_tools=False,
    include_provider_caches=False,
):
    source = Path(source).expanduser().resolve()
    home = safe_target(home)
    backup_root = safe_target(backup_root)
    if source == home or source in home.parents or home in source.parents:
        raise ValueError('Source and Sled home overlap')
    if (backup_root == source or source in backup_root.parents or backup_root in source.parents
            or backup_root == home or home in backup_root.parents or backup_root in home.parents):
        raise ValueError('Backups, source and Sled home must be disjoint')
    if home.exists():
        raise ValueError('Sled home must not exist; existing profiles are never overwritten')
    inventory(source, preserve_symlinks=preserve_symlinks)
    stopped(source)
    backup_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    bundle = Path(tempfile.mkdtemp(prefix='sled-cutover-', dir=backup_root))
    bundle.chmod(0o700)
    snapshot(
        source,
        bundle / 'userdata',
        preserve_symlinks=preserve_symlinks,
        reset_connect_state=reset_connect_state,
    )
    stopped(source)
    userdata_hashes = hashes(bundle / 'userdata', preserve_symlinks=preserve_symlinks)
    home.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix='.sled-cutover-', dir=home.parent))
    copied_tools = []
    copied_caches = []
    try:
        shutil.copytree(bundle / 'userdata', temporary / 'userdata', symlinks=preserve_symlinks)
        if hashes(temporary / 'userdata', preserve_symlinks=preserve_symlinks) != userdata_hashes:
            raise ValueError('Copy verification failed')
        if include_tools:
            copied_tools = copy_managed_tools(source, temporary)
        if include_provider_caches:
            copied_caches = copy_provider_caches(source, temporary)
        manifest = {'schema': 1, 'source': str(source), 'home': str(home),
                    'preserveSymlinks': bool(preserve_symlinks),
                    'resetConnectState': bool(reset_connect_state),
                    'includedTools': copied_tools,
                    'includedProviderCaches': copied_caches,
                    'hashes': userdata_hashes}
        (bundle / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
        (bundle / 'manifest.json').chmod(0o600)
        if home.exists():
            raise ValueError('Destination appeared during copy')
        temporary.rename(home)
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)
    return {'backup': str(bundle), 'home': str(home), 'started': False,
            'includedTools': copied_tools,
            'includedProviderCaches': copied_caches,
            'warning': 'Full fidelity cutover copy: may contain schedules, sessions and links. Never launch as a development server.'}


def rollback(bundle):
    bundle = Path(bundle).expanduser().resolve()
    manifest = json.loads((bundle / 'manifest.json').read_text())
    home = safe_target(manifest['home'])
    preserve_symlinks = bool(manifest.get('preserveSymlinks', False))
    if hashes(bundle / 'userdata', preserve_symlinks=preserve_symlinks) != manifest['hashes']:
        raise ValueError('Backup integrity mismatch')
    stopped(home)
    if home == bundle or home in bundle.parents or bundle in home.parents:
        raise ValueError('Backup overlaps home')
    archived = home.with_name(home.name + '.rolled-back-' + bundle.name)
    if archived.exists():
        raise ValueError('Rollback archive already exists')
    home.rename(archived)
    if manifest.get('restoreSled'):
        try:
            home.mkdir(mode=0o700)
            shutil.copytree(bundle / 'userdata', home / 'userdata', symlinks=preserve_symlinks)
        except BaseException:
            if home.exists():
                shutil.rmtree(home)
            archived.rename(home)
            raise
    return {'preservedSledHome': str(archived), 'officialSourceUnchanged': True, 'restoredSled': bool(manifest.get('restoreSled')),
            'next': 'Use the previous binary with its restored Sled profile.' if manifest.get('restoreSled') else 'Start the unchanged official app with its original profile. Never point it at the upgraded Sled copy.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['inventory', 'dry-run', 'apply', 'rollback'])
    parser.add_argument('--source', type=Path, default=LIVE)
    parser.add_argument('--home', type=Path, default=Path.home() / '.sled')
    parser.add_argument('--backup-root', type=Path, default=Path.home() / '.sled-backups')
    parser.add_argument('--backup', type=Path)
    parser.add_argument('--source-stopped', action='store_true', help='Confirm all hosts using this profile are stopped')
    parser.add_argument(
        '--preserve-symlinks',
        action='store_true',
        help='Preserve symlinks (such as provider mcp_config.json/cli.log links) without following their targets',
    )
    parser.add_argument(
        '--reset-connect-state',
        action='store_true',
        help='Strip T3 Connect relay/Clerk/peer-link state from the copied Sled profile while leaving the source untouched',
    )
    parser.add_argument(
        '--include-tools',
        action='store_true',
        help='Also copy sibling managed provider runtimes (tools/, e.g. antigravity-acp) into the Sled home',
    )
    parser.add_argument(
        '--include-provider-caches',
        action='store_true',
        help='Also copy sibling top-level provider status caches (caches/*.json, skipping probe files) into the Sled home',
    )
    args = parser.parse_args()
    try:
        if args.action in ('inventory', 'dry-run'):
            result = inventory(args.source.expanduser().resolve(), preserve_symlinks=args.preserve_symlinks)
            result['target'] = str(safe_target(args.home))
        else:
            if not args.source_stopped:
                raise ValueError('Live cutover is separate: explicitly pass --source-stopped after quitting both hosts')
            if args.action == 'apply':
                result = apply(
                    args.source,
                    args.home,
                    args.backup_root,
                    preserve_symlinks=args.preserve_symlinks,
                    reset_connect_state=args.reset_connect_state,
                    include_tools=args.include_tools,
                    include_provider_caches=args.include_provider_caches,
                )
            else:
                if not args.backup:
                    raise ValueError('Rollback requires --backup')
                result = rollback(args.backup)
        print(json.dumps(result, indent=2))
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.exit(1, str(error) + '\n')


if __name__ == '__main__':
    main()
