import * as vscode from 'vscode';
import { MessageHandlerContext } from '../types/parquet';
import { ParquetEngine } from '../core/ParquetEngine';
import { ParquetProcessor } from './ParquetProcessor';

export class MessageHandler {
  private engines = new Map<string, ParquetEngine>();

  private getOrCreateEngine(filePath: string): ParquetEngine {
    let engine = this.engines.get(filePath);
    if (!engine) {
      const config = vscode.workspace.getConfiguration('parquet-explr');
      engine = new ParquetEngine(filePath, {
        timestampFormat: config.get<string>('timestampFormat', 'YYYY-MM-DD HH:mm:ss.SSS'),
        dateFormat: config.get<string>('dateFormat', 'YYYY-MM-DD'),
        pageSize: config.get<number>('pageSize', 100),
        memoryBudgetMB: config.get<number>('memoryBudgetMB', 128),
      });
      this.engines.set(filePath, engine);
    }
    return engine;
  }

  public disposeEngine(filePath?: string): void {
    if (!filePath) return;
    const engine = this.engines.get(filePath);
    if (engine) {
      engine.dispose();
      this.engines.delete(filePath);
    }
  }

  public handle(message: any, context: MessageHandlerContext): void {
    const { type, data } = message;

    switch (type) {
      case 'rpc.request':
        this.handleRpcRequest(message, context);
        break;
      case 'rpc.cancel':
        break;
      case 'getData':
        this.handleGetData(context);
        break;
      case 'exportCSV':
        this.exportToCSV(data, context);
        break;
      case 'exportJSON':
        this.exportToJSON(data, context);
        break;
      case 'copyToClipboard':
        this.copyToClipboard(data, context);
        break;
      case 'showNotification':
        this.showNotification(message, context);
        break;
      case 'savePreviewPreference':
        this.savePreviewPreference(message);
        break;
      case 'getPreviewPreference':
        this.getPreviewPreference(context);
        break;
      case 'saveViewModePreference':
        this.saveViewModePreference(message);
        break;
      case 'getViewModePreference':
        this.getViewModePreference(context);
        break;
      default:
        break;
    }
  }

