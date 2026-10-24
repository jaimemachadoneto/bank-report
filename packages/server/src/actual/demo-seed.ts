import type { FakeActual } from './fake.js';

/**
 * A plausible personal budget for local development, so account detection has
 * something real to resolve against before the M4 gateway exists.
 *
 * Every identifier here is a public test vector: the Spanish example IBAN and
 * the standard test Visa PAN. No real account data belongs in this file.
 */
const DEMO_IBAN = 'ES9121000418450200051332';
const DEMO_PAN = '4111111111111111';

export function seedDemoBudget(actual: FakeActual, today: Date = new Date()): FakeActual {
  const checking = actual.addAccount({
    id: 'demo-checking',
    name: 'Cuenta corriente',
    note: `IBAN ${DEMO_IBAN}`,
  });

  actual.addAccount({
    id: 'demo-card',
    name: 'Tarjeta de credito',
    note: `Card ending ${DEMO_PAN.slice(-4)}`,
    offbudget: false,
  });

  actual.addAccount({ id: 'demo-savings', name: 'Ahorro' });

  // A handful of rows a statement can legitimately match, so the per-row check
  // marks and the overlap evidence panel have something to show.
  const seedRows: [string, number, string][] = [
    ['2026-08-07', -15000, 'Orden Permanente'],
    ['2026-08-07', -5783, 'Alarma'],
    ['2026-08-17', 161740, 'Nomina'],
    ['2026-09-07', -2299, 'Apple'],
  ];
  for (const [date, amount, payee] of seedRows) {
    actual.addTransaction({
      account: checking.id,
      date,
      amount,
      payeeName: payee,
      importedPayee: payee,
    });
  }

  seedDemoHousehold(actual, today);
  return actual;
}

/**
 * Fourteen months of a plausible two-person household, generated from a fixed
 * seed so the check-in report has history to compare against in `run` and in
 * screenshots. Kept in its own account so it never overlaps the rows above
 * that the statement matcher's demo depends on. Every merchant is generic.
 */
const CATEGORIES: readonly [
  group: string,
  groupName: string,
  id: string,
  name: string,
  budget: number,
][] = [
  ['g-home', 'Housing', 'c-rent', 'Rent', 95000],
  ['g-home', 'Housing', 'c-utilities', 'Utilities', 14000],
  ['g-home', 'Housing', 'c-internet', 'Internet & phone', 6500],
  ['g-food', 'Food', 'c-groceries', 'Groceries', 55000],
  ['g-food', 'Food', 'c-eating', 'Eating out', 22000],
  ['g-transport', 'Transport', 'c-fuel', 'Fuel', 16000],
  ['g-transport', 'Transport', 'c-transit', 'Public transport', 4000],
  ['g-life', 'Lifestyle', 'c-subs', 'Subscriptions', 4500],
  ['g-life', 'Lifestyle', 'c-shopping', 'Shopping', 20000],
  ['g-life', 'Lifestyle', 'c-leisure', 'Leisure', 12000],
  ['g-health', 'Health', 'c-health', 'Pharmacy & doctor', 6000],
  ['g-health', 'Health', 'c-gym', 'Gym', 5800],
];

