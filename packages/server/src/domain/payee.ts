/**
 * Format-level prefix stripping only. Merchant-level renaming stays in Actual's
 * rules engine, which importTransactions runs, so the user manages payee
 * consolidation where they already do it and there is one source of truth.
 *
 * The raw bank string always also goes into imported_payee, which is what
 * Actual's own fuzzy matcher compares against.
 */

export interface CleanedPayee {
  readonly payeeName: string;
  /** Reference numbers pulled out of the concept, for the Actual note. */
  readonly reference: string | null;
}

interface PrefixRule {
  /** Matched against the raw concept, case-insensitively, anchored at the start. */
  readonly pattern: RegExp;
  /** Which capture group carries the payee. */
  readonly payeeGroup: number;
  readonly referenceGroup?: number;
}

/**
 * Bank vocabulary, not PII. Extend this list when a new bank's verbs appear —
 * the profiles, this table and the PAN-role heuristic all key on them.
 */
const PREFIX_RULES: readonly PrefixRule[] = [
  // TRF.EX-357488541 DE NOMBRE APELLIDO -> NOMBRE APELLIDO, Ref. 357488541
  { pattern: /^TRF\.?\s*EX-?(\d+)\s+DE\s+(.+)$/i, payeeGroup: 2, referenceGroup: 1 },
  { pattern: /^TRANSFERENCIA\s+DE\s+(.+)$/i, payeeGroup: 1 },
  // COMPRA EN LIDL RUB -MIRASOL -> LIDL RUB -MIRASOL
  { pattern: /^COMPRA\s+EN\s+(.+)$/i, payeeGroup: 1 },
  { pattern: /^CARD-(.+)$/i, payeeGroup: 1 },
  { pattern: /^RECIBO\s+(.+)$/i, payeeGroup: 1 },
  { pattern: /^PAGO\s+RECIBO\s+(.+)$/i, payeeGroup: 1 },
  { pattern: /^NOMINA\s+(.+)$/i, payeeGroup: 1 },
  { pattern: /^OP\.?NET\s+(.+)$/i, payeeGroup: 1 },
];

/**
 * Verbs whose remainder is an account or card number rather than a merchant.
 * Stripping the verb here would leave a bare number as the payee, which is a
 * worse label than the original, so the verb is kept and the number moves to
 * the reference.
 */
const NUMERIC_TAIL_RULES: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /^CUOTA\s+PTMO\s+([\d-]+)$/i, label: 'Cuota prestamo' },
  { pattern: /^TRASPASO\s+A\s+([\d-]+)$/i, label: 'Traspaso a tarjeta' },
  { pattern: /^TARJ\.?\s*CRDTO\s+([\d-]+)$/i, label: 'Recibo tarjeta' },
  { pattern: /^PAGO\s+RECIBO\s+([\d-]+)$/i, label: 'Pago recibo tarjeta' },
];

export function cleanPayee(conceptRaw: string): CleanedPayee {
  const concept = conceptRaw.replace(/\s+/g, ' ').trim();
  if (concept === '') return { payeeName: '', reference: null };

  for (const rule of NUMERIC_TAIL_RULES) {
    const m = rule.pattern.exec(concept);
    if (m) return { payeeName: rule.label, reference: maskTail(m[1] ?? '') };
  }

  for (const rule of PREFIX_RULES) {
    const m = rule.pattern.exec(concept);
    if (!m) continue;
    const payee = (m[rule.payeeGroup] ?? '').trim();
    if (payee === '') continue;
    const reference = rule.referenceGroup !== undefined ? (m[rule.referenceGroup] ?? null) : null;
    return { payeeName: payee, reference };
  }

  return { payeeName: concept, reference: null };
}

/** Never write a full card number into a note; the last four identify it. */
function maskTail(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 13 ? `···${digits.slice(-4)}` : value;
}

/** Compose the Actual note from the value date and any extracted reference. */
export function buildNote(parts: {
  reference: string | null;
  valueDateNote: string | null;
}): string | null {
  const pieces = [parts.reference ? `Ref. ${parts.reference}` : null, parts.valueDateNote].filter(
    (p): p is string => p !== null && p !== '',
  );
  return pieces.length > 0 ? pieces.join(' · ') : null;
}
