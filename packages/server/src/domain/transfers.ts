import { daysBetween, toIsoDate } from '@bank-report/shared';
import { identifiersIn } from '../parse/identity.js';

/** Actual's own fuzzy window. Beyond it a pair will not merge, it will duplicate. */
const ACTUAL_MERGE_WINDOW_DAYS = 7;

export interface TransferConfig {
  /** How far apart the two legs of one transfer may be booked. */
  readonly toleranceDays: number;
}

/**
 * Deliberately wider than Actual's +/-7. The pair worth warning about is exactly
 * the one Actual will *not* merge, so a narrower window here would make that
 * case invisible rather than safe — the duplicate would still happen, just
 * unannounced. The identifier requirement, not the window, is what keeps this
 * from firing on coincidence.
 */
export const DEFAULT_TRANSFER_CONFIG: TransferConfig = { toleranceDays: 12 };

export interface TransferRow {
  readonly id: number;
  readonly postDate: string;
  readonly amountCents: number;
  readonly conceptRaw: string;
}

/** A row in some other file, already bound to one of our accounts. */
export interface CounterpartRow extends TransferRow {
  readonly accountId: string;
  readonly accountName: string;
  readonly fileId: number;
  readonly filename: string;
}

export interface KnownIdentity {
  readonly value: string;
  readonly accountId: string;
  readonly accountName: string;
}

export interface DetectedTransfer {
  readonly rowId: number;
  readonly counterpartAccountId: string;
  readonly counterpartAccountName: string;
  /** The IBAN or PAN that named the other account, on whichever side carried it. */
  readonly token: string;
  /** Null until the other statement is uploaded. */
  readonly counterpartRowId: number | null;
  readonly counterpartFilename: string | null;
  readonly counterpartDate: string | null;
  readonly deltaDays: number | null;
  /**
   * The pair is further apart than Actual's fuzzy window, so pushing both would
   * create two transactions rather than merging into one. Worth saying out loud.
   */
  readonly beyondMergeWindow: boolean;
}

/**
 * Finds legs of transfers between two accounts we own.
 *
 * A pair qualifies when the amounts are exact opposites, the accounts differ,
 * the dates are close, and **at least one side carries an identifier naming the
 * other's account**. That last clause is what stops this firing on coincidence:
 * two unrelated accounts will routinely both see 40.00 in the same week, and
 * amount alone would pair them.
 *
 * Detection is deliberately asymmetric because the data is. The account side
 * says `TRASPASO A <pan>` and names its counterpart; the card side says only
 * `ABONO EN TARJETA DE CREDITO` and names nothing. So the token may sit on
 * either leg, and the identity that resolves it comes from what the app has
 * learned — which is why a card statement must learn its own PAN.
 *
 * A row whose counterpart file has not been uploaded yet is still reported,
 * with a null counterpart. Nothing is held back waiting for it: a transaction
 * that never arrives because its pair never arrived is a silent loss, and this
 * app does not do silent.
 */
export function detectTransfers(
  input: {
    readonly accountId: string;
    readonly rows: readonly TransferRow[];
    readonly identities: readonly KnownIdentity[];
    readonly counterparts: readonly CounterpartRow[];
  },
  config: TransferConfig = DEFAULT_TRANSFER_CONFIG,
): DetectedTransfer[] {
  const byToken = new Map<string, KnownIdentity>();
  for (const identity of input.identities) byToken.set(identity.value, identity);

  const claimed = new Set<number>();
  const found: DetectedTransfer[] = [];

  for (const row of input.rows) {
    // Does this row name another of our accounts?
    const named = accountNamedBy(row.conceptRaw, byToken, input.accountId);

    const pairs = input.counterparts.filter(
      (other) =>
        other.accountId !== input.accountId &&
        other.amountCents === -row.amountCents &&
        !claimed.has(other.id) &&
        Math.abs(daysBetween(toIsoDate(row.postDate), toIsoDate(other.postDate))) <=
          config.toleranceDays &&
        // The identifier may be on either leg, but it has to be on one of them.
        (named?.accountId === other.accountId ||
          accountNamedBy(other.conceptRaw, byToken, other.accountId)?.accountId ===
            input.accountId),
    );

    // Nearest in time wins, so a monthly transfer does not claim last month's leg.
    const best = pairs.sort(
      (a, b) =>
        Math.abs(daysBetween(toIsoDate(row.postDate), toIsoDate(a.postDate))) -
        Math.abs(daysBetween(toIsoDate(row.postDate), toIsoDate(b.postDate))),
    )[0];

    if (best) {
      claimed.add(best.id);
      const delta = daysBetween(toIsoDate(row.postDate), toIsoDate(best.postDate));
      const token =
        named?.accountId === best.accountId
          ? named.value
          : (accountNamedBy(best.conceptRaw, byToken, best.accountId)?.value ?? '');

      found.push({
        rowId: row.id,
        counterpartAccountId: best.accountId,
        counterpartAccountName: best.accountName,
        token,
        counterpartRowId: best.id,
        counterpartFilename: best.filename,
        counterpartDate: best.postDate,
        deltaDays: delta,
        beyondMergeWindow: Math.abs(delta) > ACTUAL_MERGE_WINDOW_DAYS,
      });
      continue;
    }

    // No counterpart row yet, but this one names an account: still worth saying.
    if (named) {
      found.push({
        rowId: row.id,
        counterpartAccountId: named.accountId,
        counterpartAccountName: named.accountName,
        token: named.value,
        counterpartRowId: null,
        counterpartFilename: null,
        counterpartDate: null,
        deltaDays: null,
        beyondMergeWindow: false,
      });
    }
  }

  return found;
}

/** The account an identifier inside this text points at, if it is not our own. */
function accountNamedBy(
  concept: string,
  byToken: ReadonlyMap<string, KnownIdentity>,
  selfAccountId: string,
): KnownIdentity | null {
  const { ibans, pans } = identifiersIn(concept);
  for (const token of [...ibans, ...pans]) {
    const identity = byToken.get(token);
    if (identity && identity.accountId !== selfAccountId) return identity;
  }
  return null;
}
