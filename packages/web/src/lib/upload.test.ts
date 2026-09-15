import { describe, expect, it } from 'vitest';
import type { UploadOutcome } from './api.js';
import { LANGUAGE_ORDER, LANGUAGES } from './i18n/index.js';
import { en } from './i18n/en.js';
import { uploadFeedback } from './upload.js';

function outcome(o: Partial<UploadOutcome> = {}): UploadOutcome {
  return {
    filename: 'movimientos-3.xls',
    fileId: 1,
    duplicate: false,
    status: 'matched',
    rowCount: 42,
    previousFilename: null,
    previousUploadedAt: null,
    error: null,
    ...o,
  };
}

describe('uploadFeedback', () => {
  it('says how much was read when a file lands', () => {
    const [tone, message] = uploadFeedback(outcome(), en);

    expect(tone).toBe('success');
    expect(message).toContain('42');
    expect(message).toContain('movimientos-3.xls');
  });

  it('names the file the same bytes were already imported as', () => {
    // The usual shape of a second copy: same export, different name.
    const [tone, message] = uploadFeedback(
      outcome({
        filename: 'movimientos-3 (1).xls',
        duplicate: true,
        previousFilename: 'movimientos-3.xls',
      }),
      en,
    );

    expect(tone).toBe('success');
    expect(message).toContain('movimientos-3.xls');
    expect(message).toContain('Nothing changed');
  });

  it('does not say "the same file as" when the name is the same', () => {
    const [, message] = uploadFeedback(
      outcome({ duplicate: true, previousFilename: 'movimientos-3.xls' }),
      en,
    );

    expect(message).toBe('movimientos-3.xls was already imported. Nothing changed.');
  });

  it('keeps a failure on screen', () => {
    // 'danger' is what stops the toast auto-dismissing, so this is the assertion
    // that a file nobody could read cannot scroll away unread.
    expect(uploadFeedback(outcome({ status: 'parse_failed' }), en)[0]).toBe('danger');
    expect(uploadFeedback(outcome({ fileId: null, error: 'disk full' }), en)[0]).toBe('danger');
  });

  it('says a file still needs an account rather than calling it done', () => {
    const [, message] = uploadFeedback(outcome({ status: 'needs_account' }), en);
    expect(message).not.toBe(uploadFeedback(outcome(), en)[1]);
  });

  it('has wording in every language for every outcome', () => {
    for (const code of LANGUAGE_ORDER) {
      const t = LANGUAGES[code];
      for (const sample of [
        outcome(),
        outcome({ duplicate: true, previousFilename: 'other.xls' }),
        outcome({ status: 'needs_account' }),
        outcome({ status: 'parse_failed' }),
        outcome({ fileId: null, error: 'boom' }),
      ]) {
        const [, message] = uploadFeedback(sample, t);
        expect(
          message.length,
          `${code} said nothing about ${sample.status ?? 'an error'}`,
        ).toBeGreaterThan(0);
      }
    }
  });
});
