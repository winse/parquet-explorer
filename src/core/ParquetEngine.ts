import * as fs from 'fs';
import { Blob as NodeBlob } from 'buffer';
import { tableFromIPC, type Table as ArrowTable, type Field } from 'apache-arrow';
import * as date from 'date-and-time';
import { Compression, Encoding, ParquetFile, readParquet, readSchema } from 'parquet-wasm/node';
import {
  compileExpressionFilter,
  computeColumnStats,
  type ColumnStatsResult,
  type MetadataResult,
  type RowsFetchParams,
  type RowsFetchResult,
  type SerializedEditOverlay,
  mergeRowsWithOverlay,
} from '@winse/data-viewer/core';

export interface ColumnChunkSummary {
  path: string;
  compression: string;
  encodings: string[];
  numValues: number;
  compressedSize: number;
  uncompressedSize: number;
  compressionRatio: number;
}

export interface RowGroupSummary {
  index: number;
  startRow: number;
  endRow: number;
  numRows: number;
  totalByteSize: number;
  compressedSize: number;
  compressionRatio: number;
  columns: ColumnChunkSummary[];
}

export interface ParquetFileMetadataSummary {
  version: number;
  createdBy: string;
  totalRows: number;
  numRowGroups: number;
  fileSizeBytes: number;
  keyValueMetadata: Record<string, string>;
  rowGroups: RowGroupSummary[];
}

export interface ParquetEngineOptions {
  timestampFormat?: string;
  dateFormat?: string;
  pageSize?: number;
  memoryBudgetMB?: number;
  streamingThreshold?: number;
}

interface CachedRowGroup {
  index: number;
  rows: Record<string, unknown>[];
  approxBytes: number;
  stats: Map<string, { min: number | string; max: number | string }>;
}

export function normalizeParquetCell(
  value: unknown,
  fieldType: string,
  timestampFormat = 'YYYY-MM-DD HH:mm:ss.SSS',
  dateFormat = 'YYYY-MM-DD',
): unknown {
  if (value === null || value === undefined) return null;

  const typeStr = fieldType.toLowerCase();
  const isTimestamp =
    typeStr.includes('timestamp') || typeStr.includes('timeinstant') || typeStr.includes('datetime');
  const isDate = typeStr.includes('date');

  if (isTimestamp || isDate) {
    let dateValue: Date | null = null;
    if (value instanceof Date) {
      dateValue = value;
    } else if (typeof value === 'number' || typeof value === 'bigint') {
      const numValue = Number(value);
      if (!Number.isNaN(numValue)) {
        if (isTimestamp) {
          if (numValue > 1e15) dateValue = new Date(Math.floor(numValue / 1e6));
          else if (numValue > 1e13) dateValue = new Date(Math.floor(numValue / 1e3));
          else if (numValue > 1e11) dateValue = new Date(numValue);
          else if (numValue > 1e9) dateValue = new Date(numValue * 1000);
          else dateValue = new Date(numValue * 86400000);
        } else if (numValue >= -100000 && numValue < 200000) {
          dateValue = new Date(numValue * 86400000);
        } else {
          dateValue = new Date(numValue);
        }
      }
    } else if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (!Number.isNaN(parsed)) dateValue = new Date(parsed);
    }

    if (dateValue && !Number.isNaN(dateValue.getTime())) {
      try {
        return date.format(dateValue, isTimestamp ? timestampFormat : dateFormat);
      } catch {
        return dateValue.toISOString();
      }
    }
  }

  if (value instanceof Uint8Array) {
    return {
      __type: 'binary',
      length: value.byteLength,
      base64: Buffer.from(value.subarray(0, 4096)).toString('base64'),
    };
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) return value;
  if (typeof value === 'object') {
    if (typeof (value as { toJSON?: () => unknown }).toJSON === 'function') {
      return (value as { toJSON: () => unknown }).toJSON();
    }
    return value;
  }
  return String(value);
}

