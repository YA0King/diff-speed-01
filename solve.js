// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// It answers exactly as makefun-diff 1.0.0's diffPatch on every input:
//   * a text is split after every "\n" (a "\r" is part of its line); a last
//     line with no "\n" is a line too; two lines are equal only when they
//     are the same code units, newline or its absence included;
//   * the common prefix of lines is kept, then the common suffix of the
//     lines left;
//   * between them, Myers's greedy search from the first lines, which
//     keeps on each diagonal the path reaching furthest into the old text
//     and, when a deletion and an insertion reach the same point, takes
//     the deletion's (jsdiff takes the insertion's), never moves past
//     either text's end, prunes no edge diagonal, and follows every run
//     of lines equal in both as far as it goes; the first path to reach
//     both ends is the script;
//   * the patch: "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
//     then per hunk "@ os ol ns nl" and one line per line it covers,
//     "= " kept, "- " deleted, "+ " inserted; each run of changes lists
//     its deletions before its insertions and shows up to 3 kept lines
//     before and after it; two runs at most 6 kept lines apart share a
//     hunk; a line that ends its text with no newline is written with one
//     and followed by a line "%"; identical texts are the first line alone.
//
// How it is faster than the reference: lines are interned once to
// integer ids (shared by both texts), so every line comparison in the
// search is one integer compare; the Myers search is the classic
// V-array (one typed array per depth, the trace kept for a backtrack)
// instead of per-step path objects and per-step component lists, so no
// object is built while searching; and the patch is assembled by pushing
// fragments into an array and one join, instead of one template string
// per written line.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
/** Kept lines shown before and after a run of changes. */
const CONTEXT = 3;

/**
 * Split `text` into lines (each with its "\n", the last one without when
 * the text does not end in one) and intern each distinct line to an id
 * shared with the other text, so equal lines get equal ids. Returns
 * { lines, ids, nl, n }: lines[i] is the line's string, ids[i] its id,
 * nl[i] is 1 when the line ends in "\n" and 0 otherwise, n the number
 * of lines.
 *
 * Lines are slices of the text (views, no copying) and the ids are what
 * the search compares: comparing the strings themselves in the snake
 * costs far more than the hash table, because every comparison of two
 * non-internalized strings has to read both through. The lines are cut
 * with slice, not built with `part + "\n"`, so no lazy concatenation is
 * created.
 */
function tokenize(text, map) {
  const lines = [];
  const nl = [];
  const ids = [];
  let start = 0;
  for (;;) {
    const idx = text.indexOf('\n', start);
    if (idx === -1) {
      if (start < text.length) {
        const line = text.slice(start);
        lines.push(line);
        nl.push(0);
        let id = map.get(line);
        if (id === undefined) {
          id = map.size;
          map.set(line, id);
        }
        ids.push(id);
      }
      break;
    }
    const line = text.slice(start, idx + 1);
    lines.push(line);
    nl.push(1);
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids.push(id);
    start = idx + 1;
  }
  return { lines, ids: Int32Array.from(ids), nl: Uint8Array.from(nl), n: lines.length };
}

/**
 * The Myers greedy search on the line arrays `a` (length N) and `b`
 * (length M). Returns the edit runs [{ kind, count }] with kind KEEP,
 * DELETE or INSERT, in order. The search keeps, for each depth d and each
 * diagonal k, the furthest x reached (rows[d][(k + d) / 2]); when a
 * deletion and an insertion reach the same point the deletion wins; a
 * run of equal lines is always followed to its end (the snake). The
 * trace is kept and the first path to reach both ends is recovered by
 * walking it backwards, which gives the same script the reference's
 * stored path objects give.
 */
