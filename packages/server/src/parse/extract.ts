import type {
  Cents,
  ColumnMap,
  Diagnostic,
  DiscardedRow,
  IsoDate,
  ParsedStatement,
  TransactionRow,
} from '@bank-report/shared';
import { toCents } from '@bank-report/shared';
import { cellAt, rowIsBlank, type RawWorkbook } from './raw-workbook.js';
import { buildNote, cleanPayee } from '../domain/payee.js';
import { normalizeConcept, normalizeText, parseAmountCell, parseDateCell } from './sanitize.js';
import type { ParseOptions, ProfileMatch, StatementProfile } from './types.js';

/** Skip up to this many blank rows between the header and the first data row. */
const MAX_LEADING_BLANKS = 3;

const FOOTER_TOKENS = ['total', 'saldo final', 'suma', 'totales'];

interface ExtractedRow {
  readonly sheetRow: number;
  readonly booked: IsoDate;
  readonly value: IsoDate | null;
  readonly amount: Cents;
  readonly balance: Cents | null;
  readonly conceptRaw: string;
}

export interface ExtractResult {
  readonly rows: readonly ExtractedRow[];
  readonly discarded: readonly DiscardedRow[];
  readonly diagnostics: readonly Diagnostic[];
}

export function extractRows(
  wb: RawWorkbook,
  profile: StatementProfile,
  match: ProfileMatch,
  options: ParseOptions,
): ExtractResult {
  const map = options.columnOverride ?? match.columnMap;
  const minorUnit = options.minorUnit ?? 2;
  const rows: ExtractedRow[] = [];
  const discarded: DiscardedRow[] = [];
  const diagnostics: Diagnostic[] = [];

  const headerLabels = collectHeaderLabels(wb, match.headerRow);

  let blanksSeen = 0;
  let started = false;

  for (let r = match.headerRow + 1; r < wb.grid.length; r++) {
    const raw = (wb.grid[r] ?? []).slice();

    if (rowIsBlank(wb, r)) {
      // movimientos-3/4 have a blank row between the header and the data.
      if (!started && blanksSeen < MAX_LEADING_BLANKS) {
        blanksSeen++;
        continue;
      }
      discarded.push({ sheetRow: r, reason: 'BLANK', raw });
      continue;
    }

    if (isRepeatedHeader(wb, r, headerLabels)) {
      discarded.push({ sheetRow: r, reason: 'REPEATED_HEADER', raw });
      continue;
    }

    if (isFooterTotal(wb, r, map)) {
      discarded.push({ sheetRow: r, reason: 'FOOTER_TOTAL', raw });
      continue;
    }

    const bookedCell = map.booked !== null ? cellAt(wb, r, map.booked) : null;
    const valueCell = map.value !== null ? cellAt(wb, r, map.value) : null;
    const booked = parseDateCell(bookedCell, profile.dateOrder, wb.date1904);
    const value = parseDateCell(valueCell, profile.dateOrder, wb.date1904);

    const primary = booked ?? value;
    if (!primary) {
      discarded.push({ sheetRow: r, reason: 'NO_DATE', raw });
      continue;
    }

    const amount = readAmount(wb, r, map, minorUnit, profile.signPolicy);
    if (amount === null) {
      discarded.push({ sheetRow: r, reason: 'NO_AMOUNT', raw });
      continue;
    }

    started = true;
    const conceptCell = map.concept !== null ? cellAt(wb, r, map.concept) : null;
    rows.push({
      sheetRow: r,
      booked: primary,
      value: value ?? null,
      amount,
      balance: map.balance !== null ? parseAmountCell(cellAt(wb, r, map.balance), minorUnit) : null,
      conceptRaw: conceptCell === null ? '' : String(conceptCell).trim(),
    });
  }

  const phantom = wb.declaredRowCount - wb.grid.length;
  if (phantom > 0) {
    diagnostics.push({
      code: 'PHANTOM_ROWS_TRIMMED',
      message: `Sheet declared ${wb.declaredRowCount} rows but only ${wb.grid.length} contain data; ${phantom} phantom rows ignored.`,
      blocksPush: false,
      detail: { declared: wb.declaredRowCount, actual: wb.grid.length },
    });
  }

  return { rows, discarded, diagnostics };
}