function fieldToSchemaNode(field: Field): Record<string, unknown> {
  const node: Record<string, unknown> = {
    name: field.name,
    type: field.type.toString(),
    nullable: field.nullable,
  };
  const children = (field.type as { children?: Field[] }).children;
  if (Array.isArray(children) && children.length > 0) {
    node.children = children.map(fieldToSchemaNode);
  }
  return node;
}

export class ParquetEngine {
  private filePath: string;
  private options: Required<ParquetEngineOptions>;
  private parquetFile: ParquetFile | null = null;
  private fileBytes: Uint8Array | null = null;
  private schema: Record<string, unknown> = {};
  private columns: string[] = [];
  private fieldTypeMap = new Map<string, string>();
  private metaSummary: ParquetFileMetadataSummary | null = null;

  private rgCache = new Map<number, CachedRowGroup>();
  private pageCache = new Map<string, Record<string, unknown>[]>();
  private cachedBytes = 0;

  constructor(filePath: string, options: ParquetEngineOptions = {}) {
    this.filePath = filePath;
    this.options = {
      timestampFormat: options.timestampFormat ?? 'YYYY-MM-DD HH:mm:ss.SSS',
      dateFormat: options.dateFormat ?? 'YYYY-MM-DD',
      pageSize: options.pageSize ?? 100,
      memoryBudgetMB: options.memoryBudgetMB ?? 128,
      streamingThreshold: options.streamingThreshold ?? 50000,
    };
  }

  private arrowTableToRows(arrowTable: ArrowTable): Record<string, unknown>[] {
    const rows: Record<string, unknown>[] = [];
    for (let r = 0; r < arrowTable.numRows; r += 1) {
      const rowObj: Record<string, unknown> = {};
      for (const colName of this.columns) {
        const colVec = arrowTable.getChild(colName);
        const raw = colVec ? colVec.get(r) : null;
        const fieldType = this.fieldTypeMap.get(colName) ?? '';
        rowObj[colName] = normalizeParquetCell(
          raw,
          fieldType,
          this.options.timestampFormat,
          this.options.dateFormat,
        );
      }
      rows.push(rowObj);
    }
    return rows;
  }

