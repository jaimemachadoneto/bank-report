import { describe, expect, it } from 'vitest';
import { netMoved, parseAmount, parseMoveNotes } from './budget-moves.js';

const CATEGORIES = [
  { id: 'groceries', name: 'Groceries' },
  { id: 'eating', name: 'Eating out' },
  { id: 'holiday', name: 'Going on holiday' },
  { id: 'gifts', name: 'Gifts from family' },
];

describe('parseAmount', () => {
  it("reads every one of Actual's number formats", () => {
    expect(parseAmount('€1,234.56')).toBe(123456);
    expect(parseAmount('1.234,56 €')).toBe(123456);
    expect(parseAmount('1 234,56')).toBe(123456);
    expect(parseAmount("1'234.56")).toBe(123456);
    expect(parseAmount('50.5')).toBe(5050);
  });

  it('reads a whole amount, with or without thousands', () => {
    expect(parseAmount('50')).toBe(5000);
    // Decimals hidden: three digits after a separator group thousands.
    expect(parseAmount('1.234')).toBe(123400);
  });

  it('refuses text with no digits', () => {
    expect(parseAmount('€')).toBeNull();
  });
});

describe('parseMoveNotes', () => {
  it('reads the lines Actual appends, in order, and leaves the rest of the note alone', () => {
    const note = [
      'Plan: save for the car',
      '- Reassigned €50.00 from Groceries → Eating out on October 12',
      '- Reassigned €20.00 from To Budget → Groceries on October 14',
      '- a note of our own',
    ].join('\n');
    expect(parseMoveNotes(note, CATEGORIES)).toEqual([
      {
        from: { kind: 'category', id: 'groceries', name: 'Groceries' },
        to: { kind: 'category', id: 'eating', name: 'Eating out' },
        amount: 5000,
        madeOn: 'October 12',
      },
      {
        from: { kind: 'to_budget' },
        to: { kind: 'category', id: 'groceries', name: 'Groceries' },
        amount: 2000,
        madeOn: 'October 14',
      },
    ]);
  });

  it('reads a cover of overbudgeting, and a date in another language', () => {
    const [move] = parseMoveNotes(
      '- Reassigned 30,00 € from Eating out → Overbudgeted on octubre 03',
      CATEGORIES,
    );
    expect(move).toEqual({
      from: { kind: 'category', id: 'eating', name: 'Eating out' },
      to: { kind: 'overbudgeted' },
      amount: 3000,
      madeOn: 'octubre 03',
    });
  });

  it('keeps "from" and "on" that belong to a category name', () => {
    const [move] = parseMoveNotes(
      '- Reassigned €5.00 from Gifts from family → Going on holiday on May 01',
      CATEGORIES,
    );
    expect(move?.from).toEqual({ kind: 'category', id: 'gifts', name: 'Gifts from family' });
    expect(move?.to).toEqual({ kind: 'category', id: 'holiday', name: 'Going on holiday' });
    expect(move?.madeOn).toBe('May 01');
  });

  it('matches names loosely, and keeps the name when no category has it any more', () => {
    const [move] = parseMoveNotes(
      '- Reassigned €5.00 from  groceries  → Old name on May 01',
      CATEGORIES,
    );
    expect(move?.from).toEqual({ kind: 'category', id: 'groceries', name: 'groceries' });
    expect(move?.to).toEqual({ kind: 'category', id: null, name: 'Old name' });
  });

  it('gives a move to no category when two share its name', () => {
    const [move] = parseMoveNotes('- Reassigned €5.00 from Twin → Groceries on May 01', [
      ...CATEGORIES,
      { id: 'a', name: 'Twin' },
      { id: 'b', name: 'twin' },
    ]);
    expect(move?.from).toEqual({ kind: 'category', id: null, name: 'Twin' });
  });

  it('reads nothing from no note, and skips a line edited past recognition', () => {
    expect(parseMoveNotes(null, CATEGORIES)).toEqual([]);
    expect(
      parseMoveNotes('- Reassigned lots from Groceries → Eating out on May 01', CATEGORIES),
    ).toEqual([]);
  });
});

describe('netMoved', () => {
  it('nets each category, and ignores the budget-wide pots and unknown names', () => {
    const moves = parseMoveNotes(
      [
        '- Reassigned €50.00 from Groceries → Eating out on October 12',
        '- Reassigned €20.00 from To Budget → Groceries on October 14',
        '- Reassigned €5.00 from Eating out → Gone on October 15',
      ].join('\n'),
      CATEGORIES,
    );
    expect(Object.fromEntries(netMoved(moves))).toEqual({ groceries: -3000, eating: 4500 });
  });
});
