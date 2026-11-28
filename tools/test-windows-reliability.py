"""Synthetic evidence controls; these do not claim actual Windows qualification."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import sys

spec = importlib.util.spec_from_file_location('coverage_gate', Path(__file__).with_name('check-windows-reliability.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class EvidenceControls(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.files = ['tests/conformance/cognitive.test.mjs', 'tests/one.test.mjs',
                      'tests/three.test.mjs', 'tests/two.test.mjs']
        self.paths = []
        for index in range(1, 5):
            folder = self.root / str(index)
            folder.mkdir()
            selected = self.files[index-1:index]
            summary = dict(profile='reliability', shard=f'{index}/4', archive_sha256='archive',
                           manifest_sha256='manifest', all_test_files=self.files,
                           test_files=selected, comparisons=[], individual_files=[])
            def entry(label, files, repeat, concurrency=1, name=None):
                policy = {'concurrency': concurrency, 'repeat': repeat, 'attempt-ms': 600000, 'shard': f'{index}/4'}
                if name:
                    policy['name'] = name
                result = dict(platform='win32', packages={'host': {'manifest_sha256': 'manifest'}},
                              all_test_files=self.files, test_files=files, policy=policy,
                              attempts=[dict(attempt=i, exit=0, error=None, signal=None,
                                             counts={'tests': 1, 'pass': 1, 'fail': 0, 'cancelled': 0, 'skipped': 0})
                                        for i in range(1, repeat+1)])
                path = folder / (label + '.json')
                path.write_text(json.dumps(result))
                return dict(label=label, exit=0, report=path.name,
                            report_sha256=hashlib.sha256(path.read_bytes()).hexdigest())
            summary['comparisons'].append(entry('supported', selected, 3, 2))
            for concurrency in (4, 1):
                summary['comparisons'].append(entry(f'qualification-concurrency-{concurrency}', selected, 1, concurrency))
            if index == 1:
                summary['comparisons'].append(entry('mcp-standalone', selected, 10,
                    name='^Independent authenticated MCP client completes and reconnects to the same snapshot/result contract$'))
            summary['individual_files'].append(entry('individual', selected, 1))
            path = folder / 'windows-qualification.json'
            path.write_text(json.dumps(summary))
            self.paths.append(path)

    def mutate_summary(self, fn):
        path = self.paths[0]
        value = json.loads(path.read_text())
        fn(value)
        path.write_text(json.dumps(value))

    def mutate_report(self, fn):
        path = self.paths[0].parent / 'supported.json'
        value = json.loads(path.read_text())
        fn(value)
        path.write_text(json.dumps(value))
        self.mutate_summary(lambda v: v['comparisons'][0].update(report_sha256=hashlib.sha256(path.read_bytes()).hexdigest()))

    def use_regression(self):
        for path in self.paths:
            summary = json.loads(path.read_text())
            summary.update(profile='regression', individual_files=[])
            entry = next(e for e in summary['comparisons'] if e['label'] == 'supported')
            report_path = path.parent / entry['report']
            report = json.loads(report_path.read_text())
            report['policy']['repeat'] = 1
            report['attempts'] = report['attempts'][:1]
            report_path.write_text(json.dumps(report))
            entry['report_sha256'] = hashlib.sha256(report_path.read_bytes()).hexdigest()
            summary['comparisons'] = [entry]
            path.write_text(json.dumps(summary))

    def test_complete(self):
        self.assertEqual(module.check(self.root)['test_files'], 4)

    def test_missing(self):
        self.paths.pop().unlink()
        with self.assertRaises(ValueError): module.check(self.root)

    def test_duplicate_shard(self):
        self.mutate_summary(lambda v: v.update(shard='2/4'))
        with self.assertRaises(ValueError): module.check(self.root)

    def test_overlapping_selection(self):
        self.mutate_summary(lambda v: v.update(test_files=self.files[1:2]))
        with self.assertRaises(ValueError): module.check(self.root)

    def test_mixed_package(self):
        self.mutate_summary(lambda v: v.update(archive_sha256='another archive'))
        with self.assertRaises(ValueError): module.check(self.root)

    def test_masked_failed_attempt(self):
        self.mutate_report(lambda v: v['attempts'][0].update(exit=1))
        with self.assertRaises(ValueError): module.check(self.root)

    def test_skipped_attempt(self):
        self.mutate_report(lambda v: v['attempts'][0]['counts'].update(skipped=1))
        with self.assertRaises(ValueError): module.check(self.root)

    def test_report_tampering(self):
        path = self.paths[0].parent / 'supported.json'
        path.write_text(path.read_text()+' ')
        with self.assertRaises(ValueError): module.check(self.root)

    def test_missing_individual(self):
        self.mutate_summary(lambda v: v.update(individual_files=[]))
        with self.assertRaises(ValueError): module.check(self.root)

    def test_complete_regression(self):
        self.use_regression()
        result = module.check(self.root, profile='regression')
        self.assertEqual(result['test_files'], 4)
        self.assertEqual(result['required_passes_per_file'], 1)

    def test_regression_cannot_satisfy_manual_qualification(self):
        self.use_regression()
        with self.assertRaises(ValueError): module.check(self.root)

    def test_manual_cannot_satisfy_regression_without_explicit_policy(self):
        with self.assertRaises(ValueError): module.check(self.root, profile='regression')

    def test_failed_regression(self):
        self.use_regression()
        self.mutate_report(lambda v: v['attempts'][0].update(exit=1))
        with self.assertRaises(ValueError): module.check(self.root, profile='regression')

    def test_filtered_regression(self):
        self.use_regression()
        self.mutate_report(lambda v: v['policy'].update(name='some passing case'))
        with self.assertRaises(ValueError): module.check(self.root, profile='regression')

    def test_missing_regression_file(self):
        self.use_regression()
        self.mutate_report(lambda v: v.update(test_files=[]))
        with self.assertRaises(ValueError): module.check(self.root, profile='regression')

    def test_mixed_profile(self):
        self.use_regression()
        self.mutate_summary(lambda v: v.update(profile='reliability'))
        with self.assertRaises(ValueError): module.check(self.root, profile='regression')


class QualificationScheduling(unittest.TestCase):
    """Exercise archive verification and actual orchestration with fake child reports."""
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.package = self.root / 'host.zip'
        payload = {'tests/conformance/cognitive.test.mjs': b'',
                   'tests/other.test.mjs': b''}
        manifest = dict(version='test', files={p: hashlib.sha256(b).hexdigest() for p, b in payload.items()})
        with zipfile.ZipFile(self.package, 'w') as archive:
            for name, data in payload.items():
                archive.writestr('chelm-host/' + name, data)
            archive.writestr('chelm-host/RELEASE.json', json.dumps(manifest))
        self.package.with_suffix('.zip.sha256').write_text(hashlib.sha256(self.package.read_bytes()).hexdigest()+'  host.zip\n')
        self.output = self.root / 'reports'
        self.spec = importlib.util.spec_from_file_location('qualifier', Path(__file__).with_name('qualify-windows-reliability.py'))
        self.qualifier = importlib.util.module_from_spec(self.spec)
        self.spec.loader.exec_module(self.qualifier)
        self.calls = []
        self.fail_supported = False

    def execute(self, command, **_):
        status = 0
        if Path(command[1]).name == 'run-tests.mjs':
            self.calls.append(command)
            label = command[command.index('--label')+1]
            (self.output / ('tests-'+label+'-'+sys.platform+'.json')).write_text('{}')
            status = int(self.fail_supported and label == 'supported')
        return type('Result', (), {'returncode': status})()

    def run_profile(self, profile):
        with patch.object(self.qualifier.subprocess, 'run', side_effect=self.execute):
            self.qualifier.qualify(self.package, self.root / 'harness', self.output, profile, '1/2')

    def test_regression_runs_one_complete_subset_only(self):
        self.run_profile('regression')
        self.assertEqual(len(self.calls), 1)
        command = self.calls[0]
        self.assertEqual(command[command.index('--repeat')+1], '1')
        self.assertEqual(command[command.index('--concurrency')+1], '2')
        self.assertEqual(command[command.index('--shard')+1], '1/2')
        self.assertNotIn('--name', command)
        summary = json.loads((self.output / 'windows-qualification.json').read_text())
        self.assertEqual(summary['profile'], 'regression')
        self.assertEqual(summary['individual_files'], [])

    def test_regression_failure_is_retained_and_fails(self):
        self.fail_supported = True
        with self.assertRaises(RuntimeError): self.run_profile('regression')
        summary = json.loads((self.output / 'windows-qualification.json').read_text())
        self.assertEqual(summary['comparisons'][0]['exit'], 1)

    def test_manual_retains_repeats_diagnostics_individuals_and_mcp(self):
        self.run_profile('reliability')
        summary = json.loads((self.output / 'windows-qualification.json').read_text())
        self.assertEqual([e['label'] for e in summary['comparisons']], [
            'supported', 'mcp-standalone', 'qualification-concurrency-4', 'qualification-concurrency-1'])
        self.assertEqual(summary['comparisons'][0]['args'][-1], '3')
        self.assertIn('10', summary['comparisons'][1]['args'])
        self.assertEqual(len(summary['individual_files']), 1)


if __name__ == '__main__':
    unittest.main()