  public async open(): Promise<MetadataResult> {
    const stat = await fs.promises.stat(this.filePath);
    const buffer = await fs.promises.readFile(this.filePath);
    if (buffer.byteLength < 12) {
      throw new Error('Invalid Parquet file: file is smaller than 12 bytes.');
    }
    const magicHead = buffer.subarray(0, 4).toString('ascii');
    const magicTail = buffer.subarray(buffer.byteLength - 4).toString('ascii');
    if (magicHead !== 'PAR1' || magicTail !== 'PAR1') {
      throw new Error('Invalid Parquet file: missing PAR1 magic header/footer.');
    }

    this.fileBytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const wasmSchema = readSchema(this.fileBytes);
    const emptyTable = tableFromIPC(wasmSchema.intoIPCStream());

    this.columns = emptyTable.schema.fields.map((f) => f.name);
    this.fieldTypeMap.clear();
    for (const f of emptyTable.schema.fields) {
      this.fieldTypeMap.set(f.name, f.type.toString());
    }

    const blob = new NodeBlob([this.fileBytes]) as unknown as Parameters<typeof ParquetFile.fromFile>[0];
    this.parquetFile = await ParquetFile.fromFile(blob);
    const pqMeta = this.parquetFile.metadata();
    const fileMeta = pqMeta.fileMetadata();

    const numRowGroups = pqMeta.numRowGroups();
    const totalRows = Number(fileMeta.numRows());
    const kvRaw = fileMeta.keyValueMetadata();
    const keyValueMetadata: Record<string, string> = {};
    if (kvRaw && typeof kvRaw.forEach === 'function') {
      kvRaw.forEach((v: unknown, k: unknown) => {
        keyValueMetadata[String(k)] = String(v ?? '');
      });
    }

    const rowGroups: RowGroupSummary[] = [];
    let runningStart = 0;
    for (let i = 0; i < numRowGroups; i += 1) {
      const rg = pqMeta.rowGroup(i);
      const rgRows = Number(rg.numRows());
      const totalByteSize = Number(rg.totalByteSize());
      const compressedSize = Number(rg.compressedSize());
      const colChunks: ColumnChunkSummary[] = [];
      const numCols = rg.numColumns();
      for (let c = 0; c < numCols; c += 1) {
        const col = rg.column(c);
        const cComp = Number(col.compressedSize());
        const cUncomp = Number(col.uncompressedSize());
        colChunks.push({
          path: Array.isArray(col.columnPath()) ? col.columnPath().join('.') : String(col.columnPath()),
          compression: Compression[col.compression() as unknown as number] ?? String(col.compression()),
          encodings: Array.isArray(col.encodings()) ? col.encodings().map((e: unknown) => Encoding[e as number] ?? String(e)) : [],
          numValues: Number(col.numValues()),
          compressedSize: cComp,
          uncompressedSize: cUncomp,
          compressionRatio: cUncomp > 0 ? Number((cComp / cUncomp).toFixed(3)) : 1,
        });
        col.free();
      }
      rowGroups.push({
        index: i,
        startRow: runningStart,
        endRow: runningStart + rgRows,
        numRows: rgRows,
        totalByteSize,
        compressedSize,
        compressionRatio: totalByteSize > 0 ? Number((compressedSize / totalByteSize).toFixed(3)) : 1,
        columns: colChunks,
      });
      runningStart += rgRows;
      rg.free();
    }

    this.metaSummary = {
      version: Number(fileMeta.version()),
      createdBy: String(fileMeta.createdBy() ?? ''),
      totalRows,
      numRowGroups,
      fileSizeBytes: stat.size,
      keyValueMetadata,
      rowGroups,
    };

    fileMeta.free();
    pqMeta.free();

    this.schema = {
      type: 'parquet',
      row_groups: numRowGroups,
      fields: emptyTable.schema.fields.map(fieldToSchemaNode),
    };

    const mode = totalRows > this.options.streamingThreshold || numRowGroups > 1 ? 'streaming' : 'client';

    return {
      schema: this.schema,
      header: this.columns,
      totalRows,
      mode,
      pageSize: this.options.pageSize,
      metadata: this.metaSummary as unknown as Record<string, unknown>,
    };
  }

  public getMetadataSummary(): ParquetFileMetadataSummary | null {
    return this.metaSummary;
  }

  private async loadRowGroup(rgIndex: number): Promise<CachedRowGroup> {
    const existing = this.rgCache.get(rgIndex);
    if (existing) {
      this.rgCache.delete(rgIndex);
      this.rgCache.set(rgIndex, existing);
      return existing;
    }

    if (!this.fileBytes) {
      throw new Error('ParquetEngine not opened');
    }

    const rgMeta = this.metaSummary?.rowGroups[rgIndex];
    const wasmTable = rgMeta
      ? readParquet(this.fileBytes, { offset: rgMeta.startRow, limit: rgMeta.numRows })
      : readParquet(this.fileBytes, { rowGroups: [rgIndex] });
    const arrowTable: ArrowTable = tableFromIPC(wasmTable.intoIPCStream());

    const rows = this.arrowTableToRows(arrowTable);
    const stats = new Map<string, { min: number | string; max: number | string }>();

    for (const rowObj of rows) {
      for (const colName of this.columns) {
        const norm = rowObj[colName];
        if (typeof norm === 'number' || typeof norm === 'string') {
          const cur = stats.get(colName);
          if (!cur) {
            stats.set(colName, { min: norm, max: norm });
          } else {
            if (norm < cur.min) cur.min = norm;
            if (norm > cur.max) cur.max = norm;
          }
        }
      }
    }

    const approxBytes = Math.max(1024, rows.length * this.columns.length * 48);
    const entry: CachedRowGroup = { index: rgIndex, rows, approxBytes, stats };

    const budgetBytes = Math.max(8, this.options.memoryBudgetMB) * 1024 * 1024;
    while (this.cachedBytes + approxBytes > budgetBytes && this.rgCache.size > 0) {
      const oldestKey = this.rgCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.rgCache.get(oldestKey)!;
      this.rgCache.delete(oldestKey);
      this.cachedBytes -= oldest.approxBytes;
    }

    this.rgCache.set(rgIndex, entry);
    this.cachedBytes += approxBytes;
    return entry;
  }

