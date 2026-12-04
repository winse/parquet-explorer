import { Card, HTMLTable, Tag } from '@blueprintjs/core';
import React from 'react';

interface ColumnChunk {
  path: string;
  compression: string;
  encodings: string[];
  numValues: number;
  compressedSize: number;
  uncompressedSize: number;
  compressionRatio: number;
}

interface RowGroup {
  index: number;
  startRow: number;
  endRow: number;
  numRows: number;
  totalByteSize: number;
  compressedSize: number;
  compressionRatio: number;
  columns: ColumnChunk[];
}

export interface ParquetMetadataPanelProps {
  metadata: Record<string, unknown> | null;
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ParquetMetadataPanel: React.FC<ParquetMetadataPanelProps> = ({ metadata }) => {
  if (!metadata) return null;
  const rowGroups = (metadata.rowGroups as RowGroup[] | undefined) ?? [];
  const kv = (metadata.keyValueMetadata as Record<string, string> | undefined) ?? {};
  const kvEntries = Object.entries(kv);

  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Card>
        <h4 style={{ marginTop: 0 }}>Parquet File Overview</h4>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Tag>Format v{String(metadata.version ?? 2)}</Tag>
          <Tag>Total Rows: {Number(metadata.totalRows ?? 0).toLocaleString()}</Tag>
          <Tag>Row Groups: {Number(metadata.numRowGroups ?? rowGroups.length)}</Tag>
          <Tag>File Size: {fmtBytes(Number(metadata.fileSizeBytes ?? 0))}</Tag>
          {metadata.createdBy ? <Tag minimal>Created By: {String(metadata.createdBy)}</Tag> : null}
        </div>
      </Card>

      <Card>
        <h4 style={{ marginTop: 0 }}>Row Groups &amp; Column Chunks ({rowGroups.length})</h4>
        <HTMLTable compact striped style={{ width: '100%' }}>
          <thead>
            <tr>
              <th>RG #</th>
              <th>Row Range</th>
              <th>Rows</th>
              <th>Compressed</th>
              <th>Uncompressed</th>
              <th>Ratio</th>
              <th>Codecs</th>
            </tr>
          </thead>
          <tbody>
            {rowGroups.map((rg) => {
              const codecs = Array.from(new Set(rg.columns.map((c) => c.compression))).join(', ');
              return (
                <tr key={rg.index}>
                  <td>#{rg.index}</td>
                  <td>{rg.startRow.toLocaleString()} – {rg.endRow.toLocaleString()}</td>
                  <td>{rg.numRows.toLocaleString()}</td>
                  <td>{fmtBytes(rg.compressedSize)}</td>
                  <td>{fmtBytes(rg.totalByteSize)}</td>
                  <td>{(rg.compressionRatio * 100).toFixed(1)}%</td>
                  <td><Tag minimal>{codecs || 'N/A'}</Tag></td>
                </tr>
              );
            })}
          </tbody>
        </HTMLTable>
      </Card>

      {kvEntries.length > 0 && (
        <Card>
          <h4 style={{ marginTop: 0 }}>File Key-Value Metadata ({kvEntries.length})</h4>
          <HTMLTable compact striped style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Key</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {kvEntries.map(([k, v]) => (
                <tr key={k}>
                  <td><code>{k}</code></td>
                  <td style={{ maxWidth: 640, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v}>
                    {v.length > 180 ? `${v.slice(0, 180)}…` : v}
                  </td>
                </tr>
              ))}
            </tbody>
          </HTMLTable>
        </Card>
      )}
    </div>
  );
};
