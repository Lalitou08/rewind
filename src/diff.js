export function isProbablyBinary(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return true;
  }
  return false;
}

export function diffLines(oldText, newText, maxOutputLines = 120) {
  const a = oldText.split(/\r?\n/);
  const b = newText.split(/\r?\n/);

  if (a.length * b.length > 400_000) {
    return [`  [file too large for full line diff: ${a.length} -> ${b.length} lines]`];
  }

  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', line: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', line: a[i] });
      i += 1;
    } else {
      ops.push({ type: '+', line: b[j] });
      j += 1;
    }
  }
  while (i < m) ops.push({ type: '-', line: a[i++] });
  while (j < n) ops.push({ type: '+', line: b[j++] });

  const keep = new Set();
  ops.forEach((op, idx) => {
    if (op.type !== ' ') {
      for (let k = Math.max(0, idx - 1); k <= Math.min(ops.length - 1, idx + 1); k += 1) {
        keep.add(k);
      }
    }
  });

  const out = [];
  let prevIdx = -2;
  for (let idx = 0; idx < ops.length; idx += 1) {
    if (!keep.has(idx)) continue;
    if (prevIdx >= 0 && idx > prevIdx + 1) out.push('  ...');
    out.push(`${ops[idx].type} ${ops[idx].line}`);
    prevIdx = idx;
    if (out.length >= maxOutputLines) {
      out.push(`  ... (truncated at ${maxOutputLines} lines)`);
      break;
    }
  }

  return out;
}
