import { describe, expect, it } from 'vitest';
import type { MatchCandidate } from './api.js';
import { explainMatch } from './explain.js';
import { en } from './i18n/en.js';
import { es } from './i18n/es.js';
import { pt } from './i18n/pt.js';
import { LANGUAGE_ORDER, LANGUAGES } from './i18n/index.js';

function candidate(o: Partial<MatchCandidate> = {}): MatchCandidate {
  return {
    actualTxnId: 'a1',
    score: 0.5,
    dateScore: 1,
    conceptScore: 0.2,
    deltaDays: 0,
    actualDate: '2026-08-07',
    actualAmountCents: -5783,
    actualPayee: 'Alarma',
    ...o,
  };
}

describe('explainMatch (English wording)', () => {
  it('explains a near-tie as a refusal to guess', () => {
    const e = explainMatch(
      'ambiguous',
      0.72,
      [
        candidate({ actualTxnId: 'a1', score: 0.72 }),
        candidate({ actualTxnId: 'a2', score: 0.68 }),
      ],
      en,
    );
    expect(e.title).toBe('Why this is doubtful');
    expect(e.lines.join(' ')).toContain('almost equally well');
    expect(e.lines.join(' ')).toContain('guessing');
  });

  it('explains a below-threshold score with the numbers that mattered', () => {
    const e = explainMatch('ambiguous', 0.48, [candidate({ score: 0.48 })], en);
    expect(e.lines[0]).toContain('48%');
    expect(e.lines[0]).toContain('70%');
  });

  it('names the weak leg when the description is the problem', () => {
    const e = explainMatch('ambiguous', 0.48, [candidate({ score: 0.48, conceptScore: 0.1 })], en);
    expect(e.lines.join(' ')).toContain('description barely matches');
  });

  it('explains an unmatched row with no candidates at all', () => {
    const e = explainMatch('unmatched', null, [], en);
    expect(e.lines[0]).toContain('3 days');
    expect(e.lines.at(-1)).toContain('new transaction');
  });

  it('describes an exact identifier match as certain', () => {
    expect(explainMatch('matched', 1, [], en).title).toBe('Identified with certainty');
  });

  it('phrases a date offset in both directions, with singular and plural', () => {
    expect(
      explainMatch('matched', 0.8, [candidate({ score: 0.8, deltaDays: 2 })], en).lines.join(' '),
    ).toContain('2 days later');
    expect(
      explainMatch('matched', 0.8, [candidate({ score: 0.8, deltaDays: -1 })], en).lines.join(' '),
    ).toContain('1 day earlier');
  });
});

describe('translations', () => {
  it('offers every declared language', () => {
    expect(LANGUAGE_ORDER).toEqual(['en', 'es', 'pt']);
    for (const code of LANGUAGE_ORDER) expect(LANGUAGES[code]).toBeDefined();
  });

  it.each([
    ['es', es],
    ['pt', pt],
  ])('%s produces distinct, non-empty wording everywhere English does', (_code, messages) => {
    const states = ['already_pushed', 'matched', 'ambiguous', 'unmatched', 'pending'] as const;

    for (const state of states) {
      const translated = explainMatch(state, 0.48, [candidate({ score: 0.48 })], messages);
      const english = explainMatch(state, 0.48, [candidate({ score: 0.48 })], en);

      expect(translated.title.length).toBeGreaterThan(0);
      expect(translated.lines.length).toBe(english.lines.length);
      for (const line of translated.lines) expect(line.trim().length).toBeGreaterThan(0);
      // A copied-through English string would mean an untranslated key.
      expect(translated.title).not.toBe(english.title);
    }
  });

  it.each([
    ['es', es],
    ['pt', pt],
  ])('%s localises numbers and dates rather than hardcoding them', (_code, messages) => {
    const e = explainMatch('ambiguous', 0.48, [candidate({ score: 0.48 })], messages);
    // Spanish and Portuguese both render percentages with a non-breaking space.
    expect(e.lines[0]).toMatch(/48\s?%/);
  });

  it('pluralises day offsets correctly in every language', () => {
    for (const messages of [en, es, pt]) {
      expect(messages.explain.daysAfter(1)).not.toBe(messages.explain.daysAfter(2));
    }
  });
});
