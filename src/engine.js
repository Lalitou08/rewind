import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { diffLines, isProbablyBinary } from './diff.js';
import { scanWorkspace } from './scanner.js';
import {
  addToGitignore,
  ensureInitialized,
  garbageCollect,
  getStoreStats,
  hashBuffer,
  loadSnapshots,
  readObject,
  saveSnapshots,
  writeObject,
} from './store.js';

export const VALID_AGENTS = ['claude-code', 'codex', 'cursor', 'gemini-cli', 'manual'];

export function normalizeAgent(agent) {
  if (!agent) return 'manual';
  const low = String(agent).toLowerCase().trim();
  if (low === 'claude' || low === 'claude-code') return 'claude-code';
  if (low === 'codex' || low === 'chatgpt' || low === 'openai') return 'codex';
  if (low === 'cursor') return 'cursor';
  if (low === 'gemini' || low === 'gemini-cli') return 'gemini-cli';
  return 'manual';
}

function makeId(existingIds) {
  let id;
  do {
    id = randomBytes(4).toString('hex');
  } while (existingIds.has(id));
  return id;
}

function normalizeRel(rel) {
  return String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
}

function safeResolveWithinRoot(rootDir, relPath) {
  const resolvedRoot = path.resolve(rootDir);
  const full = path.resolve(resolvedRoot, relPath);
  if (full !== resolvedRoot && !full.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Unsafe path outside project root: ${relPath}`);
  }
  return full;
}

function computeChanges(prevFiles = {}, nextFiles = {}) {
  const added = [];
  const modified = [];
  const deleted = [];

  for (const [file, hash] of Object.entries(nextFiles)) {
    if (!(file in prevFiles)) added.push(file);
    else if (prevFiles[file] !== hash) modified.push(file);
  }
  for (const file of Object.keys(prevFiles)) {
    if (!(file in nextFiles)) deleted.push(file);
  }

  added.sort();
  modified.sort();
  deleted.sort();

  return { added, modified, deleted };
}

function resolveSnapshot(snapshots, ref) {
  if (!ref) throw new Error('Snapshot ID is required.');
  if (ref === 'latest' || ref === 'last' || ref === '@') {
    if (snapshots.length === 0) throw new Error('No snapshots found yet.');
    return snapshots[snapshots.length - 1];
  }
  const exact = snapshots.find((s) => s.id === ref);
  if (exact) return exact;

  const prefixMatches = snapshots.filter((s) => s.id.startsWith(ref));
  if (prefixMatches.length === 1) return prefixMatches[0];
  if (prefixMatches.length > 1) {
    throw new Error(`Ambiguous snapshot prefix "${ref}". Use more characters.`);
  }
  throw new Error(`Snapshot "${ref}" not found.`);
}

export function init(rootDir = process.cwd()) {
  const { created } = ensureInitialized(rootDir);
  const gitignoreUpdated = addToGitignore(rootDir);
  return { initialized: true, created, gitignoreUpdated };
}

export function save(rootDir = process.cwd(), label = 'manual snapshot', options = {}) {
  ensureInitialized(rootDir);
  const snapshots = loadSnapshots(rootDir);
  const scanned = scanWorkspace(rootDir);
  const files = {};

  for (const item of scanned) {
    const buf = fs.readFileSync(item.fullPath);
    files[item.relPath] = writeObject(rootDir, buf);
  }

  const prev = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const changes = computeChanges(prev ? prev.files : {}, files);

  const hasChanges =
    !prev ||
    changes.added.length > 0 ||
    changes.modified.length > 0 ||
    changes.deleted.length > 0;

  if (!hasChanges && !options.force) {
    return {
      skipped: true,
      snapshot: prev,
      reason: 'No changes since last snapshot.',
    };
  }

  const id = makeId(new Set(snapshots.map((s) => s.id)));
  const snapshot = {
    id,
    timestamp: new Date().toISOString(),
    label: String(label || '').trim() || 'manual snapshot',
    agent: normalizeAgent(options.agent),
    fileCount: Object.keys(files).length,
    summary: {
      added: changes.added.length,
      modified: changes.modified.length,
      deleted: changes.deleted.length,
    },
    files,
  };

  snapshots.push(snapshot);
  saveSnapshots(rootDir, snapshots);

  return { skipped: false, snapshot, changes };
}

export function list(rootDir = process.cwd(), limit = 200) {
  ensureInitialized(rootDir);
  const snapshots = loadSnapshots(rootDir);
  const sliced = snapshots.slice(-Math.max(1, limit)).reverse();
  return sliced.map(({ files, ...meta }) => ({
    ...meta,
    agent: normalizeAgent(meta.agent),
  }));
}

export function diff(rootDir = process.cwd(), ref = 'latest', targetFile = null) {
  ensureInitialized(rootDir);
  const snapshots = loadSnapshots(rootDir);
  const snap = resolveSnapshot(snapshots, ref);

  const scanned = scanWorkspace(rootDir);
  const currentFiles = {};
  for (const item of scanned) {
    currentFiles[item.relPath] = hashBuffer(fs.readFileSync(item.fullPath));
  }

  const filterPath = targetFile ? normalizeRel(targetFile) : null;
  const allPaths = new Set([...Object.keys(snap.files), ...Object.keys(currentFiles)]);
  const entries = [];

  for (const rel of [...allPaths].sort()) {
    if (filterPath && rel !== filterPath) continue;
    const oldHash = snap.files[rel];
    const newHash = currentFiles[rel];
    if (oldHash === newHash) continue;

    if (!oldHash && newHash) {
      entries.push({ path: rel, status: 'added', lines: [] });
    } else if (oldHash && !newHash) {
      entries.push({ path: rel, status: 'deleted', lines: [] });
    } else {
      const oldBuf = readObject(rootDir, oldHash);
      const newFull = safeResolveWithinRoot(rootDir, rel);
      const newBuf = fs.readFileSync(newFull);
      const lines =
        isProbablyBinary(oldBuf) || isProbablyBinary(newBuf)
          ? ['  [binary file changed]']
          : diffLines(oldBuf.toString('utf8'), newBuf.toString('utf8'));
      entries.push({ path: rel, status: 'modified', lines });
    }
  }

  return {
    snapshot: {
      id: snap.id,
      timestamp: snap.timestamp,
      label: snap.label,
      agent: normalizeAgent(snap.agent),
      fileCount: snap.fileCount,
    },
    entries,
  };
}

export function restore(rootDir = process.cwd(), ref, options = {}) {
  ensureInitialized(rootDir);
  const snapshots = loadSnapshots(rootDir);
  const snap = resolveSnapshot(snapshots, ref);
  const filterPath = options.file ? normalizeRel(options.file) : null;
  const dryRun = Boolean(options.dryRun);
  const keepExtra = Boolean(options.keepExtra);

  const scanned = scanWorkspace(rootDir);
  const currentFiles = {};
  for (const item of scanned) {
    currentFiles[item.relPath] = hashBuffer(fs.readFileSync(item.fullPath));
  }

  const toRestore = [];
  const toDelete = [];

  if (filterPath) {
    safeResolveWithinRoot(rootDir, filterPath);
    if (!(filterPath in snap.files)) {
      throw new Error(`File "${filterPath}" does not exist in snapshot ${snap.id}.`);
    }
    if (currentFiles[filterPath] !== snap.files[filterPath]) {
      toRestore.push(filterPath);
    }
  } else {
    for (const [rel, hash] of Object.entries(snap.files)) {
      safeResolveWithinRoot(rootDir, rel);
      if (currentFiles[rel] !== hash) {
        toRestore.push(rel);
      }
    }
    if (!keepExtra) {
      for (const rel of Object.keys(currentFiles)) {
        safeResolveWithinRoot(rootDir, rel);
        if (!(rel in snap.files)) {
          toDelete.push(rel);
        }
      }
    }
  }

  toRestore.sort();
  toDelete.sort();

  let backupSnapshot = null;
  if (!dryRun && (toRestore.length > 0 || toDelete.length > 0)) {
    const backupLabel = filterPath
      ? `auto-backup before restoring ${filterPath} from ${snap.id}`
      : `auto-backup before restoring ${snap.id}`;
    const backupResult = save(rootDir, backupLabel, { force: true, agent: 'manual' });
    backupSnapshot = backupResult.snapshot;

    for (const rel of toRestore) {
      const fullPath = safeResolveWithinRoot(rootDir, rel);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, readObject(rootDir, snap.files[rel]));
    }

    for (const rel of toDelete) {
      const fullPath = safeResolveWithinRoot(rootDir, rel);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        pruneEmptyParentDirs(rootDir, path.dirname(fullPath));
      }
    }
  }

  return {
    snapshot: { id: snap.id, timestamp: snap.timestamp, label: snap.label, agent: normalizeAgent(snap.agent) },
    dryRun,
    restored: toRestore,
    deleted: toDelete,
    backupId: backupSnapshot ? backupSnapshot.id : null,
  };
}

function pruneEmptyParentDirs(rootDir, dir) {
  let current = dir;
  const resolvedRoot = path.resolve(rootDir);
  while (path.resolve(current) !== resolvedRoot && path.resolve(current).startsWith(resolvedRoot + path.sep)) {
    try {
      if (fs.readdirSync(current).length === 0) {
        fs.rmdirSync(current);
        current = path.dirname(current);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

export function prune(rootDir = process.cwd(), keep = 100) {
  ensureInitialized(rootDir);
  const snapshots = loadSnapshots(rootDir);
  const keepCount = Math.max(1, keep);
  const removedSnapshots = Math.max(0, snapshots.length - keepCount);
  const retained = snapshots.slice(-keepCount);
  saveSnapshots(rootDir, retained);
  const gc = garbageCollect(rootDir, retained);
  return {
    removedSnapshots,
    retainedSnapshots: retained.length,
    removedObjects: gc.removed,
    freedBytes: gc.freedBytes,
  };
}

export function status(rootDir = process.cwd()) {
  ensureInitialized(rootDir);
  const snapshots = loadSnapshots(rootDir);
  const stats = getStoreStats(rootDir);
  const latest = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  let dirtyCount = 0;
  if (latest) {
    try {
      dirtyCount = diff(rootDir, latest.id).entries.length;
    } catch {
      dirtyCount = 0;
    }
  }
  return {
    snapshotCount: snapshots.length,
    objectCount: stats.objectCount,
    totalBytes: stats.totalBytes,
    dirtyCount,
    latest: latest
      ? {
          id: latest.id,
          timestamp: latest.timestamp,
          label: latest.label,
          agent: normalizeAgent(latest.agent),
          fileCount: latest.fileCount,
        }
      : null,
  };
}
