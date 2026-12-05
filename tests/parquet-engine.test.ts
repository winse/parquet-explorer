import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { tableFromArrays, tableToIPC } from 'apache-arrow';
import {
  Compression,
  Table as WasmTable,
  WriterPropertiesBuilder,
  writeParquet,
} from 'parquet-wasm/node';
import { ParquetEngine } from '../src/core/ParquetEngine';

describe('ParquetEngine v1.0 (Footer-First, Row Group Lazy Load, Issue #2 Fix)', () => {
  let tmpDir: string;
  let largeFile: string;
  let corruptFile: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-explorer-test-'));
    largeFile = path.join(tmpDir, 'large_60k.parquet');
    corruptFile = path.join(tmpDir, 'corrupt.parquet');

    const total = 60000;
    const ids = new Int32Array(total);
    const amounts = new Float64Array(total);
    const statuses: string[] = new Array(total);
    for (let i = 0; i < total; i += 1) {
      ids[i] = i + 1;
      amounts[i] = Number(((i % 500) * 1.5).toFixed(2));
      statuses[i] = i % 10 === 0 ? 'FAILED' : 'OK';
    }
    const arrowTable = tableFromArrays({ id: ids, amount: amounts, status: statuses });
    const ipcBytes = tableToIPC(arrowTable, 'stream');
    const wasmTable = WasmTable.fromIPCStream(ipcBytes);
    const writerProps = new WriterPropertiesBuilder()
      .setCompression(Compression.ZSTD)
      .setMaxRowGroupSize(10000)
      .build();
    const pqBytes = writeParquet(wasmTable, writerProps);
    fs.writeFileSync(largeFile, pqBytes);
    fs.writeFileSync(corruptFile, Buffer.from('NOT_A_PARQUET_FILE_CONTENT'));
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('opens 60,000-row multi-row-group ZSTD Parquet via Footer-First in streaming mode', async () => {
    const engine = new ParquetEngine(largeFile, { pageSize: 100, memoryBudgetMB: 32 });
    const t0 = Date.now();
    const meta = await engine.open();
    const elapsed = Date.now() - t0;

    expect(meta.totalRows).toBe(60000);
    expect(meta.mode).toBe('streaming');
    expect(meta.header).toEqual(['id', 'amount', 'status']);
    expect(elapsed).toBeLessThan(1000);

    const summary = engine.getMetadataSummary()!;
    expect(summary.numRowGroups).toBe(6);
    expect(summary.rowGroups[0].columns[0].compression.toUpperCase()).toContain('ZSTD');

    const slice = await engine.fetchRows({ offset: 55000, limit: 50 });
    expect(slice.rows.length).toBe(50);
    expect(slice.rows[0].id).toBe(55001);
    expect(slice.rows[49].id).toBe(55050);

    const filtered = await engine.fetchRows({
      offset: 0,
      limit: 20,
      expression: 'id > 59990 && status == "OK"',
    });
    expect(filtered.rows.length).toBeGreaterThan(0);
    expect(filtered.rows.every((r) => Number(r.id) > 59990 && r.status === 'OK')).toBe(true);

    const stats = await engine.getColumnStats('status');
    expect(stats.isNumeric).toBe(false);
    expect(stats.bins[0].label).toBe('OK');

    const exportPath = path.join(tmpDir, 'out.jsonl');
    const exportedCount = await engine.exportToFile(exportPath, 'jsonl', 'filtered', {
      expression: 'id <= 250',
    });
    expect(exportedCount).toBe(250);
    const lines = fs.readFileSync(exportPath, 'utf-8').trim().split('\n');
    expect(lines.length).toBe(250);


    // Streaming export with Sparse Edit Overlay at global offset
    const overlayExportPath = path.join(tmpDir, 'out_overlay.jsonl');
    await engine.exportToFile(
      overlayExportPath,
      'jsonl',
      'filtered',
      { expression: 'id <= 5' },
      { 2: { status: 'EDITED_IN_STAGING', amount: 999.99 } },
    );
    const overlayRows = fs
      .readFileSync(overlayExportPath, 'utf-8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(overlayRows[2].status).toBe('EDITED_IN_STAGING');
    expect(overlayRows[2].amount).toBe(999.99);

    engine.dispose();
  });

  it('rejects corrupted Parquet files with clear error', async () => {
    const engine = new ParquetEngine(corruptFile);
    await expect(engine.open()).rejects.toThrow(/PAR1/);
  });
});
