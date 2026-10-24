import type { MoveEnd, ReportMove } from '@bank-report/shared';

/**
 * Actual keeps no table of moves between categories: its Transfer and Cover
 * menus change the two budgeted amounts and append one line to the month's
 * budget note, and that line is the only trace a move leaves.
 *
 * The line is built in loot-core's `addMovementNotes` (checked against
 * @actual-app/api 26.9.0) and its words are not translated:
 *
 *   - Reassigned €50.00 from Groceries → Eating out on October 12
 *
 * The amount is formatted with the user's number format and currency, the
 * names are the categories' names on the day of the move, "To Budget" and
 * "Overbudgeted" stand for the two budget-wide pots, and the date is in the
 * user's language. Any other line in the note is the user's own and is left
 * alone, as is a movement line edited past recognition.
 */
const LINE = /^\s*-\s*Reassigned\s+(.+?)\s+from\s+(.+?)\s+→\s+(.+?)\s*$/;

const TO_BUDGET = 'to budget';
const OVERBUDGETED = 'overbudgeted';

export interface NamedCategory {
  readonly id: string;
  readonly name: string;
}

export function parseMoveNotes(
  note: string | null,
  categories: readonly NamedCategory[],
): ReportMove[] {
  if (note === null) return [];
  const byName = new Map<string, string>();
  for (const c of categories) {
    const key = normalise(c.name);
    // Two categories with one name cannot be told apart from a note, so
    // neither gets the move; the name still shows.
    byName.set(key, byName.has(key) ? '' : c.id);
  }
  const end = (raw: string): MoveEnd => {
    const key = normalise(raw);
    if (key === TO_BUDGET) return { kind: 'to_budget' };
    if (key === OVERBUDGETED) return { kind: 'overbudgeted' };
    const id = byName.get(key);
    return { kind: 'category', id: id ? id : null, name: raw.trim() };
  };

  const moves: ReportMove[] = [];
  for (const line of note.split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (!m) continue;
    const amount = parseAmount(m[1]!);
    if (amount === null || amount <= 0) continue;
    // The date comes last and never contains " on ", so the last one splits it
    // off even when the category's own name has one ("Going on holiday").
    const tail = m[3]!;
    const at = tail.lastIndexOf(' on ');
    const to = at < 0 ? tail : tail.slice(0, at);
    const madeOn = at < 0 ? null : tail.slice(at + 4).trim() || null;
    moves.push({ from: end(m[2]!), to: end(to), amount, madeOn });
  }
  return moves;
}

/**
 * Cents from an amount as Actual displays it, whichever of its number
 * formats the user picked: "€1,234.56", "1.234,56 €", "1 234,56", "1'234.56",
 * "50". A separator followed by exactly one or two digits at the end is the
 * decimal point; every other one groups thousands.
 */
export function parseAmount(text: string): number | null {
  const kept = text.replace(/[^\d.,]/g, '');
  if (!/\d/.test(kept)) return null;
  const decimal = /[.,](\d{1,2})$/.exec(kept);
  const whole = (decimal ? kept.slice(0, decimal.index) : kept).replace(/[.,]/g, '');
  const fraction = decimal ? decimal[1]!.padEnd(2, '0') : '00';
  const cents = Number(`${whole || '0'}${fraction}`);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Net money moved into each category (+) or out of it (-). */
export function netMoved(moves: readonly ReportMove[]): Map<string, number> {
  const net = new Map<string, number>();
  for (const move of moves) {
    if (move.from.kind === 'category' && move.from.id !== null)
      net.set(move.from.id, (net.get(move.from.id) ?? 0) - move.amount);
    if (move.to.kind === 'category' && move.to.id !== null)
      net.set(move.to.id, (net.get(move.to.id) ?? 0) + move.amount);
  }
  return net;
}

function normalise(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
