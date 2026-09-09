import type { ColumnMap, ParsedStatement, StatementKind } from '@bank-report/shared';
import type { RawWorkbook } from './raw-workbook.js';
import type { DateOrder } from './sanitize.js';

export interface ProfileMatch {
  readonly confidence: number;
  readonly reasons: readonly string[];
  readonly headerRow: number;
  readonly columnMap: ColumnMap;
}

export interface ParseOptions {
  readonly minorUnit?: number;
  /** A user-confirmed column map, keyed by layout signature, overrides detection. */
  readonly columnOverride?: ColumnMap;
  readonly dateFieldOverride?: 'booked' | 'value';
}

export interface StatementProfile {
  /** Persisted; bump the suffix on behaviour change. */
  readonly id: string;
  readonly statementKind: StatementKind;
  readonly dateOrder: DateOrder;
  readonly dateField: 'booked' | 'value';
  readonly signPolicy: 'signed' | 'debit_positive' | 'credit_positive';
  /** Specific profiles 100+, generic fallback 0. */
  readonly priority: number;
  detect(wb: RawWorkbook): ProfileMatch | null;
  parse(wb: RawWorkbook, match: ProfileMatch, options: ParseOptions): ParsedStatement;
}

export const EMPTY_COLUMN_MAP: ColumnMap = {
  booked: null,
  value: null,
  concept: null,
  amount: null,
  debit: null,
  credit: null,
  balance: null,
};
