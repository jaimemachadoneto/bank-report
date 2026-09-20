#!/usr/bin/env tsx
/**
 * Scans for personal financial data and fails the build.
 *
 * Tracked files, *and* files that are untracked but not ignored — because those
 * are one `git add -A` away from being tracked, and by the time the gate saw
 * them the data would already be committed. That is not hypothetical: `.data/`
 * was anchored to the repo root while the dev server's cwd is packages/server,
 * so a full copy of the real Actual budget sat unignored in the tree with
 * nothing complaining.
 *
 * A grep gate catches the realistic mistake far better than discipline does.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

/** Values that are public test vectors, not anyone's data. */
const ALLOWED_IBANS = new Set(['ES9121000418450200051332']);
const ALLOWED_PANS = new Set([
  '4111111111111111', // standard test Visa
  '4012888888881881', // standard test Visa
  '5555555555554444', // standard test Mastercard
]);

/**
 * Real people, employers and counterparties that must never appear in a tracked
 * file. Bank and software vendor vocabulary is deliberately absent: 'Canal
 * Financiero' and 'IENet' are OLE metadata the layout detectors key on, so they
 * belong in fixtures.
 */
const NAME_DENYLIST = ['cimpress', 'securitas direct', 'cetelem'];

const IBAN_RE = /\bES\d{22}\b/gi;
/**
 * Grouped as it is printed, not only as a bare run: a statement writes
 * '5413 1070 2202 7778', and a gate that only sees \d{13,19} would wave the
 * realistic paste straight through. Mirrors PAN_RUN_RE in parse/identity.ts.
 */
const PAN_RUN_RE = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;

function ibanValid(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const expanded = rearranged
    .toUpperCase()
    .split('')
    .map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c))
    .join('');
  let remainder = 0;
  for (const digit of expanded) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function gitList(...args: string[]): string[] {
  return execFileSync('git', [...args, '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
}

const tracked = gitList('ls-files');
/** Exactly what `git add -A` would newly stage. */
const stageable = gitList('ls-files', '--others', '--exclude-standard');
const files = [...tracked, ...stageable];

const violations: string[] = [];

/** Big enough for any source file; past that it is data, and data is the problem. */
const MAX_SCAN_BYTES = 8 * 1024 * 1024;

for (const file of files) {
  if (file === 'tools/check-no-pii.ts') continue;

  let text: string;
  try {
    if (statSync(file).size > MAX_SCAN_BYTES) {
      // Don't try to grep a multi-megabyte blob: if something that size is
      // stageable it is already the wrong kind of file to have here.
      if (!tracked.includes(file)) {
        violations.push(`${file}  unignored file of ${statSync(file).size} bytes`);
      }
      continue;
    }
    text = readFileSync(file, 'utf8');
  } catch {
    continue; // unreadable or binary-with-invalid-utf8; nothing greppable
  }

  const lines = text.split('\n');
  lines.forEach((line, index) => {
    const where = `${file}:${index + 1}`;

    for (const match of line.matchAll(IBAN_RE)) {
      const iban = match[0].toUpperCase();
      if (ibanValid(iban) && !ALLOWED_IBANS.has(iban)) {
        violations.push(`${where}  non-allowlisted valid IBAN: ${iban}`);
      }
    }

    for (const match of line.matchAll(PAN_RUN_RE)) {
      const pan = match[0].replace(/[ -]/g, '');
      if (luhnValid(pan) && !ALLOWED_PANS.has(pan)) {
        violations.push(`${where}  non-allowlisted Luhn-valid number: ${match[0]}`);
      }
    }

    const lower = line.toLowerCase();
    for (const name of NAME_DENYLIST) {
      if (lower.includes(name)) {
        violations.push(`${where}  denylisted name: ${name}`);
      }
    }
  });
}

if (violations.length > 0) {
  console.error('check:no-pii FAILED — personal data found:\n');
  for (const v of violations) console.error(`  ${v}`);
  console.error(
    `\n${violations.length} violation(s). Real exports belong outside the repo (SAMPLE_DIR).`,
  );
  process.exit(1);
}

console.log(
  `check:no-pii OK — scanned ${tracked.length} tracked and ${stageable.length} stageable files.`,
);