  private canPruneRowGroup(rgIndex: number, expression?: string): boolean {
    if (!expression?.trim()) return false;
    const cached = this.rgCache.get(rgIndex);
    if (!cached) return false;
    const m = expression.trim().match(/^([a-zA-Z0-9_]+)\s*(>=|>|<=|<|==)\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return false;
    const [, col, op, numStr] = m;
    const target = Number(numStr);
    const st = cached.stats.get(col);
    if (!st || typeof st.min !== 'number' || typeof st.max !== 'number') return false;
    if (op === '>' && st.max <= target) return true;
    if (op === '>=' && st.max < target) return true;
    if (op === '<' && st.min >= target) return true;
    if (op === '<=' && st.min > target) return true;
    if (op === '==' && (target < st.min || target > st.max)) return true;
    return false;
  }

  public async fetchRows(params: RowsFetchParams): Promise<RowsFetchResult> {
    if (!this.metaSummary) {
      await this.open();
    }
    const meta = this.metaSummary!;
    const offset = Math.max(0, params.offset || 0);
    const limit = Math.max(1, params.limit || this.options.pageSize);
    const hasFilter =
      Boolean(params.search?.trim()) ||
      Boolean(params.expression?.trim()) ||
      Boolean(params.filters && Object.values(params.filters).some((v) => String(v ?? '').trim() !== ''));
    const hasSort = Boolean(params.sort);

    // Ultra-fast direct page slice: decodes ONLY [offset, offset + limit) rows!
    // Prevents decoding 500k+ row single-Row-Group files when only 100 rows are requested.
    if (!hasFilter && !hasSort && this.fileBytes) {
      const clampedLimit = Math.min(limit, Math.max(0, meta.totalRows - offset));
      if (clampedLimit <= 0) {
        return {
          rows: [],
          totalMatched: meta.totalRows,
          offset,
          limit,
          prunedRowGroups: 0,
          totalRowGroups: meta.numRowGroups,
        };
      }
      const cacheKey = `${offset}:${clampedLimit}`;
      let rows = this.pageCache.get(cacheKey);
      if (!rows) {
        const wasmTable = readParquet(this.fileBytes, { offset, limit: clampedLimit });
        const arrowTable = tableFromIPC(wasmTable.intoIPCStream());
        rows = this.arrowTableToRows(arrowTable);
        if (this.pageCache.size >= 32) {
          const oldest = this.pageCache.keys().next().value;
          if (oldest !== undefined) this.pageCache.delete(oldest);
        }
        this.pageCache.set(cacheKey, rows);
      }
      return {
        rows,
        totalMatched: meta.totalRows,
        offset,
        limit,
        prunedRowGroups: 0,
        totalRowGroups: meta.numRowGroups,
      };
    }

    const exprFn = params.expression?.trim() ? compileExpressionFilter(params.expression) : null;
    const activeFilters = Object.entries(params.filters ?? {}).filter(([, v]) => String(v ?? '').trim() !== '');
    const searchLower = (params.search ?? '').trim().toLowerCase();

    const matched: Record<string, unknown>[] = [];
    let prunedRowGroups = 0;

    for (const rg of meta.rowGroups) {
      if (this.canPruneRowGroup(rg.index, params.expression)) {
        prunedRowGroups += 1;
        continue;
      }
      const decoded = await this.loadRowGroup(rg.index);
      for (const row of decoded.rows) {
        if (
          activeFilters.length > 0 &&
          !activeFilters.every(([col, val]) =>
            String(row[col] ?? '')
              .toLowerCase()
              .includes(String(val ?? '').toLowerCase()),
          )
        ) {
          continue;
        }
        if (
          searchLower &&
          !this.columns.some((col) =>
            String(row[col] ?? '')
              .toLowerCase()
              .includes(searchLower),
          )
        ) {
          continue;
        }
        if (exprFn && !exprFn(row)) continue;
        matched.push(row);
      }
    }

    if (params.sort) {
      const { column, direction } = params.sort;
      const dir = direction === 'asc' ? 1 : -1;
      matched.sort((a, b) => {
        const av = a[column];
        const bv = b[column];
        if (av === bv) return 0;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        const an = Number(av);
        const bn = Number(bv);
        if (!Number.isNaN(an) && !Number.isNaN(bn)) return (an - bn) * dir;
        return String(av).localeCompare(String(bv)) * dir;
      });
    }

    return {
      rows: matched.slice(offset, offset + limit),
      totalMatched: matched.length,
      offset,
      limit,
      prunedRowGroups,
      totalRowGroups: meta.numRowGroups,
    };
  }

  public async getColumnStats(column: string, query?: Omit<RowsFetchParams, 'offset' | 'limit'>): Promise<ColumnStatsResult> {
    const sample = await this.fetchRows({
      offset: 0,
      limit: 50000,
      sort: query?.sort,
      filters: query?.filters,
      search: query?.search,
      expression: query?.expression,
    });
    return computeColumnStats(sample.rows, column);
  }

  public async exportToFile(
    destPath: string,
    format: 'csv' | 'json' | 'jsonl',
    scope: 'filtered' | 'all',
    query?: Omit<RowsFetchParams, 'offset' | 'limit'>,
    overlay?: SerializedEditOverlay,
  ): Promise<number> {
    if (!this.metaSummary) await this.open();
    const meta = this.metaSummary!;
    const out = fs.createWriteStream(destPath, { encoding: 'utf-8' });
    const escCsv = (v: unknown) => {
      const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    let written = 0;
    if (format === 'csv') {
      out.write(`${this.columns.map(escCsv).join(',')}\n`);
    } else if (format === 'json') {
      out.write('[\n');
    }

    const chunkSize = 5000;
    let offset = 0;
    const effectiveQuery = scope === 'all' ? {} : query ?? {};

    while (offset < meta.totalRows) {
      const batch = await this.fetchRows({
        offset,
        limit: chunkSize,
        ...effectiveQuery,
      });
      if (batch.rows.length === 0) break;
      const mergedBatchRows = mergeRowsWithOverlay(batch.rows, overlay, offset);
      for (const row of mergedBatchRows) {
        if (format === 'csv') {
          out.write(`${this.columns.map((c) => escCsv(row[c])).join(',')}\n`);
        } else if (format === 'jsonl') {
          out.write(`${JSON.stringify(row)}\n`);
        } else {
          out.write(`${written > 0 ? ',\n' : ''}  ${JSON.stringify(row)}`);
        }
        written += 1;
      }
      offset += batch.rows.length;
      if (batch.rows.length < chunkSize) break;
    }

    if (format === 'json') {
      out.write('\n]\n');
    }

    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.on('error', reject);
    });
    return written;
  }

  public dispose(): void {
    this.rgCache.clear();
    this.pageCache.clear();
    this.cachedBytes = 0;
    if (this.parquetFile) {
      this.parquetFile.free();
      this.parquetFile = null;
    }
    this.fileBytes = null;
  }
}
