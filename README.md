# Parquet Explorer

<div align="center">

![Parquet Explorer](images/logo.png)

A professional VS Code extension for inspecting, querying, staging edits, and exporting Apache Parquet files in a minimalist Studio Workbench.

[![Visual Studio Marketplace](https://img.shields.io/visual-studio-marketplace/v/winse.parquet-explr?label=VS%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=winse.parquet-explr)
[![Open VSX](https://img.shields.io/open-vsx/v/winse/parquet-explr?label=Open%20VSX)](https://open-vsx.org/extension/winse/parquet-explr)

![UI Preview](images/ui.png)

</div>

## Features

- **Streaming Large-File Engine**: Powered by `parquet-wasm` (with ZSTD/Snappy/GZIP support) and `apache-arrow`, featuring Row Group LRU caching (configurable memory budget), statistics-based Row Group pruning, and paginated streaming RPC.
- **Studio Workbench UI**: Split / Schema / Records / Metadata view modes, resizable panes, single-row pagination, semantic cell badges (`NULL`, booleans, binary, nested JSON), automatic light/dark VS Code theme sync, and English / 中文 UI switching.
- **Query, Filter & Profile**: Global search, safe expression filter (e.g. `age > 20 && status == "active"`), column sorting/pinning, column distribution histograms, and expandable Cell Preview panel with JSON/timestamp formatting.
- **Staging Edit Mode & Inline Cell Editor**:
  - Toggle Staging Edit Mode or double-click / press `F2` on any cell to edit inline with schema-aware validation (`NULL`, `""`, numbers, booleans, decimals, nested JSON, binary read-only guard).
  - Multi-cell RFC 4180 TSV paste, Cut/Clear to `NULL`, amber modified-cell markers, and streaming CSV / JSON / JSONL export that merges staged edits without mutating the source `.parquet` file.
- **Full Copy / Paste / Cut / Undo / Redo**:
  - Extension Host clipboard RPC (`Ctrl/Cmd+C/V/X`) and global custom right-click context menus across table cells, toolbar inputs, inline cell editors, and text selections.
  - Clean two-stage Undo/Redo: native text Undo/Redo while typing inside any input, and 50-step Explorer Undo/Redo (`Ctrl/Cmd+Z/Y` or topbar `↶ / ↷`) for committed filters, sorts, pins, and cell edits.

## Installation

### From VS Code Marketplace

1. Open VS Code and go to Extensions (`Ctrl+Shift+X`)
2. Search for `Parquet Explorer`
3. Click **Install**

### From VSIX Package

```bash
npm run pkg
code --install-extension parquet-explr-1.1.0.vsix
```

## Usage

1. **Double-click** any `.parquet` file in the Explorer sidebar
2. Or **right-click** → **Open With…** → `Parquet Explorer`
3. Or run Command Palette: `Open in Parquet Explorer`

## Settings

| Key | Default | Description |
| --- | --- | --- |
| `parquet-explr.timestampFormat` | `YYYY-MM-DD HH:mm:ss.SSS` | Timestamp display format |
| `parquet-explr.dateFormat` | `YYYY-MM-DD` | Date display format |
| `parquet-explr.pageSize` | `100` | Rows loaded per page in streaming mode (10–5000) |
| `parquet-explr.memoryBudgetMB` | `128` | Maximum LRU cache memory budget (MB) for decoded Row Groups (16–2048) |
| `parquet-explr.preference.viewMode` | `both` | Default view mode (`both`, `schema`, `records`) |
| `parquet-explr.preference.previewPanelOpen` | `false` | Whether the cell preview panel opens by default |
| `parquet-explr.preference.previewPanelHeight` | `25` | Default preview panel height in `vh` |

## Development

### Prerequisites

- Node.js 18+
- VS Code 1.78+
- npm

### Setup

```bash
git clone https://github.com/winse/data-viewer.git
git clone https://github.com/winse/parquet-explorer.git

cd data-viewer && npm install && npm run build
cd ../parquet-explorer && npm run setup
```

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run build:common` | Clean and build sibling `../data-viewer` library |
| `npm run setup` | Install dependencies and link local `../data-viewer` |
| `npm run setup:link` | Link local `../data-viewer` without reinstalling dependencies |
| `npm run compile` | Type-check and bundle extension + webview (dev) |
| `npm run compile:prod` | Type-check and minified production bundle |
| `npm run watch` | Watch TypeScript and esbuild |
| `npm run test:unit` | Run Vitest unit tests |
| `npm run pkg` | Clean, production build, and package `.vsix` |

### Architecture

- `parquet-explorer/src`: Extension Host (Node) — custom editor provider, streaming Parquet Row Group reader with LRU cache, RPC message handler (including Host clipboard & overlay-merged streaming export).
- `parquet-explorer/webview/src`: Lightweight React entry (`App.tsx` + `MetadataPanel.tsx`) consuming `@winse/data-viewer`.
- `data-viewer/src`: Shared Studio Workbench UI, editing/history engine, and RPC protocol.

## Acknowledgments

- [Apache Parquet](https://parquet.apache.org/)
- [parquet-wasm](https://github.com/kylebarron/parquet-wasm)
- [BlueprintJS](https://blueprintjs.com/)
