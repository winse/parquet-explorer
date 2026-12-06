# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-06

### Added

- **Full Copy / Paste / Cut / Undo / Redo**:
  - Bidirectional Extension Host clipboard RPC (`clipboard.write` / `clipboard.read`) for reliable OS clipboard access inside VS Code Webviews.
  - 50-step Undo/Redo history stack (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`, topbar `↶ / ↷` buttons) tracking sorts, filters, search/expression commits, column pins, and staged cell edits.
  - Multi-cell RFC 4180 TSV paste and Cut/Clear-to-`NULL` in Staging Edit Mode, merged automatically during streaming CSV/JSON/JSONL export.
- **Inline Cell Editor**:
  - Double-click or press `F2` on cells to edit inline with schema-aware validation, `Tab`/`Shift+Tab` and `Enter`/`Shift+Enter` navigation, `Ctrl/Cmd+Backspace` for `NULL`, and body right-click context menu.
- **Global Custom Host-RPC Context Menus**:
  - Custom right-click menus (`Undo`, `Redo`, `Cut`, `Copy`, `Paste`, `Select All`) for search, expression filter, inline cell editor, and text selections alongside table cell menus.

### Fixed

- Preserved native Chromium `<input>` / `<textarea>` Undo/Redo stack on paste/cut via `document.execCommand`, and captured `Ctrl/Cmd+Z/Y` inside inputs so VS Code's outer keybinding forwarder does not swallow them.
- Separated input editing Undo/Redo from Explorer-level Undo/Redo (committing to Explorer history on `Enter`/blur).
- Synchronously initialized the Webview RPC client so first-render clipboard commands always use Host RPC.

## [1.0.0] - 2026-12-04

### Added

- Minimalist Studio Workbench UI redesign with English / 中文 i18n, Metadata view mode, Expression Filter, Column Profile histograms, and single-row pagination.
- Streaming Row Group engine with configurable LRU memory budget (`parquet-explr.memoryBudgetMB`), page size (`parquet-explr.pageSize`), and statistics-based Row Group pruning.
- Unified development scripts (`setup`, `setup:link`, `compile:prod`, `test:unit`, `pkg`).

## [0.5.1] - 2026-03-06

### Added

- Preview panel preference settings (open state, height)
- View mode preference (both/split/records)
- User-configurable default view mode via settings

### Changed

- Improved type safety in MessageHandlerContext with proper vscode types

## [0.5.0] - 2026-03-01

### Changed

- Migrated Parquet webview UI to shared `data-viewer` component library (aligned with `avro-explorer`)
- Updated build pipeline to compile shared `data-viewer` before extension bundling
- Synced webview package metadata and dependency usage for shared UI integration

### Documentation

- Updated README architecture and development sections to reflect shared `data-viewer` usage
- Removed outdated webview structure descriptions from README

## [0.2.1] - 2026-02-26

### Added

- Timestamp formatting with customizable format string in settings
- Support for multiple timestamp units (nanoseconds, microseconds, milliseconds, seconds)
- Improved timestamp type detection for Arrow/Parquet data types

### Changed

- Default timestamp format: `YYYY-MM-DD HH:mm:ss.SSS`
- Users can configure format via `parquet-explr.timestampFormat` setting

### Fixed

- Timestamp fields now display formatted datetime strings instead of raw numeric values
- Better handling of various timestamp representations from parquet-wasm

## [0.2.0] - 2025-02-11

### Changed

- ZSTD compression support via parquet-wasm
- Optimized display for narrow containers

### Fixed

- Packaging issue with parquet-wasm binary not being included in VSIX
- Automatic copy of parquet_wasm_bg.wasm to dist folder during build

## [0.1.2]

### Added

- Initial release with basic parquet viewing capabilities
- Interactive data table with pagination
- Schema display panel
- CSV and JSON export functionality
- Theme support (light/dark mode)
