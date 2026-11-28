"""Verify one release ZIP and run focused or extended Windows checks.

This optional qualification supplements the ordinary staged release gates.
PR regression checks cover every file once. Manual reliability qualification
retains repeated passes, concurrency diagnostics and individual-file runs.
All comparisons use the existing 600-second attempt bound.
"""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


def qualify(package, harness, output, profile='qualification', shard=None):
    shard_index, shard_count = 1, 1
    if shard is not None:
        if profile not in {'regression', 'reliability'} or not re.fullmatch(r'[1-9]\d*/[1-9]\d*', shard):
            raise ValueError('Shards require a regression/reliability profile and INDEX/COUNT')
        shard_index, shard_count = map(int, shard.split('/'))
        if shard_index > shard_count:
            raise ValueError('Invalid shard')
    package, harness, output = (Path(p).resolve() for p in (package, harness, output))
    output.mkdir(parents=True, exist_ok=True)
    archive_hash = hashlib.sha256(package.read_bytes()).hexdigest()
    checksum = package.with_suffix(package.suffix + '.sha256').read_text().split()
    if checksum != [archive_hash, package.name]:
        raise ValueError('Package checksum mismatch')
    with tempfile.TemporaryDirectory(prefix='chelm-windows-qualification-') as directory:
        stage = Path(directory) / 'chelm-host'
        with zipfile.ZipFile(package) as archive:
            manifest = json.loads(archive.read('chelm-host/RELEASE.json'))
            expected = {'chelm-host/' + name for name in manifest['files']} | {'chelm-host/RELEASE.json'}
            names = archive.namelist()
            if len(names) != len(set(names)) or set(names) != expected:
                raise ValueError('Package inventory mismatch')
            for name in names:
                parts = name.split('/')
                if parts[0] != 'chelm-host' or any(p in {'', '.', '..'} for p in parts) or '\\' in name:
                    raise ValueError('Unsafe package member')
                data = archive.read(name)
                relative = '/'.join(parts[1:])
                if relative != 'RELEASE.json' and hashlib.sha256(data).hexdigest() != manifest['files'][relative]:
                    raise ValueError('Package member hash mismatch: ' + relative)
                target = Path(directory).joinpath(*parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
        env = {**os.environ, 'CHELM_HARNESS_ROOT': str(harness),
               'CHELM_PROVIDER_HARNESS_ROOT': str(harness), 'GOLEM_PYTHON': sys.executable,
               'CHELM_ACCEPTANCE_REPORT_DIR': str(output)}
        subprocess.run(['node', str(stage / 'integration/install-dependencies.mjs')], cwd=stage, env=env, check=True)
        base = ['node', str(stage / 'tools/run-tests.mjs'), '--report', str(output)]
        all_files = sorted(test.relative_to(stage).as_posix() for test in (stage / 'tests').rglob('*.test.mjs'))
        if shard_count > len(all_files):
            raise ValueError('Shard count exceeds test file count')
        selected_files = [test for i, test in enumerate(all_files) if i % shard_count == shard_index - 1]
        summary = {'archive_sha256': archive_hash, 'version': manifest['version'],
                   'manifest_sha256': hashlib.sha256((stage / 'RELEASE.json').read_bytes()).hexdigest(),
                   'profile': profile, 'shard': shard or '1/1',
                   'all_test_files': all_files, 'test_files': selected_files,
                   'comparisons': [], 'individual_files': []}

        def run(label, args, group):
            result = subprocess.run([*base, '--label', label, *args], cwd=stage, env=env)
            report = output / ('tests-' + label + '-' + sys.platform + '.json')
            if not report.is_file():
                raise RuntimeError('Missing retained attempt report: ' + label)
            summary[group].append({'label': label, 'exit': result.returncode, 'args': args, 'report': report.name,
                                   'report_sha256': hashlib.sha256(report.read_bytes()).hexdigest()})
            (output / 'windows-qualification.json').write_text(json.dumps(summary, indent=2) + '\n')
            return result.returncode

        if profile in {'smoke', 'focused'}:
            subprocess.run(['node', str(stage / 'bin/chelm.mjs'), 'verify',
                            '--harness', str(harness), '--python', sys.executable],
                           cwd=stage, env=env, check=True)
            cases = ['Independent authenticated MCP client completes and reconnects to the same snapshot/result contract']
            if profile == 'focused':
                cases.extend([
                    'MCP response loss after commit is labelled and reconciles one durable result after reconnect',
                    'VF-6: bounded Windows sharing retries preserve atomic replacement and propagate other failures',
                    'Owned timeout occurs after child startup, kills descendants, preserves unrelated sentinel',
                    'Abrupt caller termination leaves supervisor able to clean its owned child tree',
                    'Owned normal success and thrown error preserve exit/output and remove descendants',
                    'ownedProcessAsync: timeout after child startup kills descendants and preserves unrelated sentinel',
                    'ownedProcessAsync: abrupt caller termination leaves supervisor able to clean its owned child tree',
                    'ownedProcessAsync: normal success and thrown error preserve exit/output and remove descendants',
                    'SEC-2: paths reject traversal, drives, reserved Git and links',
                    'CON-2: launching a CLI through an OS path alias still emits JSON',
                    'NFR-1: unloaded Windows profiles use the actual OS SID and fail closed on lookup errors',
                    'Config-2 local/file/stdio and remote queue enforce preference, retain owner retry and allow submission after a switch',
                    'Runtime schema seed, local preferred registration and reserved-principal refusal are explicit',
                    'Installer reports legacy migration in ordinary and deferred modes without changing the runtime',
                ])
            pattern = '^(' + '|'.join(cases) + ')$'
            args = ['--name', pattern, '--attempt-ms', '180000']
            if profile == 'smoke':
                args += ['--file', 'tests/conformance/cognitive.test.mjs']
            if run(profile, args, 'comparisons'):
                raise RuntimeError('Packaged Windows ' + profile + ' checks failed')
            log = (output / ('tests-' + profile + '-' + sys.platform + '-1.log')).read_text(encoding='utf-8')
            for case in cases:
                if not re.search(r'^ok \d+ - ' + re.escape(case) + '$', log, re.MULTILINE):
                    raise RuntimeError('Required Windows case did not pass: ' + case)
            return

        failures = []
        subset = ['--shard', shard] if shard else []
        if profile == 'regression':
            # Complete Windows coverage once per PR; exhaustive repeats and
            # scheduling comparisons remain the explicit manual qualification.
            if run('supported', [*subset, '--concurrency', '2', '--repeat', '1'], 'comparisons'):
                raise RuntimeError('Required Windows regression attempt failed')
            return
        if profile == 'reliability':
            # Three independent complete passes of this disjoint file subset.
            # No deadline is enlarged and a failed attempt cannot be retried away.
            if run('supported', [*subset, '--concurrency', '2', '--repeat', '3'], 'comparisons'):
                failures.append('supported attempts')
            if shard_index == 1:
                if run('mcp-standalone', ['--repeat', '10', '--concurrency', '1', '--attempt-ms', '180000',
                       '--file', 'tests/conformance/cognitive.test.mjs',
                       '--name', '^Independent authenticated MCP client completes and reconnects to the same snapshot/result contract$'], 'comparisons'):
                    failures.append('standalone MCP')
        # Both use the same immutable package, fixture code and finite budget.
        for concurrency in (4, 1):
            run('qualification-concurrency-' + str(concurrency), [*subset, '--concurrency', str(concurrency)], 'comparisons')
        # The owner's index omits the four historical filenames. Cover all files
        # separately rather than guessing which four produced its 34 tests.
        for index, relative in enumerate(selected_files):
            label = 'qualification-file-' + str(index).zfill(2)
            if run(label, ['--concurrency', '1', '--file', relative], 'individual_files'):
                failures.append(relative)
        if failures:
            raise RuntimeError('Required qualification failures retained: ' + ', '.join(failures))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--package', required=True, type=Path)
    parser.add_argument('--harness', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--profile', choices=['qualification', 'smoke', 'focused', 'regression', 'reliability'], default='qualification')
    parser.add_argument('--shard', help='Disjoint sorted-file subset INDEX/COUNT (regression/reliability profiles)')
    args = parser.parse_args()
    if os.name != 'nt':
        parser.error('Windows qualification requires Windows')
    qualify(args.package, args.harness, args.output, args.profile, args.shard)