function myersRuns(a, b, N, M) {
  const rows = [];
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[x] === b[y]) {
    x++;
    y++;
  }
  const row0 = new Int32Array(1);
  row0[0] = x;
  rows.push(row0);
  if (x >= N && y >= M) return x > 0 ? [{ kind: KEEP, count: x }] : [];

  let D = -1;
  let kEnd = 0;
  let prev = row0;
  for (let d = 1; d <= N + M; d++) {
    // Depth d holds the d + 1 diagonals k = -d, -d + 2, ..., d, at the
    // compressed index (k + d) / 2.
    const cur = new Int32Array(d + 1).fill(-1);
    let done = false;
    // Diagonal k = -d has only the insertion from prev[0]; k = d only the
    // deletion from prev[d - 1]; every diagonal in between has both, at
    // prev[ki - 1] (deletion) and prev[ki] (insertion), where ki = (k + d) / 2.
    // A step's move, then the snake, then the furthest x is stored.
    let xx;
    let yy;
    // ki = 0, k = -d: insertion only.
    {
      const xInsPrev = prev[0];
      if (xInsPrev >= 0 && xInsPrev + d - 1 < M) {
        xx = xInsPrev;
        yy = xx + d;
        while (xx < N && yy < M && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        cur[0] = xx;
        if (xx >= N && yy >= M) {
          D = d;
          kEnd = -d;
          done = true;
        }
      }
    }
    if (!done) {
      for (let ki = 1; ki < d; ki++) {
        const k = ki * 2 - d;
        const xDelPrev = prev[ki - 1];
        const xInsPrev = prev[ki];
        let delX = -1;
        let insX = -1;
        if (xDelPrev >= 0 && xDelPrev < N) delX = xDelPrev + 1;
        if (xInsPrev >= 0 && xInsPrev - (k + 1) < M) insX = xInsPrev;
        if (delX < 0 && insX < 0) continue;
        // A deletion and an insertion reaching the same point: the deletion wins.
        xx = delX >= insX ? delX : insX;
        yy = xx - k;
        while (xx < N && yy < M && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        cur[ki] = xx;
        if (xx >= N && yy >= M) {
          D = d;
          kEnd = k;
          done = true;
          break;
        }
      }
    }
    if (!done) {
      // ki = d, k = d: deletion only.
      const xDelPrev = prev[d - 1];
      if (xDelPrev >= 0 && xDelPrev < N) {
        xx = xDelPrev + 1;
        yy = xx - d;
        while (xx < N && yy < M && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        cur[d] = xx;
        if (xx >= N && yy >= M) {
          D = d;
          kEnd = d;
          done = true;
        }
      }
    }
    rows.push(cur);
    if (done) break;
    prev = cur;
  }
  if (D < 0) throw new Error('makefun-diff: the greedy search found no path');

  // Walk the trace backwards from (N, M) on diagonal kEnd at depth D.
  // Each step re-derives, from the stored row below, the move the
  // forward pass took (deletion on a tie) and the snake that followed it.
  const rev = [];
  let cx = N;
  let ck = kEnd;
  for (let d = D; d >= 1; d--) {
    const pr = rows[d - 1];
    const iDel = (ck + d - 2) >> 1;
    const iIns = (ck + d) >> 1;
    const xDelPrev = iDel >= 0 && iDel < pr.length ? pr[iDel] : -1;
    const xInsPrev = iIns >= 0 && iIns < pr.length ? pr[iIns] : -1;
    let delX = -1;
    let insX = -1;
    if (xDelPrev >= 0 && xDelPrev < N) delX = xDelPrev + 1;
    if (xInsPrev >= 0 && xInsPrev - (ck + 1) < M) insX = xInsPrev;
    if (delX < 0 && insX < 0) throw new Error('makefun-diff: the trace broke');
    if (delX >= insX) {
      const px = xDelPrev;
      const snake = cx - (px + 1);
      if (snake > 0) rev.push({ kind: KEEP, count: snake });
      rev.push({ kind: DELETE, count: 1 });
      cx = px;
      ck = ck - 1;
    } else {
      const px = xInsPrev;
      const snake = cx - px;
      if (snake > 0) rev.push({ kind: KEEP, count: snake });
      rev.push({ kind: INSERT, count: 1 });
      cx = px;
      ck = ck + 1;
    }
  }
  if (cx > 0) rev.push({ kind: KEEP, count: cx });

  // Reverse and merge adjacent runs of the same kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun.kind === r.kind) lastRun.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** Write one covered line: the operator, the line, and "%" after a line with no "\n". */
function pushLine(out, op, lines, nl, idx) {
  out.push(op, lines[idx]);
  if (nl[idx] === 0) out.push('\n%\n');
}

export function run(input) {
  if (
    input === null ||
    typeof input !== 'object' ||
    typeof input.old !== 'string' ||
    typeof input.new !== 'string'
  ) {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }

  const map = new Map();
  const A = tokenize(input.old, map);
  const B = tokenize(input.new, map);
  const a = A.lines;
  const b = B.lines;
  const aIds = A.ids;
  const bIds = B.ids;
  const n = A.n;
  const m = B.n;

  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    aIds[n - 1 - suffix] === bIds[m - 1 - suffix]
  ) {
    suffix++;
  }

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(
    ...myersRuns(
      aIds.subarray(prefix, n - suffix),
      bIds.subarray(prefix, m - suffix),
      n - prefix - suffix,
      m - prefix - suffix,
    ),
  );
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [
    `makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`,
  ];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine(out, '=', a, A.nl, at);
      for (let i = 0; i < c.dels; i++) pushLine(out, '-', a, A.nl, c.o + i);
      for (let i = 0; i < c.ins; i++) pushLine(out, '+', b, B.nl, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', a, A.nl, at);
  }
  return out.join('');
}
