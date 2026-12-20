# orjson audit exception — approved, expires 19 January 2027

Reviewed 20 December 2026 to unblock `python-audit` after `orjson==3.13.0`
received four new PySEC advisories with no published fix version.

## Exact scope

Only `orjson==3.13.0`, pulled in transitively by `chromadb==1.5.9`
(`orjson>=3.9.12`), and these exact advisory IDs:

| pip-audit ID | Aliases | Summary |
|---|---|---|
| PYSEC-2026-4403 | CVE-2026-111182 / GHSA-8w9h-qcf8-jg86 | Key-collision caching in `orjson.loads()` |
| PYSEC-2026-4404 | CVE-2026-111186 / GHSA-gxwc-9pfr-x84p | Heap buffer overflow in `orjson.dumps()` |
| PYSEC-2026-4405 | CVE-2026-111189 / GHSA-xx49-6mph-j9xm | Use-after-free in `orjson.loads()` on released `memoryview` |
| PYSEC-2026-4406 | CVE-2026-120506 / GHSA-x24x-6cph-g679 | Heap buffer overflow in `orjson.dumps()` closing nested arrays |

The exception expires at **00:00 UTC on 19 January 2027** (30 days after
review). There is no automatic renewal. A published fix (`fix_versions`
non-empty), any new advisory ID, any version change, or expiry fails closed.

## Repository evidence

- `orjson==3.13.0` is the latest release on PyPI; all four advisories list
  `fix_versions: []`.
- Older versions (`3.9.15`, `3.10.5`) remain affected by `PYSEC-2026-4403` and
  `PYSEC-2026-4405` and additionally carry `PYSEC-2026-107` /
  `GHSA-hx9q-6w63-j58v`, so downgrading would worsen exposure.
- `chromadb==1.5.9` is the only resolved package in `ai-service/requirements.txt`
  requiring `orjson` (`orjson>=3.9.12`).
- Application code in `ai-service/` never imports or calls `orjson`.
- Inside `chromadb==1.5.9`, only HTTP client modules (`base_http_client.py`,
  `fastapi.py`, `async_fastapi.py`) call `orjson.dumps` / `orjson.loads`.
- Verified locally with `orjson.dumps` and `orjson.loads` patched to raise
  `AssertionError`: `utils.chroma_local.local_chroma_client` created a
  collection, added a document, queried it, and deleted the document without
  invoking either function (embedded `RustBindingsAPI` only).

## Limits and invalidation conditions

The vulnerable dependency is **not patched**. Upgrade `orjson` and remove this
exception immediately once a patched release is published (CI will fail closed
as soon as `fix_versions` is populated or the resolved version changes).
Reassess before adding any Chroma HTTP/cloud client or calling `orjson` in
application code.
