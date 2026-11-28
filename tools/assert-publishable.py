"""Refuse publication of an isolated candidate-validation archive."""
import json
from pathlib import Path
import sys
import zipfile


def check(directory):
    archives = list(Path(directory).glob('chelm-host-*.zip'))
    if len(archives) != 1:
        raise ValueError('Expected exactly one host archive')
    with zipfile.ZipFile(archives[0]) as package:
        manifest = json.loads(package.read('chelm-host/RELEASE.json'))
        compatibility = json.loads(package.read('chelm-host/compatibility.json'))
        if manifest.get('validation_only') or compatibility.get('validation_only') or compatibility.get('pending_reference'):
            raise ValueError('Candidate validation bytes cannot be published; publish, qualify and promote the official Harness reference first')
    return archives[0]


if __name__ == '__main__':
    print(check(sys.argv[1]))