export function seedDemoHousehold(actual: FakeActual, today: Date): void {
  const joint = actual.addAccount({ id: 'demo-joint', name: 'Conta conjunta' });
  const savings = actual.addAccount({ id: 'demo-invest', name: 'Investimentos', offbudget: true });

  actual.addCategoryGroup({ id: 'g-income', name: 'Income', isIncome: true });
  actual.addCategory('g-income', { id: 'c-salary', name: 'Salaries' });
  actual.addCategory('g-income', { id: 'c-other-income', name: 'Other income' });
  const groups = new Map(CATEGORIES.map(([group, groupName]) => [group, groupName]));
  for (const [id, name] of groups) actual.addCategoryGroup({ id, name });
  for (const [group, , id, name] of CATEGORIES) actual.addCategory(group, { id, name });

  const random = mulberry32(20261001);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const around = (cents: number, spread: number) =>
    Math.round(cents * (1 - spread + random() * spread * 2));

  const end = { y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() };
  for (let back = 13; back >= 0; back--) {
    const index = end.y * 12 + (end.m - 1) - back;
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    const month = `${y}-${String(m).padStart(2, '0')}`;
    const length = new Date(y, m, 0).getDate();
    const lastDay = back === 0 ? end.d : length;
    const add = (
      day: number,
      amount: number,
      payee: string,
      category: string | null,
      extra: { account?: string; id?: string; transferId?: string } = {},
    ) => {
      if (day > lastDay) return;
      actual.addTransaction({
        account: extra.account ?? joint.id,
        ...(extra.id === undefined ? {} : { id: extra.id }),
        transferId: extra.transferId ?? null,
        date: `${month}-${String(Math.min(day, length)).padStart(2, '0')}`,
        amount,
        payeeName: payee,
        category,
      });
    };

    for (const [, , id, , budget] of CATEGORIES) {
      // A December with more room for presents, otherwise the same plan.
      actual.setBudgetAmount(month, id, id === 'c-shopping' && m === 12 ? budget * 2 : budget);
    }

    add(25, around(215000, 0.02), 'Employer A', 'c-salary');
    add(28, around(168000, 0.02), 'Employer B', 'c-salary');
    if (m === 6 || m === 12) add(20, 150000, 'Employer A', 'c-salary'); // the 13th/14th month payments
    add(1, -95000, 'Landlord', 'c-rent');
    add(4, -around(9000, 0.25) - (m <= 2 || m >= 11 ? 4000 : 0), 'Electric Co', 'c-utilities');
    add(9, -around(3200, 0.1), 'Water Co', 'c-utilities');
    add(6, -5990, 'Fibre Telecom', 'c-internet');
    add(3, -1299, 'Streamflix', 'c-subs');
    add(14, -1099, 'Music Stream', 'c-subs');
    // A new subscription the last two months, and a price rise this month.
    if (back <= 1) add(9, -799, 'Cloud Photos', 'c-subs');
    add(2, -(back === 0 ? 3500 : 2900), 'City Gym', 'c-gym');

    for (const day of [3, 7, 10, 14, 17, 21, 24, 28]) {
      add(
        day + Math.floor(random() * 2),
        -around(6800, 0.4),
        pick(['Supermarket', 'Supermarket', 'Fresh Market', 'Corner Bakery']),
        'c-groceries',
      );
    }
    const meals = 4 + Math.floor(random() * 4) + (back === 0 ? 3 : 0);
    for (let i = 0; i < meals; i++) {
      add(
        1 + Math.floor(random() * length),
        -around(3600, 0.5),
        pick(['Bistro', 'Pizzeria', 'Sushi Bar', 'Cafe Central']),
        'c-eating',
      );
    }
    for (const day of [8, 22]) add(day, -around(7000, 0.2), 'Fuel Station', 'c-fuel');
    add(1, -4000, 'Transit Pass', 'c-transit');
    const shops = 1 + Math.floor(random() * 3) + (m === 12 ? 3 : 0);
    for (let i = 0; i < shops; i++) {
      add(
        1 + Math.floor(random() * length),
        -around(5500, 0.6),
        pick(['Online Store', 'Clothing Store', 'Home Store']),
        'c-shopping',
      );
    }
    if (back === 0) add(6, -38900, 'Electronics Store', 'c-shopping'); // something to notice this month
    for (let i = 0; i < 2; i++) {
      add(
        5 + Math.floor(random() * 20),
        -around(4500, 0.5),
        pick(['Cinema', 'Concert Hall', 'Bookshop']),
        'c-leisure',
      );
    }
    if (random() < 0.5) add(12, -around(2500, 0.5), 'Pharmacy', 'c-health');
    if (back === 0) add(7, -1850, 'Kiosk', null); // one left uncategorised

    // Savings go to an off-budget account: a transfer, not spending.
    const out = `demo-save-${month}-out`;
    const into = `demo-save-${month}-in`;
    add(26, -60000, 'Investimentos', null, { id: out, transferId: into });
    add(26, 60000, 'Conta conjunta', null, { account: savings.id, id: into, transferId: out });

    // This month's envelopes get moved around, the way Actual records it:
    // the electronics purchase is covered from Leisure, and Groceries is
    // topped up from what was left to budget.
    if (back === 0) {
      const name = new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long' });
      actual.transferBudget(month, 'c-leisure', 'c-shopping', 8000, `${name} 07`);
      actual.transferBudget(month, 'to-budget', 'c-groceries', 5000, `${name} 09`);
    }
  }
}

/** A small deterministic PRNG, so the demo looks the same on every boot. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
