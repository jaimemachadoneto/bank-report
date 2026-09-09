#!/usr/bin/env tsx
/**
 * Scans every *tracked* file for personal financial data and fails the build.
 * A grep gate catches the realistic mistake — someone re-adding a real export —
 * far better than discipline does.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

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
const DIGIT_RUN_RE = /\b\d{13,19}\b/g;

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

const trackedFiles = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

const violations: string[] = [];

for (const file of trackedFiles) {
  if (file === 'tools/check-no-pii.ts') continue;

  let text: string;
  try {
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

    for (const match of line.matchAll(DIGIT_RUN_RE)) {
      const pan = match[0];
      if (luhnValid(pan) && !ALLOWED_PANS.has(pan)) {
        violations.push(`${where}  non-allowlisted Luhn-valid number: ${pan}`);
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
  console.error('check:no-pii FAILED — personal data found in tracked files:\n');
  for (const v of violations) console.error(`  ${v}`);
  console.error(
    `\n${violations.length} violation(s). Real exports belong outside the repo (SAMPLE_DIR).`,
  );
  process.exit(1);
}

console.log(`check:no-pii OK — scanned ${trackedFiles.length} tracked files.`);
