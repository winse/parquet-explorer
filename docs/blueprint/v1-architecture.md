# parquet-explorer v1.0 Architecture Blueprint

## 1. Current Audit Findings (v0.5.1)
- `ParquetProcessor.ts` hardcodes `maxRecords = 20000` and reads the entire file into memory via `readParquet(parquetUint8Array)` (GitHub Issue #2).
- `package.json` uses Windows-only `clean` commands (`if exist dist ...`) and couples to `../data-viewer`.
- `README.md` clone URL mistakenly references `parquet-explr.git` instead of `parquet-explorer.git`.

## 2. Target Architecture (v1.0)
- **Footer-First Metadata Reading**: Parse Parquet file footer metadata first (magic bytes + footer length + Thrift `FileMetaData`) without decoding row groups, delivering Schema, total row count, Row Group inventory, and File Key-Value Metadata in `< 200ms`.
- **Row Group Lazy Loading & LRU Cache**: Decode only the Row Groups intersecting `[offset, offset + limit)` via `parquet-wasm` `ParquetFile` / row-group slicing with an LRU cache bounded by `parquet-explr.memoryBudgetMB` (default `128MB`) and configurable `parquet-explr.pageSize` (default `100`). Removes the hardcoded 20,000-row ceiling completely.
- **Predicate Pushdown / Row Group Pruning**: Evaluate numeric/date/string column filters against Row Group min/max statistics to skip non-matching Row Groups before decoding.
- **Metadata & Row Groups Inspector**: Dedicated tab/panel showing Row Group count, row counts, per-column codecs (`ZSTD`/`SNAPPY`/`GZIP`/`BROTLI`/`UNCOMPRESSED`), compressed vs. uncompressed bytes, compression ratio, encodings, null counts, min/max stats, and File Key-Value Metadata (Arrow/Spark/Pandas/Iceberg/Delta).
- **Streaming Export**: Host-side chunked export to CSV, JSON, and JSONL (NDJSON) for either filtered or all rows without serializing large datasets through Webview memory.
- **Expression Filter**: Lightweight expression evaluator (e.g. `amount > 100 && status != "FAILED"`) on top of column filters.

## 3. Configuration Additions
- `parquet-explr.pageSize` (number, default `100`)
- `parquet-explr.memoryBudgetMB` (number, default `128`)
- `parquet-explr.timestampFormat`, `parquet-explr.dateFormat` (retained)

## 4. Verification Matrix
- Vitest unit tests with generated Parquet fixtures (small, nested struct/list/map, decimal/timestamp/uuid/binary, multi-row-group 50,000+ rows, ZSTD/Snappy, corrupted file).
- Benchmark proving multi-row-group large file opens footer `< 200ms` and paginates beyond 20,000 rows without OOM.
- Cross-platform build (`npm run compile:prod`) & Webview Dark/Light screenshot regression.