  private async handleRpcRequest(message: any, context: MessageHandlerContext): Promise<void> {
    const { requestId, method, params } = message;

    try {
      // Host clipboard bridge works even before file engine initialization
      if (method === 'clipboard.write') {
        await vscode.env.clipboard.writeText(String(params?.text ?? ''));
        context.panel.webview.postMessage({ type: 'rpc.response', requestId, result: { ok: true } });
        return;
      }
      if (method === 'clipboard.read') {
        const text = await vscode.env.clipboard.readText();
        context.panel.webview.postMessage({ type: 'rpc.response', requestId, result: { text } });
        return;
      }

      if (!context.filePath) {
        context.panel.webview.postMessage({
          type: 'rpc.response',
          requestId,
          error: { code: 'NO_FILE', message: 'No Parquet file path available.' },
        });
        return;
      }

      const engine = this.getOrCreateEngine(context.filePath);
      let result: unknown;
      switch (method) {
        case 'metadata.get':
          result = await engine.open();
          break;
        case 'rows.fetch':
          result = await engine.fetchRows(params || { offset: 0, limit: 100 });
          break;
        case 'column.stats':
          result = await engine.getColumnStats(params.column, params);
          break;
        case 'export.stream': {
          const ext = params.format === 'csv' ? 'csv' : params.format === 'jsonl' ? 'jsonl' : 'json';
          const uri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(`${context.filePath}.${ext}`),
            filters: { [ext.toUpperCase()]: [ext] },
          });
          if (!uri) {
            result = { rowCount: 0, cancelled: true };
          } else {
            const rowCount = await engine.exportToFile(
              uri.fsPath,
              params.format,
              params.scope,
              params,
              params.overlay,
            );
            vscode.window.showInformationMessage(`Exported ${rowCount.toLocaleString()} rows to ${uri.fsPath}`);
            result = { savedPath: uri.fsPath, rowCount };
          }
          break;
        }
        default:
          throw new Error(`Unsupported RPC method: ${method}`);
      }
      context.panel.webview.postMessage({ type: 'rpc.response', requestId, result });
    } catch (error: unknown) {
      context.panel.webview.postMessage({
        type: 'rpc.response',
        requestId,
        error: { code: 'HOST_ERROR', message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private savePreviewPreference(message: any): void {
    const { isOpen, height } = message;
    const config = vscode.workspace.getConfiguration('parquet-explr');
    if (isOpen !== undefined) config.update('preference.previewPanelOpen', isOpen, vscode.ConfigurationTarget.Global);
    if (height !== undefined) config.update('preference.previewPanelHeight', height, vscode.ConfigurationTarget.Global);
  }

  private getPreviewPreference(context: MessageHandlerContext): void {
    const config = vscode.workspace.getConfiguration('parquet-explr');
    context.panel.webview.postMessage({
      type: 'previewPreference',
      isOpen: config.get<boolean>('preference.previewPanelOpen', false),
      height: config.get<number>('preference.previewPanelHeight', 25),
    });
  }

  private saveViewModePreference(message: any): void {
    const { viewMode } = message;
    const config = vscode.workspace.getConfiguration('parquet-explr');
    if (viewMode !== undefined) config.update('preference.viewMode', viewMode, vscode.ConfigurationTarget.Global);
  }

  private getViewModePreference(context: MessageHandlerContext): void {
    const config = vscode.workspace.getConfiguration('parquet-explr');
    context.panel.webview.postMessage({
      type: 'viewModePreference',
      viewMode: config.get<string>('preference.viewMode', 'both'),
    });
  }

  private showNotification(message: any, _context: MessageHandlerContext): void {
    const { message: notificationMessage, level } = message;
    if (level === 'error') vscode.window.showErrorMessage(notificationMessage);
    else if (level === 'warning') vscode.window.showWarningMessage(notificationMessage);
    else vscode.window.showInformationMessage(notificationMessage);
  }

  private async handleGetData(context: MessageHandlerContext): Promise<void> {
    if (!context.filePath) {
      context.panel.webview.postMessage({ type: 'error', message: 'No file path available.' });
      return;
    }
    try {
      const engine = this.getOrCreateEngine(context.filePath);
      const meta = await engine.open();
      const firstPage = await engine.fetchRows({ offset: 0, limit: meta.pageSize ?? 100 });
      context.panel.webview.postMessage({
        type: 'data',
        schema: meta.schema,
        records: firstPage.rows,
        header: meta.header,
        total: meta.totalRows,
        metadata: meta.metadata,
      });
    } catch (error: unknown) {
      const processor = new ParquetProcessor();
      try {
        const { schema, records, metadata } = await processor.processFile(context.filePath);
        context.panel.webview.postMessage({ type: 'data', schema, records, header: metadata.columns, total: metadata.numRows });
      } catch (e) {
        context.panel.webview.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(error) });
      }
    }
  }

  private async exportToCSV(_data: any[], context: MessageHandlerContext): Promise<void> {
    if (!context.filePath) return;
    const uri = await vscode.window.showSaveDialog({ filters: { CSV: ['csv'] } });
    if (!uri) return;
    const engine = this.getOrCreateEngine(context.filePath);
    const count = await engine.exportToFile(uri.fsPath, 'csv', 'all');
    vscode.window.showInformationMessage(`Exported ${count} rows to ${uri.fsPath}`);
  }

  private async exportToJSON(_data: any[], context: MessageHandlerContext): Promise<void> {
    if (!context.filePath) return;
    const uri = await vscode.window.showSaveDialog({ filters: { JSON: ['json'] } });
    if (!uri) return;
    const engine = this.getOrCreateEngine(context.filePath);
    const count = await engine.exportToFile(uri.fsPath, 'json', 'all');
    vscode.window.showInformationMessage(`Exported ${count} rows to ${uri.fsPath}`);
  }

  private async copyToClipboard(data: string, _context: MessageHandlerContext): Promise<void> {
    await vscode.env.clipboard.writeText(String(data ?? ''));
  }
}
