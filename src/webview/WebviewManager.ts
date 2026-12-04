import * as vscode from 'vscode';
import * as path from 'path';
import { MessageHandler } from './messageHandler';
import { MessageHandlerContext } from '../types/parquet';

export class WebviewManager {
  private panel: vscode.WebviewPanel | undefined;
  private currentFilePath: string | undefined;

  constructor(
    private context: vscode.ExtensionContext,
    private messageHandler: MessageHandler,
  ) {}

  public createOrShow(filePath: string): void {
    const fileName = path.basename(filePath);
    if (this.panel && this.currentFilePath === filePath) {
      this.panel.reveal(vscode.ViewColumn.One);
      return;
    }
    this.createPanel(filePath, fileName);
  }

  public createOrShowWithPanel(filePath: string, panel: vscode.WebviewPanel): void {
    this.panel = panel;
    this.currentFilePath = filePath;
    const fileName = path.basename(filePath);

    panel.title = fileName;
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };

    const scriptUri = panel.webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js'),
    );
    const styleUri = panel.webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.css'),
    );

    const msgContext: MessageHandlerContext = {
      panel,
      extensionUri: this.context.extensionUri,
      filePath,
      context: this.context,
    };

    panel.webview.onDidReceiveMessage(
      (message) => this.messageHandler.handle(message, msgContext),
      undefined,
      this.context.subscriptions,
    );

    panel.onDidDispose(
      () => {
        this.messageHandler.disposeEngine(filePath);
        if (this.panel === panel) {
          this.panel = undefined;
          this.currentFilePath = undefined;
        }
      },
      undefined,
      this.context.subscriptions,
    );

    panel.webview.html = this.getHtmlContent(panel.webview, scriptUri, styleUri);
  }

  private createPanel(filePath: string, fileName: string): void {
    const panel = vscode.window.createWebviewPanel(
      'parquetViewer',
      `Parquet Explorer: ${fileName}`,
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
      },
    );
    this.createOrShowWithPanel(filePath, panel);
  }

  private getHtmlContent(webview: vscode.Webview, scriptUri: vscode.Uri, styleUri: vscode.Uri): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="
    default-src 'none';
    img-src ${webview.cspSource} https: data:;
    script-src ${webview.cspSource} 'unsafe-inline';
    style-src ${webview.cspSource} 'unsafe-inline';
    connect-src https:;
    font-src ${webview.cspSource} data:;
  ">
  <link href="${styleUri}" rel="stylesheet">
  <title>Parquet Explorer</title>
</head>
<body>
  <div id="root"></div>
  <script>
    const vscode = acquireVsCodeApi();
    window.vscode = vscode;
  </script>
  <script type="module" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
