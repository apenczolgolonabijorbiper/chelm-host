"""Synthetic integrity/error checks for the published-package downloader."""
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location('prepare_harness', Path(__file__).with_name('prepare-harness.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class PublishedPackageTests(unittest.TestCase):
    def test_expired_release_redirect_retries_once_with_fresh_unsigned_url(self):
        url='https://github.com/apenczolgolonabijorbiper/golem14-harness/releases/download/v0.16.0/release.zip'
        with patch.object(module.urllib.request, 'urlopen') as fetch:
            response=unittest.mock.MagicMock()
            response.read.return_value=b'archive'
            fetch.side_effect=[module.urllib.error.HTTPError(url,618,'jwt:expired',{},None),response]
            self.assertEqual(module.download(url),b'archive')
            self.assertEqual(fetch.call_count,2)
            retried=fetch.call_args.args[0]
            self.assertTrue(retried.full_url.startswith(url+'?chelm_download_retry='))
            self.assertIsNone(retried.get_header('Authorization'))
        with patch.object(module.urllib.request,'urlopen',side_effect=module.urllib.error.HTTPError(url,618,'jwt:expired',{},None)) as fetch:
            with self.assertRaises(module.urllib.error.HTTPError):module.download(url)
            self.assertEqual(fetch.call_count,2)
        with patch.object(module.urllib.request,'urlopen',side_effect=module.urllib.error.HTTPError(url,403,'denied',{},None)) as fetch:
            with self.assertRaises(module.urllib.error.HTTPError):module.download(url)
            self.assertEqual(fetch.call_count,1)

    def test_metadata_auth_is_scoped_and_redirects_cannot_forward_credentials(self):
        with patch.dict('os.environ', {'GH_TOKEN':'synthetic-fixture-token'}, clear=True), \
             patch.object(module.urllib.request, 'build_opener') as opener, \
             patch.object(module.urllib.request, 'urlopen') as plain:
            opener.return_value.open.return_value.read.return_value=b'[]'
            plain.return_value.read.return_value=b'archive'
            module.download('https://api.github.com/repos/apenczolgolonabijorbiper/golem14-harness/releases?per_page=100&page=1')
            request=opener.return_value.open.call_args.args[0]
            self.assertEqual(request.get_header('Authorization'),'Bearer synthetic-fixture-token')
            handler=opener.call_args.args[0]
            self.assertIsNone(handler.redirect_request(request,None,302,'redirect',{},'https://elsewhere.invalid/'))
            for url in ['https://github.com/example/release.zip','https://api.github.com.evil.invalid/releases',
                        'http://api.github.com/repos/apenczolgolonabijorbiper/golem14-harness/releases?page=1']:
                module.download(url)
                self.assertIsNone(plain.call_args.args[0].get_header('Authorization'))

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.original_root = module.ROOT
        module.ROOT = self.root
        self.addCleanup(setattr, module, 'ROOT', self.original_root)
        files = {'VERSION': b'0.13.0\n', 'docs/example.md': b'Synthetic only.\n'}
        manifest = json.dumps({'schema_version': 1, 'version': '0.13.0', 'files': {k: module.digest(v) for k,v in files.items()}}).encode()
        self.members = [('golem-harness/' + k,v) for k,v in files.items()] + [('golem-harness/RELEASE.json', manifest)]
        self.pinned = {'version': '0.13.0', 'archive': 'synthetic.zip', 'manifest_sha256': module.digest(manifest),
                       'release_url':'https://github.com/example/releases/tag/v0.13.0'}
        self.archive = self.root / 'input.zip'
        self.save(self.members)

    def save(self, members):
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w') as package:
            for name, data in members:
                package.writestr(name,data)
        self.archive.write_bytes(output.getvalue())
        self.pinned['archive_sha256'] = module.digest(output.getvalue())
        (self.root / 'compatibility.json').write_text(json.dumps({'published_harness': self.pinned}))

    def test_extract_exact_bytes_and_refuse_existing_destination(self):
        module.prepare(self.root / 'out', archive=self.archive)
        self.assertEqual((self.root / 'out/docs/example.md').read_bytes(), b'Synthetic only.\n')
        with self.assertRaises(ValueError):module.prepare(self.root / 'out', archive=self.archive)

    def test_corrupt_archive_refused_before_output(self):
        self.archive.write_bytes(self.archive.read_bytes()+b'changed')
        with self.assertRaisesRegex(ValueError, 'archive hash'):module.prepare(self.root / 'out', archive=self.archive)
        self.assertFalse((self.root / 'out').exists())

    def test_retained_archive_keeps_exact_verified_transport_bytes(self):
        retained = self.root/'artifact/harness.zip'
        module.prepare(self.root/'out', archive=self.archive, retain_archive=retained)
        self.assertEqual(retained.read_bytes(), self.archive.read_bytes())
        self.archive.write_bytes(self.archive.read_bytes()+b'tampered')
        with self.assertRaisesRegex(ValueError, 'archive hash'):
            module.prepare(self.root/'corrupt', archive=self.archive,
                           retain_archive=self.root/'rejected.zip')
        self.assertFalse((self.root/'rejected.zip').exists())

    def test_wrong_manifest_hash_refused(self):
        self.pinned['manifest_sha256'] = '0'*64
        (self.root / 'compatibility.json').write_text(json.dumps({'published_harness': self.pinned}))
        with self.assertRaisesRegex(ValueError, 'manifest hash'):module.prepare(self.root / 'out', archive=self.archive)

    def test_traversal_refused(self):
        self.save(self.members+[('golem-harness/../escape',b'unsafe')])
        with self.assertRaisesRegex(ValueError, 'Unsafe'):module.prepare(self.root / 'out', archive=self.archive)
        self.assertFalse((self.root / 'escape').exists())

    def test_inventory_mismatch_refused(self):
        self.save(self.members+[('golem-harness/unlisted',b'extra')])
        with self.assertRaisesRegex(ValueError, 'inventory'):module.prepare(self.root / 'out', archive=self.archive)

    def test_unsupported_version_refused_before_output(self):
        with self.assertRaisesRegex(ValueError,'Unsupported'):
            module.prepare(self.root/'out',version='9.9.9',archive=self.archive)
        self.assertFalse((self.root/'out').exists())

    def test_candidate_requires_digest_and_does_not_change_approvals(self):
        before = (self.root/'compatibility.json').read_bytes()
        with self.assertRaisesRegex(ValueError,'explicit archive'):
            module.prepare(self.root/'out',version='0.13.0',archive=self.archive,candidate=True)
        result=module.prepare(self.root/'out',version='0.13.0',archive=self.archive,candidate=True,sha256=module.digest(self.archive.read_bytes()))
        self.assertFalse(result['production_approved'])
        self.assertEqual((self.root/'compatibility.json').read_bytes(),before)

class QualificationTests(unittest.TestCase):
    def load(self, name):
        spec = importlib.util.spec_from_file_location(name.replace('-', '_'), Path(__file__).with_name(name+'.py'))
        value = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(value)
        return value

    def test_plan_keeps_reference_approved_neighbors_and_newest(self):
        planner = self.load('harness-qualification-plan')
        releases = [{'tag_name':'v'+v,'prerelease':False,'assets':[{'name':'release.zip'}]} for v in ['0.9.1','0.10.0','0.11.0','0.12.0','0.13.0','0.13.3','0.14.0']]
        plan = planner.plan({'reference_version':'0.13.0','approved_releases':{'0.13.0':{},'0.13.3':{}}},releases,'0.15.0-rc.1')['include']
        self.assertEqual({r['version'] for r in plan},{'0.11.0','0.12.0','0.13.0','0.13.3','0.14.0','0.15.0-rc.1'})
        self.assertEqual([r['version'] for r in plan if r['approved']],['0.13.0','0.13.3'])

    def test_plan_never_selects_releases_below_the_supported_minimum(self):
        planner = self.load('harness-qualification-plan')
        catalog = {'minimum_harness_version':'0.11.0','reference_version':'0.13.0',
                   'approved_releases':{'0.11.0':{},'0.13.0':{},'0.15.0':{}}}
        releases = [{'tag_name':'v'+v,'prerelease':False,'assets':[{'name':'release.zip'}]}
                    for v in ['0.8.0','0.9.1','0.10.0','0.11.0','0.12.0','0.13.0','0.14.0','0.15.0','0.16.0']]
        selected = planner.plan(catalog,releases)['include']
        self.assertEqual([r['version'] for r in selected],['0.11.0','0.12.0','0.13.0','0.15.0','0.16.0'])
        for candidate in ['0.9.1','0.10.0','0.11.0-rc.1']:
            with self.assertRaisesRegex(ValueError,'minimum 0.11.0'):
                planner.plan(catalog,releases,candidate)
        self.assertIn('0.16.0-rc.1',[r['version'] for r in planner.plan(catalog,releases,'0.16.0-rc.1')['include']])

    def test_manual_qualification_rejects_below_floor_before_package_access(self):
        qualifier = self.load('qualify-harness')
        planner = self.load('harness-qualification-plan')
        with tempfile.TemporaryDirectory() as output, patch.object(qualifier,'module',return_value=planner):
            self.assertFalse(qualifier.qualify('0.10.0',output))
            report = json.loads((Path(output)/'0.10.0.json').read_text())
            self.assertEqual(report['phase'],'version-policy')
            self.assertIn('minimum '+json.loads((qualifier.ROOT/'harness-compatibility.json').read_text())['minimum_harness_version'],report['diagnostic'])
            self.assertNotIn('package',report)

    def test_failed_stale_or_different_package_evidence_cannot_be_promoted(self):
        promoter = self.load('promote-harness')
        identity = {'version':'0.13.0','archive_sha256':'a'*64,'manifest_sha256':'b'*64}
        catalog = {'requirements':{}}
        report = {'status':'pass','required':{},'package':identity.copy(),'features':{'file_worker':{'status':'pass','checks':[{'name':n,'exit':0,'counts':{'tests':1,'pass':1}} for n in ['file_worker','adapter','upgrade']]}}}
        self.assertEqual(promoter.validate(report,catalog,identity),['file_worker'])
        report['package']['manifest_sha256']='c'*64
        with self.assertRaisesRegex(ValueError,'official'):promoter.validate(report,catalog,identity)
        report['package']=identity.copy();report['features']['file_worker']['checks'][0]['exit']=1
        with self.assertRaisesRegex(ValueError,'conformance'):promoter.validate(report,catalog,identity)
        report['required']={'new_contract':1}
        with self.assertRaisesRegex(ValueError,'requirements'):promoter.validate(report,catalog,identity)

    def test_candidate_validation_archive_cannot_be_published(self):
        gate = self.load('assert-publishable')
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory)/'chelm-host-test.zip'
            for manifest, compatibility in [({'validation_only':True},{}), ({},{'validation_only':True}), ({},{'pending_reference':{'version':'0.16.0'}})]:
                with zipfile.ZipFile(archive,'w') as package:
                    package.writestr('chelm-host/RELEASE.json',json.dumps(manifest))
                    package.writestr('chelm-host/compatibility.json',json.dumps(compatibility))
                with self.assertRaisesRegex(ValueError,'cannot be published'):
                    gate.check(directory)
            with zipfile.ZipFile(archive,'w') as package:
                package.writestr('chelm-host/RELEASE.json','{}')
                package.writestr('chelm-host/compatibility.json','{}')
            self.assertEqual(gate.check(directory),archive)

    def test_ci_artifact_is_bound_to_source_and_archive_before_trust_changes(self):
        helper=self.load('prepare-ci-harness')
        fixture=PublishedPackageTests('test_extract_exact_bytes_and_refuse_existing_destination')
        fixture.setUp();self.addCleanup(fixture.doCleanups)
        pending={'version':'0.13.0','source_commit':'a'*40}
        compatibility={'pending_reference':pending}
        (fixture.root/'compatibility.json').write_text(json.dumps(compatibility))
        (fixture.root/'harness-compatibility.json').write_text(json.dumps({'requirements':{'file_worker':{}}}))
        (fixture.root/'provider-compatibility.json').write_text('{}')
        report={**fixture.pinned,'source_commit':'b'*40,'validation_only':True}
        proof=fixture.root/'identity.json';proof.write_text(json.dumps(report))
        with patch.object(helper,'ROOT',fixture.root),patch.dict(__import__('os').environ,{'CHELM_VALIDATE_CANDIDATE':'1'}):
            with self.assertRaisesRegex(ValueError,'pinned source'):
                helper.main(fixture.root/'out',fixture.archive,proof)
            report['source_commit']=pending['source_commit'];report['archive_sha256']='0'*64;proof.write_text(json.dumps(report))
            with self.assertRaisesRegex(ValueError,'archive hash mismatch'):
                helper.main(fixture.root/'out',fixture.archive,proof)
            self.assertEqual(json.loads((fixture.root/'compatibility.json').read_text()),compatibility)
            self.assertFalse((fixture.root/'out').exists())
            report.update(fixture.pinned);proof.write_text(json.dumps(report))
            with patch.dict(__import__('os').environ,{'CHELM_VALIDATE_CANDIDATE':''}):
                with self.assertRaisesRegex(ValueError,'explicitly disposable'):
                    helper.main(fixture.root/'out',fixture.archive,proof)
            result=helper.main(fixture.root/'out',fixture.archive,proof)
            self.assertFalse(result['production_approved'])
            retained=fixture.root/'dist/harness-reference'
            self.assertEqual((retained/'harness.zip').read_bytes(),fixture.archive.read_bytes())
            identity=json.loads((retained/'identity.json').read_text())
            self.assertTrue(identity['validation_only'])
            self.assertEqual(identity['source_commit'],pending['source_commit'])
            self.assertTrue(json.loads((fixture.root/'compatibility.json').read_text())['validation_only'])

    def test_ci_only_qualification_cannot_be_promoted(self):
        promoter=self.load('promote-harness')
        with self.assertRaisesRegex(ValueError,'Validation-only'):
            promoter.validate({'validation_only':True},{},{})

    def test_ci_approved_reference_needs_no_candidate_override_and_verifies_bytes(self):
        helper=self.load('prepare-ci-harness')
        fixture=PublishedPackageTests('test_extract_exact_bytes_and_refuse_existing_destination')
        fixture.setUp();self.addCleanup(fixture.doCleanups)
        before=(fixture.root/'compatibility.json').read_bytes()
        checksum=(fixture.pinned['archive_sha256']+'  '+fixture.pinned['archive']+'\n').encode()
        def download(url):
            return checksum if url.endswith('.sha256') else fixture.archive.read_bytes()
        with patch.object(helper,'ROOT',fixture.root),patch.object(helper.prepare,'ROOT',fixture.root), \
             patch.object(helper.prepare,'download',side_effect=download), \
             patch.dict(__import__('os').environ,{'CHELM_VALIDATE_CANDIDATE':''}):
            result=helper.main(fixture.root/'out')
            self.assertTrue(result['production_approved'])
            self.assertEqual(result['source'],'approved-release')
            self.assertEqual((fixture.root/'compatibility.json').read_bytes(),before)
            retained=fixture.root/'dist/harness-reference'
            self.assertEqual((retained/'harness.zip').read_bytes(),fixture.archive.read_bytes())
            self.assertEqual(json.loads((retained/'identity.json').read_text()),result)
            # Downstream Windows checks use the same bytes with no network or
            # candidate override, and do not mutate production approval pins.
            with patch.object(helper.prepare,'download',side_effect=AssertionError('network forbidden')):
                offline=helper.main(fixture.root/'offline',retained/'harness.zip',retained/'identity.json')
                self.assertEqual(offline,result)
                self.assertEqual((fixture.root/'offline/docs/example.md').read_bytes(),b'Synthetic only.\n')
            fixture.archive.write_bytes(fixture.archive.read_bytes()+b'tampered')
            with self.assertRaisesRegex(ValueError,'archive hash mismatch'):
                helper.main(fixture.root/'corrupt')
            self.assertFalse((fixture.root/'corrupt').exists())

    def test_ci_explicit_reference_rejects_bad_identity_bytes_or_missing_pair_without_network(self):
        helper=self.load('prepare-ci-harness')
        fixture=PublishedPackageTests('test_extract_exact_bytes_and_refuse_existing_destination')
        fixture.setUp();self.addCleanup(fixture.doCleanups)
        report={**fixture.pinned,'release_url':'synthetic-release','production_approved':True}
        fixture.pinned['release_url']=report['release_url']
        before=json.dumps({'published_harness':fixture.pinned})
        (fixture.root/'compatibility.json').write_text(before)
        proof=fixture.root/'identity.json'
        with patch.object(helper,'ROOT',fixture.root),patch.object(helper.prepare,'ROOT',fixture.root), \
             patch.object(helper.prepare,'download',side_effect=AssertionError('network forbidden')):
            for archive,identity in [(fixture.archive,None),(None,proof)]:
                with self.assertRaisesRegex(ValueError,'supplied together'):
                    helper.main(fixture.root/'out',archive,identity)
            for changes in [{'validation_only':True},{'production_approved':False},
                            {'version':'9.9.9'},{'archive_sha256':'0'*64},{'manifest_sha256':'0'*64}]:
                proof.write_text(json.dumps({**report,**changes}))
                with self.assertRaisesRegex(ValueError,'approved release'):
                    helper.main(fixture.root/'out',fixture.archive,proof)
            proof.write_text(json.dumps(report))
            fixture.archive.write_bytes(fixture.archive.read_bytes()+b'tampered')
            with self.assertRaisesRegex(ValueError,'archive hash mismatch'):
                helper.main(fixture.root/'out',fixture.archive,proof)
            with self.assertRaises(FileNotFoundError):
                helper.main(fixture.root/'out',fixture.root/'missing.zip',proof)
            self.assertFalse((fixture.root/'out').exists())
            self.assertEqual((fixture.root/'compatibility.json').read_text(),before)

if __name__ == '__main__':
    unittest.main()
