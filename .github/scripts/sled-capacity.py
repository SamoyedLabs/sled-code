#!/usr/bin/env python3
"""Run outside Actions on the coordinator. Publish availability, never admin credentials."""
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import subprocess
import time

REPO = 'SamoyedLabs/sled-code'
CACHE = Path.home() / 'sled-ci' / 'minutes.json'


def api(endpoint):
    return json.loads(subprocess.check_output(['gh', 'api', endpoint], timeout=20))


def online(group, label):
    runners = api(f'orgs/SamoyedLabs/actions/runner-groups/{group}/runners')['runners']
    return [r for r in runners if r['status'] == 'online' and
            any(tag['name'] == label for tag in r['labels'])]


def idle(group, label):
    return sum(not r['busy'] for r in online(group, label))


def usage():
    # GitHub repeats successful jobs on reruns. Count each job ID once across attempts.
    month = datetime.now(timezone.utc).strftime('%Y-%m-01')
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    if cache.get('month') != month:
        cache = {'month': month, 'runs': {}}
    runs = cache['runs']
    prefix = f'repos/{REPO}/actions'
    for page in range(1, 11):
        result = api(f'{prefix}/workflows/ci.yml/runs?created=%3E%3D{month}&per_page=100&page={page}')
        if result['total_count'] > 1000:
            return 3000, 3000
        for run in result['workflow_runs']:
            key = str(run['id'])
            if run['status'] != 'completed' or runs.get(key, {}).get('attempt') == run['run_attempt']:
                continue
            jobs = {}
            for attempt in range(1, run['run_attempt'] + 1):
                response = api(f"{prefix}/runs/{key}/attempts/{attempt}/jobs?per_page=100")
                if response['total_count'] > len(response['jobs']):
                    return 3000, 3000
                jobs.update({j['id']: j for j in response['jobs']})
            totals = {'blacksmith': 0, 'sengi': 0}
            for job in jobs.values():
                if not job['runner_name'] or not job['labels'] or job['conclusion'] == 'skipped':
                    continue
                label = job['labels'][0]
                provider = label.split('-')[0]
                if provider not in totals:
                    continue
                start, end = (datetime.fromisoformat(job[k].replace('Z', '+00:00'))
                              for k in ('started_at', 'completed_at'))
                if end.date().isoformat() < month:
                    continue
                weight = {'blacksmith-6vcpu-macos-26': 20, 'blacksmith-6vcpu-macos-27': 20,
                          'blacksmith-8vcpu-ubuntu-2404': 4, 'blacksmith-4vcpu-ubuntu-2404': 2,
                          'blacksmith-2vcpu-ubuntu-2404': 1, 'sengi-basic-4-ubuntu-2404': 2}
                if label not in weight:
                    continue
                totals[provider] += max(1, math.ceil((end - start).total_seconds() / 60)) * weight[label]
            runs[key] = dict(totals, attempt=run['run_attempt'])
            CACHE.with_suffix('.tmp').write_text(json.dumps(cache))
            CACHE.with_suffix('.tmp').replace(CACHE)
        if page * 100 >= result['total_count']:
            break
    return tuple(sum(r[p] for r in runs.values()) for p in ('blacksmith', 'sengi'))


if __name__ == '__main__':
    blacksmith, sengi = usage()
    # A busy Mac still counts: waiting for one beats a cold build on GitHub's Macs.
    mac_idle = idle('13', 'sled-mac-release')
    snapshot = dict(
        mac=bool(online('13', 'sled-mac-release')),
        mac_idle=mac_idle,
        mac_lint=bool(online('13', 'sled-mac-lint')),
        spare=mac_idle >= 3,
        ios=bool(online('13', 'sled-ios-27')),
        wsl=min(4, idle('14', 'sled-wsl-server')),
        at=int(time.time()),
        blacksmith=blacksmith < 2850,
        sengi=sengi < 2750,
    )
    print(f'Estimated CI usage: Blacksmith {blacksmith}, Sengi {sengi}', snapshot, flush=True)
    subprocess.run(['gh', 'variable', 'set', 'SLED_LOCAL_CAPACITY', '--repo', REPO,
                    '--body', json.dumps(snapshot)], check=True, timeout=20)