function readAmount(
  wb: RawWorkbook,
  row: number,
  map: ColumnMap,
  minorUnit: number,
  signPolicy: StatementProfile['signPolicy'],
): Cents | null {
  if (map.amount !== null) {
    const parsed = parseAmountCell(cellAt(wb, row, map.amount), minorUnit);
    if (parsed === null) return null;
    if (signPolicy === 'debit_positive') return toCents(-parsed);
    return parsed;
  }

  // Separate Debe / Haber columns.
  const debit = map.debit !== null ? parseAmountCell(cellAt(wb, row, map.debit), minorUnit) : null;
  const credit =
    map.credit !== null ? parseAmountCell(cellAt(wb, row, map.credit), minorUnit) : null;
  if (debit === null && credit === null) return null;
  const debitMagnitude = debit === null ? 0 : Math.abs(debit);
  const creditMagnitude = credit === null ? 0 : Math.abs(credit);
  if (debitMagnitude === 0 && creditMagnitude === 0) return null;
  return toCents(creditMagnitude - debitMagnitude);
}

function collectHeaderLabels(wb: RawWorkbook, headerRow: number): readonly string[] {
  return (wb.grid[headerRow] ?? [])
    .map((v) => (v === null || v === undefined ? '' : normalizeText(String(v))))
    .filter((s) => s !== '');
}

function isRepeatedHeader(wb: RawWorkbook, row: number, headerLabels: readonly string[]): boolean {
  if (headerLabels.length === 0) return false;
  const cells = (wb.grid[row] ?? [])
    .map((v) => (v === null || v === undefined ? '' : normalizeText(String(v))))
    .filter((s) => s !== '');
  if (cells.length === 0) return false;
  const overlap = cells.filter((c) => headerLabels.includes(c)).length;
  return overlap >= Math.max(2, Math.ceil(headerLabels.length * 0.6));
}

function isFooterTotal(wb: RawWorkbook, row: number, map: ColumnMap): boolean {
  const concept = map.concept !== null ? cellAt(wb, row, map.concept) : null;
  const text = concept === null ? '' : normalizeText(String(concept));
  if (text === '') return false;
  return FOOTER_TOKENS.some((t) => text === t || text.startsWith(`${t} `));
}

/**
 * The balance-continuity invariant, run in integer cents in both directions.
 * One check catches locale misdetection, sign inversion, dropped rows, phantom
 * rows and duplicated rows — and it derives the opening balance that powers
 * balance-anchored account detection.
 */
export interface ChainResult {
  readonly ok: boolean | null;
  readonly descending: boolean;
  readonly openingBalanceCents: Cents | null;
  readonly closingBalanceCents: Cents | null;
  readonly links: number;
  readonly mismatches: number;
}

export function verifyBalanceChain(rows: readonly ExtractedRow[]): ChainResult {
  const withBalance = rows.filter((r) => r.balance !== null);
  if (withBalance.length < 2) {
    return {
      ok: null,
      descending: false,
      openingBalanceCents: null,
      closingBalanceCents: null,
      links: 0,
      mismatches: 0,
    };
  }

  const ascending = countMismatches(withBalance);
  const reversed = [...withBalance].reverse();
  const descending = countMismatches(reversed);

  // Keep the direction that closes.
  const useDescending = descending < ascending;
  const ordered = useDescending ? reversed : withBalance;
  const mismatches = useDescending ? descending : ascending;
  const links = ordered.length - 1;

  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (!first || !last) {
    return {
      ok: null,
      descending: useDescending,
      openingBalanceCents: null,
      closingBalanceCents: null,
      links: 0,
      mismatches: 0,
    };
  }

  // Opening balance is the balance *before* the first row's movement.
  const opening = toCents((first.balance as Cents) - first.amount);

  return {
    ok: mismatches === 0,
    descending: useDescending,
    openingBalanceCents: opening,
    closingBalanceCents: last.balance,
    links,
    mismatches,
  };
}

