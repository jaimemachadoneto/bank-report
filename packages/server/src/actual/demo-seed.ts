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

export function seedDemoBudget(actual: FakeActual): FakeActual {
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

  return actual;
}
