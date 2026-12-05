import React from 'react';
import {
  DataTable,
  DataViewerApp,
  SchemaView,
  ThemedDataViewer,
  useDataViewer,
} from '@winse/data-viewer';
import '@winse/data-viewer/styles';
import { ParquetMetadataPanel } from './MetadataPanel';

const ParquetApp: React.FC = () => {
  const data = useDataViewer('Parquet');

  return (
    <DataViewerApp
      label="Parquet"
      data={data}
      schemaPanel={
        data.schema && (
          <SchemaView
            schema={data.schema}
            enableComplexTypes={true}
            metadata={
              data.schema?.row_groups !== undefined
                ? { 'Row Groups': data.schema.row_groups }
                : undefined
            }
          />
        )
      }
      metadataPanel={<ParquetMetadataPanel metadata={data.metadata} />}
      recordsPanel={
        <DataTable
          records={data.records}
          header={data.header}
          filteredRecords={data.filteredRecords}
          schema={data.schema}
          enablePreview={true}
          mode={data.mode}
          totalMatched={data.totalMatched}
          page={data.page}
          pageSize={data.pageSize}
          sort={data.sort}
          filters={data.filters}
          search={data.search}
          expression={data.expression}
          expressionError={data.expressionError}
          pinnedCount={data.pinnedCount}
          stagingEditMode={data.stagingEditMode}
          editOverlay={data.editOverlay}
          modifiedCellCount={data.modifiedCellCount}
          rpcClient={data.rpcClient}
          onPageChange={data.setPage}
          onPageSizeChange={data.setPageSize}
          onSortChange={data.setSort}
          onColumnFilterChange={data.setColumnFilter}
          onSearchChange={data.setSearch}
          onExpressionChange={data.setExpression}
          onClearFilters={data.clearFilters}
          onPinnedCountChange={data.setPinnedCount}
          onStagingEditModeChange={data.setStagingEditMode}
          onApplyStagedPatches={data.applyStagedPatches}
          onResetStagedEdits={data.resetStagedEdits}
          onUndo={data.undo}
          onRedo={data.redo}
          onNotifyToast={data.notifyToast}
          onCopyToClipboard={data.copyToHostClipboard}
          onReadFromClipboard={data.readFromHostClipboard}
          onFetchColumnStats={data.fetchColumnStats}
          onStreamExport={data.streamExport}
        />
      }
    />
  );
};

const ThemeApp: React.FC = () => (
  <ThemedDataViewer>
    <ParquetApp />
  </ThemedDataViewer>
);

export default ThemeApp;
