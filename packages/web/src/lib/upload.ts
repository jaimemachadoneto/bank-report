import type { ToastTone } from '../components/Toasts.js';
import type { UploadOutcome } from './api.js';
import type { Messages } from './i18n/index.js';

/**
 * What one uploaded file is worth saying, and how loudly.
 *
 * Every file gets a line, including — especially — the one that changed
 * nothing. Dropping a statement that was already imported leaves the list
 * exactly as it was, which looks identical to a drop that failed; a receipt is
 * the only thing that tells those two apart.
 *
 * A failure is 'danger' so it stays on screen until it is read. Everything else
 * clears itself: it is a confirmation, not a demand.
 */
export function uploadFeedback(outcome: UploadOutcome, t: Messages): [ToastTone, string] {
  if (outcome.error !== null) return ['danger', t.upload.failed(outcome.filename, outcome.error)];
  if (outcome.status === 'parse_failed') {
    return ['danger', t.upload.parseFailed(outcome.filename)];
  }
  if (outcome.duplicate) {
    return [
      'success',
      t.upload.duplicate(outcome.filename, outcome.previousFilename ?? outcome.filename),
    ];
  }
  if (outcome.status === 'needs_account') {
    return ['success', t.upload.needsAccount(outcome.filename)];
  }
  return ['success', t.upload.imported(outcome.filename, outcome.rowCount)];
}
