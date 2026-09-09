/**
 * Concept similarity, blended from two legs because both failure modes are
 * present in the real data:
 *
 *  - Spanish concepts are truncated (padded/cut at 32 chars), where Jaccard
 *    degrades gracefully and edit distance falls off a cliff.
 *  - Some are lossily mangled by the bank itself ('MINA P BLICA D AI', a
 *    stripped accent), where Levenshtein catches a single-character change that
 *    Jaccard sees as a whole token lost.
 */

export function tokenSetJaccard(a: string, b: string): number {
  const setA = new Set(tokens(a));
  const setB = new Set(tokens(b));
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection++;
  return intersection / (setA.size + setB.size - intersection);
}

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length]!;
}

export function similarity(a: string, b: string): number {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left === '' || right === '') return 0;

  const jaccard = tokenSetJaccard(left, right);
  const maxLen = Math.max(left.length, right.length);
  const edit = 1 - levenshtein(left, right) / maxLen;
  return 0.6 * jaccard + 0.4 * Math.max(0, edit);
}