function countMismatches(ordered: readonly ExtractedRow[]): number {
  let mismatches = 0;
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    if (!prev || !curr || prev.balance === null || curr.balance === null) continue;
    if (prev.balance + curr.amount !== curr.balance) mismatches++;
  }
  return mismatches;
}

export function buildStatement(
  wb: RawWorkbook,
  profile: StatementProfile,
  match: ProfileMatch,
  options: ParseOptions,
  extras: {
    readonly ibans: readonly string[];
    readonly pans: readonly string[];
    readonly currency: string | null;
    readonly layoutSignature: string;
  },
): ParsedStatement {
  const minorUnit = options.minorUnit ?? 2;
  const { rows, discarded, diagnostics } = extractRows(wb, profile, match, options);
  const chain = verifyBalanceChain(rows);
  const map = options.columnOverride ?? match.columnMap;
  const dateField = options.dateFieldOverride ?? profile.dateField;

  const allDiagnostics: Diagnostic[] = [...diagnostics];

  if (chain.ok === false) {
    allDiagnostics.push({
      code: 'BALANCE_CHAIN_BROKEN',
      message: `Running balance does not reconcile: ${chain.mismatches} of ${chain.links} links disagree.`,
      blocksPush: true,
      detail: { links: chain.links, mismatches: chain.mismatches },
    });
  }
  if (chain.ok === null && map.balance === null) {
    allDiagnostics.push({
      code: 'NO_BALANCE_COLUMN',
      message: 'No running-balance column, so the continuity check could not run.',
      blocksPush: false,
    });
  }

  // Rows in chronological order regardless of sheet direction.
  const ordered = chain.descending ? [...rows].reverse() : rows;

  const txns: TransactionRow[] = ordered.map((r) => {
    const postDate = dateField === 'value' && r.value ? r.value : r.booked;
    const { payeeName, reference } = cleanPayee(r.conceptRaw);
    const notes = buildNote({
      reference,
      valueDateNote: r.value && r.value !== r.booked ? `Valor: ${formatEs(r.value)}` : null,
    });
    return {
      sheetRow: r.sheetRow,
      bookedDate: r.booked,
      valueDate: r.value,
      postDate,
      amountCents: r.amount,
      balanceCents: r.balance,
      conceptRaw: r.conceptRaw,
      conceptNorm: normalizeConcept(r.conceptRaw),
      payeeName,
      notes,
      occurrence: 0,
      fingerprint: null,
      importedId: null,
      matchState: 'pending' as const,
      matchScore: null,
      actualTxnId: null,
      pushState: 'pending' as const,
      include: true,
      skipReason: null,
    };
  });

  const dates = txns.map((t) => t.postDate).sort();

  return {
    profileId: profile.id,
    confidence: match.confidence,
    reasons: [...match.reasons],
    statementKind: profile.statementKind,
    sheetName: wb.sheetName,
    headerRow: match.headerRow,
    columnMap: map,
    layoutSignature: extras.layoutSignature,
    periodFrom: dates[0] ?? null,
    periodTo: dates[dates.length - 1] ?? null,
    openingBalanceCents: chain.openingBalanceCents,
    closingBalanceCents: chain.closingBalanceCents,
    balanceChainOk: chain.ok,
    ibans: [...extras.ibans],
    pans: [...extras.pans],
    currency: extras.currency,
    minorUnit,
    rows: txns,
    discarded: [...discarded],
    diagnostics: allDiagnostics,
  };
}

function formatEs(date: IsoDate): string {
  const [y, m, d] = date.split('-') as [string, string, string];
  return `${d}/${m}/${y}`;
}
