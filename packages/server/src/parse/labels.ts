import { normalizeText } from './sanitize.js';

export type ColumnRole = 'booked' | 'value' | 'concept' | 'amount' | 'debit' | 'credit' | 'balance';

/**
 * Synonyms per role, in both Spanish and English. The real exports disagree:
 * Unknown-2.xls uses English labels (date/value_date/concept/amount/balance),
 * the Canal Financiero files use Spanish (fecha/concepto/fecha valor/importe/saldo).
 *
 * Order matters within a role: longer, more specific phrases are listed first so
 * `fecha valor` resolves to `value` by label specificity, never by position.
 */
const SYNONYMS: Record<ColumnRole, readonly string[]> = {
  value: ['fecha valor', 'f valor', 'value date', 'value_date', 'valuta'],
  booked: [
    'fecha de operacion',
    'f operacion',
    'fecha contable',
    'fecha operacion',
    'booking date',
    'transaction date',
    'posting date',
    'fecha',
    'date',
  ],
  concept: [
    'concepto ampliado',
    'descripcion',
    'concepto',
    'description',
    'concept',
    'detalle',
    'referencia',
    'memo',
    'payee',
    // Card exports name the counterparty rather than describing an operation:
    // 'Comercio / Entidad', 'Establecimiento'. Only the merchant words are
    // listed — 'entidad' on its own is the *bank* on an account statement.
    'comercio',
    'establecimiento',
    'merchant',
  ],
  amount: [
    'importe de la operacion',
    'importe operacion',
    'importe eur',
    'importe',
    'amount',
    'movimiento',
  ],
  debit: ['debe', 'cargo', 'cargos', 'debit'],
  credit: ['haber', 'abono', 'abonos', 'credit'],
  balance: ['saldo posterior', 'saldo', 'balance'],
};

/** Roles tried in order; the first match wins, so specific beats generic. */
const ROLE_ORDER: readonly ColumnRole[] = [
  'value',
  'booked',
  'balance',
  'amount',
  'debit',
  'credit',
  'concept',
];

export interface LabelHit {
  readonly role: ColumnRole;
  readonly synonym: string;
  /** 1.0 for an exact label, lower for a containment match. */
  readonly strength: number;
}

/** Resolve a single header cell to a column role, by label specificity. */
export function classifyLabel(label: string): LabelHit | null {
  const norm = normalizeText(label)
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (norm === '') return null;

  for (const role of ROLE_ORDER) {
    for (const synonym of SYNONYMS[role]) {
      if (norm === synonym) return { role, synonym, strength: 1 };
    }
  }
  for (const role of ROLE_ORDER) {
    for (const synonym of SYNONYMS[role]) {
      if (
        norm.startsWith(`${synonym} `) ||
        norm.includes(` ${synonym}`) ||
        norm.includes(synonym)
      ) {
        return { role, synonym, strength: 0.8 };
      }
    }
  }
  return null;
}
