# Contributing to rewind

Thanks for contributing to `rewind`!

## Setup

Requires **Node.js 18+** (zero external dependencies for the core engine, CLI, and local UI).

```bash
npm run check
npm test
```

## Good First Issues

- Add negation rules (`!file`) and nested `.gitignore` parsing in `src/scanner.js`.
- Add gzip compression for stored blobs in `src/store.js`.
- Add an optional `rewind watch` background daemon that auto-snapshots on file bursts.
- Add a lightweight MCP server exposing `rewind_save`, `rewind_diff`, and `rewind_restore`.
- Add OS code-signing documentation for the optional Electron installers in `desktop/`.

## Checklist

1. Keep the core runtime zero-dependency.
2. Add tests in `test/rewind.test.js`.
3. Confirm `npm run check && npm test` passes cleanly.
