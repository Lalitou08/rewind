import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const REWIND_DIR = '.rewind';
export const OBJECTS_DIR = 'objects';
export const SNAPSHOTS_FILE = 'snapshots.json';
export const CONFIG_FILE = 'config.json';

export const DEFAULT_CONFIG = {
  maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB
  defaultKeep: 100,
  ignoreDirs: [
    '.git',
    '.rewind',
    'node_modules',
    'dist',
    'build',
    '.next',
    '.nuxt',
    '.venv',
    'venv',
    '__pycache__',
    'target',
    '.cache',
    'coverage',
    '.turbo',
    '.svelte-kit',
  ],
  ignoreFiles: ['.DS_Store', 'Thumbs.db'],
};

export function getPaths(rootDir) {
  const base = path.join(rootDir, REWIND_DIR);
  return {
    base,
    objects: path.join(base, OBJECTS_DIR),
    snapshots: path.join(base, SNAPSHOTS_FILE),
    config: path.join(base, CONFIG_FILE),
  };
}

export function ensureInitialized(rootDir) {
  const p = getPaths(rootDir);
  const created = !fs.existsSync(p.base);
  if (!fs.existsSync(p.objects)) fs.mkdirSync(p.objects, { recursive: true });
  if (!fs.existsSync(p.snapshots)) {
    fs.writeFileSync(p.snapshots, '[]\n', 'utf8');
  }
  if (!fs.existsSync(p.config)) {
    fs.writeFileSync(p.config, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', 'utf8');
  }
  return { created, paths: p };
}

export function isInitialized(rootDir) {
  return fs.existsSync(getPaths(rootDir).snapshots);
}

export function loadConfig(rootDir) {
  const p = getPaths(rootDir);
  if (!fs.existsSync(p.config)) return { ...DEFAULT_CONFIG };
  try {
    const raw = JSON.parse(fs.readFileSync(p.config, 'utf8'));
    return {
      ...DEFAULT_CONFIG,
      ...raw,
      ignoreDirs: Array.isArray(raw.ignoreDirs) ? raw.ignoreDirs : DEFAULT_CONFIG.ignoreDirs,
      ignoreFiles: Array.isArray(raw.ignoreFiles) ? raw.ignoreFiles : DEFAULT_CONFIG.ignoreFiles,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function loadSnapshots(rootDir) {
  const p = getPaths(rootDir);
  if (!fs.existsSync(p.snapshots)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(p.snapshots, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function saveSnapshots(rootDir, snapshots) {
  const p = getPaths(rootDir);
  const tmp = `${p.snapshots}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snapshots, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, p.snapshots);
}

export function hashBuffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function writeObject(rootDir, buf) {
  const hash = hashBuffer(buf);
  const objDir = path.join(getPaths(rootDir).objects, hash.slice(0, 2));
  const objPath = path.join(objDir, hash.slice(2));
  if (!fs.existsSync(objPath)) {
    fs.mkdirSync(objDir, { recursive: true });
    fs.writeFileSync(objPath, buf);
  }
  return hash;
}

export function readObject(rootDir, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    throw new Error(`Invalid object hash: ${hash}`);
  }
  const objPath = path.join(getPaths(rootDir).objects, hash.slice(0, 2), hash.slice(2));
  if (!fs.existsSync(objPath)) {
    throw new Error(`Missing blob object for hash ${hash}`);
  }
  return fs.readFileSync(objPath);
}

export function addToGitignore(rootDir) {
  const gitignorePath = path.join(rootDir, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(gitignorePath, `${REWIND_DIR}/\n`, 'utf8');
    return true;
  }
  const content = fs.readFileSync(gitignorePath, 'utf8');
  const lines = content.split(/\r?\n/).map((l) => l.trim());
  if (lines.includes(REWIND_DIR) || lines.includes(`${REWIND_DIR}/`)) {
    return false;
  }
  const suffix = content.endsWith('\n') || content.length === 0 ? '' : '\n';
  fs.writeFileSync(gitignorePath, `${content}${suffix}${REWIND_DIR}/\n`, 'utf8');
  return true;
}

export function getStoreStats(rootDir) {
  const p = getPaths(rootDir);
  let objectCount = 0;
  let totalBytes = 0;

  if (fs.existsSync(p.objects)) {
    for (const prefix of fs.readdirSync(p.objects)) {
      const sub = path.join(p.objects, prefix);
      let subStat;
      try {
        subStat = fs.statSync(sub);
      } catch {
        continue;
      }
      if (!subStat.isDirectory()) continue;
      for (const file of fs.readdirSync(sub)) {
        const full = path.join(sub, file);
        try {
          const st = fs.statSync(full);
          if (st.isFile()) {
            objectCount += 1;
            totalBytes += st.size;
          }
        } catch {
          // ignore
        }
      }
    }
  }

  return { objectCount, totalBytes };
}

export function garbageCollect(rootDir, snapshots) {
  const p = getPaths(rootDir);
  const referenced = new Set();
  for (const snap of snapshots) {
    if (!snap || typeof snap.files !== 'object') continue;
    for (const hash of Object.values(snap.files)) {
      referenced.add(hash);
    }
  }

  let removed = 0;
  let freedBytes = 0;

  if (!fs.existsSync(p.objects)) return { removed, freedBytes };

  for (const prefix of fs.readdirSync(p.objects)) {
    const sub = path.join(p.objects, prefix);
    try {
      if (!fs.statSync(sub).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const file of fs.readdirSync(sub)) {
      const fullHash = prefix + file;
      if (!referenced.has(fullHash)) {
        const fullPath = path.join(sub, file);
        try {
          freedBytes += fs.statSync(fullPath).size;
          fs.unlinkSync(fullPath);
          removed += 1;
        } catch {
          // ignore
        }
      }
    }
    try {
      if (fs.readdirSync(sub).length === 0) fs.rmdirSync(sub);
    } catch {
      // ignore
    }
  }

  return { removed, freedBytes };
}
