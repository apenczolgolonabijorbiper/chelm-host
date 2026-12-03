"""Prepare the production reference, or explicitly validate a pending pair in disposable CI."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('prepare_harness', ROOT / 'tools/prepare-harness.py')
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)


def main(destination, archive=None, identity_file=None):
    if bool(archive)!=bool(identity_file):
        raise ValueError('--archive and --identity must be supplied together')
    compatibility = json.loads((ROOT / 'compatibility.json').read_text())
    pending = compatibility.get('pending_reference')
    retained = ROOT / 'dist' / 'harness-reference'
    if not pending:
        if archive:
            report = json.loads(Path(identity_file).read_text())
            pinned = compatibility['published_harness']
            if (report.get('validation_only') or not report.get('production_approved') or
                any(report.get(key)!=pinned[key] for key in
                    ('version', 'archive', 'archive_sha256', 'manifest_sha256', 'release_url'))):
                raise ValueError('Reference artifact does not identify the approved release')
        # Local approval pins remain authoritative, including when a CI artifact
        # supplies the bytes. Explicit artifacts must never fall back to network.
        identity = prepare.prepare(destination, archive=archive,
                                   retain_archive=retained/'harness.zip')
        (retained/'identity.json').write_text(json.dumps(identity, indent=2)+'\n')
        return identity
    if os.environ.get('CHELM_VALIDATE_CANDIDATE') != '1':
        raise ValueError('Node reference is awaiting official publication; candidate validation requires an explicitly disposable checkout and CHELM_VALIDATE_CANDIDATE=1')
    # No application/runtime option accepts a candidate. Only this explicitly
    # selected maintainer path alters trust in a disposable source checkout.
    retained.mkdir(parents=True, exist_ok=True)
    if archive:
        report = json.loads(Path(identity_file).read_text())
        if report.get('source_commit')!=pending['source_commit'] or report.get('version')!=pending['version'] or not report.get('validation_only'):
            raise ValueError('Candidate artifact does not identify the pinned source')
        identity = prepare.prepare(destination, version=pending['version'], archive=archive,
                                   candidate=True, sha256=report['archive_sha256'])
        if identity['manifest_sha256']!=report['manifest_sha256']:
            raise ValueError('Candidate artifact manifest differs')
        if Path(archive).resolve()!=(retained/'harness.zip').resolve():
            shutil.copyfile(archive, retained/'harness.zip')
    else:
        with tempfile.TemporaryDirectory(prefix='chelm-node-reference-') as temp:
            source, archive = Path(temp) / 'source', Path(temp) / 'harness-candidate.zip'
            subprocess.run(['git', 'clone', '--quiet', '--no-checkout', pending['repository'], str(source)], check=True)
            subprocess.run(['git', '-C', str(source), 'checkout', '--quiet', '--detach', pending['source_commit']], check=True)
            actual = subprocess.check_output(['git', '-C', str(source), 'rev-parse', 'HEAD'], text=True).strip()
            if actual != pending['source_commit']:
                raise ValueError('Pending Harness source identity differs')
            subprocess.run([sys.executable, str(source / 'tools/build-release.py'), '--output', str(archive)], check=True)
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            identity = prepare.prepare(destination, version=pending['version'], archive=archive, candidate=True, sha256=digest)
            shutil.copyfile(archive, retained/'harness.zip')
    (retained/'identity.json').write_text(json.dumps({**identity, 'source_commit':pending['source_commit'], 'validation_only':True}, indent=2)+'\n')
    catalog = json.loads((ROOT / 'harness-compatibility.json').read_text())
    entry = {key:identity[key] for key in ('version', 'release_url', 'archive', 'archive_sha256', 'manifest_sha256')}
    entry['features'] = list(catalog['requirements'])
    catalog['approved_releases'] = {identity['version']:entry}
    catalog['reference_version'] = identity['version']
    compatibility.update(published_harness=entry, supported_harness_versions=[identity['version']], validation_only=True)
    compatibility['versions'] = {identity['version']:{'graph':2, 'hypotheses':1, 'cognitive_task':1, 'layout':'canonical', 'features':entry['features']}}
    provider = json.loads((ROOT / 'provider-compatibility.json').read_text())
    provider.update({k:v for k,v in entry.items() if k!='features'}, status='validation-only', source_commit=pending['source_commit'])
    for filename, value in [('harness-compatibility.json',catalog), ('compatibility.json',compatibility), ('provider-compatibility.json',provider)]:
        (ROOT / filename).write_text(json.dumps(value, indent=2)+'\n')
    return identity


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--destination', type=Path, required=True)
    parser.add_argument('--archive', type=Path, help='Verified reference archive from this workflow')
    parser.add_argument('--identity', type=Path, help='Matching retained reference identity')
    args = parser.parse_args()
    main(args.destination,args.archive,args.identity)
