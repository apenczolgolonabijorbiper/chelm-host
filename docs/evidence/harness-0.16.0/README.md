# Official Harness 0.16.0 qualification

Run on Linux with Node 24.22.3 against Chelm 1.5.0 runtime code at
`4757b0af980dc2a7104ff1c783e7b5b5e6bd01a1`.

| Feature | Passing cases |
| --- | ---: |
| File workers, routing, adapter and populated reopen/upgrade | 44 |
| Cognition and routing | 15 |
| Memory providers and routing | 34 |
| Total | 93 |

All cases passed without skips. [The report](0.16.0.json) includes each command,
test count and retained log hash. Qualification downloaded the official release
and checked its GitHub asset digest, published checksum, manifest and inventory.
`source: isolated-candidate` and `production_approved: false` describe its trust
state during isolated qualification, before promotion. No synthetic candidate
trust from `prepare-ci-harness.py` was used.

The promotion command independently downloaded and verified the official release
again, validated this report against current requirements and checked retained
log hashes and counts before adding the production approval. The build and
provider references were then aligned with that approved identity and the stale
`pending_reference` removed.

- Archive SHA-256: `842f628306c895513b5c3272c23b3bc718e4d7bc5c842a68f3e0d00922a12c5c`
- Manifest SHA-256: `8100e71b2768ed737e6edeebfa6f268c2da2baf72492ffe1224c02e19a7078c4`

Reproduce qualification and promotion:

```sh
python tools/qualify-harness.py --version 0.16.0 --output docs/evidence/harness-0.16.0
python tools/promote-harness.py --evidence docs/evidence/harness-0.16.0/0.16.0.json
```

These local Linux results do not establish Windows, macOS or IIS acceptance.
Those remain separate CI gates. Candidate archives remain blocked by
`assert-publishable.py`.
