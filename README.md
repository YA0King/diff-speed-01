# diff-speed-01 — a faster drop-in for makefun-diff 1.0.0

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/YA0King/diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/YA0King/diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Built for [make.fun's "Diff two texts faster, 27 November 2026" bounty](https://make.fun/bounty/diff-speed-01-run-20261126).

`run(input)` returns exactly what makefun-diff 1.0.0's `diffPatch` returns for
the same `{ old, new }`, as one JSON string: the common prefix of lines is
kept, then the common suffix of the lines left; between them, Myers's greedy
search from the first lines (furthest into the old text on each diagonal,
deletion on a tie, no edge diagonal pruned, every run of equal lines followed
to its end); the patch lists each run of changes' deletions before its
insertions, shows up to 3 kept lines before and after it, and shares a hunk
between runs at most 6 kept lines apart.

How it is faster than the reference:

- Lines are interned once to integer ids shared by both texts, so every line
  comparison in the search is one integer compare.
- The Myers search is the classic V-array (one typed array per depth, the
  trace kept for a backtrack) instead of per-step path objects and per-step
  component lists, so no object is built while searching.
- The patch is assembled by pushing fragments into an array and one `join`,
  instead of one template string per written line.

On the kit's practice set (4 cases, ~20,000–40,000 lines each) it runs in
about a quarter of the house baseline's CPU time (~0.95–1.1 s for the set
against ~3.8 s for makefun-diff 1.0.0), verified byte-identical against the
reference on the practice set, on fresh cases drawn from the kit's own
generator, and on thousands of random edge cases.

## Files

- `solve.js` — the entry: an ES module exporting `run(input)`.
- `main.ts` — the harness driver (the house baseline's driver, kept as is):
  reads `/input/cases.json`, answers each case with `run`, writes
  `/output/answers.json`.
- `LICENSE` — MIT.

## Run it locally

```sh
MAKEFUN_INPUT_DIR=../diff-speed-01-run-20261126-kit/practice/input \
MAKEFUN_OUTPUT_DIR=/tmp/diff-out node main.ts
```
