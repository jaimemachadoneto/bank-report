import BetterSqlite3 from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { FakeActual } from '../src/actual/fake.js';
import type { TransferLeg, TransferLinkOutcome } from '../src/actual/port.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { Repository } from '../src/db/repository.js';
import { DEFAULT_DETECTION_CONFIG } from '../src/domain/account-detection.js';
import { DEFAULT_MATCHER_CONFIG } from '../src/domain/matcher.js';
import { Pipeline } from '../src/services/pipeline.js';
import { PushService } from '../src/services/push.js';
import { testBackups } from './support.js';

const TEST_IBAN = 'ES9121000418450200051332';
/** A published test vector, which is why it may live in a tracked file. */
const CARD_PAN = '4111111111111111';

/**
 * Refuses or breaks the next link and takes every one after it.
 *
 * Refusing is how the "both legs are in Actual but they are not a transfer yet"
 * state is reached without pretending the push failed; throwing is the server
 * going away mid-link, which must not make a send that worked look broken.
 */
class StubbornActual extends FakeActual {
  refuseNextLink = false;
  throwNextLink = false;

  override async linkTransfer(
    primary: TransferLeg,
    counterpart: TransferLeg,
  ): Promise<TransferLinkOutcome> {
    if (this.throwNextLink) {
      this.throwNextLink = false;
      throw new Error('connection reset by peer');
    }
    if (this.refuseNextLink) {
      this.refuseNextLink = false;
      return { status: 'refused', reason: 'reconciled' };
    }
    return super.linkTransfer(primary, counterpart);
  }
}

function statementBytes(rows: unknown[][]): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Movimientos');
  return XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

const header = (labels: unknown[], iban: string | null): unknown[][] => [
  ['Movimientos de la cuenta'],
  [],
  [],
  ['Cuenta:', '', iban ?? ''],
  ['Moneda:', '', 'EUR'],
  [],
  [],
  labels,
];

/** The account side: it is the leg that names the card. */
const CHECKING = [
  ...header(['Fecha', 'Fecha valor', 'Concepto', 'Importe', 'Saldo'], TEST_IBAN),
  ['18/08/2026', '18/08/2026', `TRASPASO A ${CARD_PAN}`, -2800, 3132.21],
  ['17/08/2026', '17/08/2026', 'NOMINA ACME', 1617.4, 5932.21],
];

/**
 * The card side names nothing — 'ABONO EN TARJETA DE CREDITO' is all it says —
 * and its columns differ, so it is a different layout signature and cannot be
 * resolved to the checking account by what the first file taught.
 */
const CARD = [
  ...header(['Fecha', 'Concepto', 'Importe'], null),
  ['19/08/2026', 'ABONO EN TARJETA DE CREDITO', 2800],
  ['12/08/2026', 'COMPRA GASOLINERA', -64.2],
];

interface Harness {
  app: FastifyInstance;
  actual: StubbornActual;
  repo: Repository;
}

function harness(): Harness {
  const db = new BetterSqlite3(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  const repo = new Repository(db);

  const actual = new StubbornActual();
  actual.addAccount({ id: 'checking', name: 'Cuenta corriente', note: `IBAN ${TEST_IBAN}` });
  actual.addAccount({ id: 'card', name: 'Tarjeta' });

  const pipeline = new Pipeline(repo, actual, {
    matcher: DEFAULT_MATCHER_CONFIG,
    detection: DEFAULT_DETECTION_CONFIG,
  });
  const push = new PushService(repo, actual, { batchSize: 10, leaseMs: 60_000 });
  const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'fatal' } as NodeJS.ProcessEnv);

  return {
    app: buildApp({ config, repo, actual, pipeline, push, backups: testBackups(db) }),
    actual,
    repo,
  };
}

async function upload(app: FastifyInstance, bytes: Buffer, filename: string) {
  const boundary = '----test';
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/vnd.ms-excel\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await app.inject({
    method: 'POST',
    url: '/api/files',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
  return response.json<{
    uploaded: {
      fileId: number;
      duplicate: boolean;
      status: string;
      filename: string;
      rowCount: number;
      previousFilename: string | null;
      error: string | null;
    }[];
  }>().uploaded;
}

interface TransferView {
  rowId: number;
  counterpartAccountName: string;
  linkState: string;
  linkedAt: string | null;
}

describe('making a detected pair into a real Actual transfer', () => {
  let h: Harness;
  let checkingId: number;
  let cardId: number;

  beforeEach(async () => {
    h = harness();

    checkingId = (await upload(h.app, statementBytes(CHECKING), 'movimientos-3.xls'))[0]!.fileId;

    // The card's own number is what lets 'TRASPASO A <pan>' name an account. A
    // real card statement teaches it by being resolved; here it is stated.
    h.repo.learnIdentity({ kind: 'pan', value: CARD_PAN, accountId: 'card', origin: 'user' });

    cardId = (await upload(h.app, statementBytes(CARD), 'movimientos-4.xls'))[0]!.fileId;
    await h.app.inject({
      method: 'POST',
      url: `/api/files/${cardId}/account`,
      payload: { accountId: 'card', remember: false },
    });
  });

  const transfersOf = async (fileId: number) =>
    (await h.app.inject({ url: `/api/files/${fileId}` })).json<{ transfers: TransferView[] }>()
      .transfers;

  const push = async (fileId: number) =>
    (await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/push` })).json<{
      added: number;
      linkedTransfers: number;
      status: string;
      errors: string[];
    }>();

  const previewOf = async (fileId: number) =>
    (await h.app.inject({ url: `/api/files/${fileId}/push/preview` })).json<{
      willAdd: number;
      willLinkTransfers: number;
    }>();

  it('detects the pair before either leg is in Actual, and links nothing yet', async () => {
    const transfers = await transfersOf(checkingId);

    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({
      counterpartAccountName: 'Tarjeta',
      linkState: 'not_in_actual',
    });
  });

  it('says in the preview that the send will link the pair', async () => {
    await push(checkingId);

    // The counterpart is in Actual now, so sending this file completes the pair.
    expect(await previewOf(cardId)).toMatchObject({ willAdd: 2, willLinkTransfers: 1 });
  });

  it('links nothing while the other leg has not been sent', async () => {
    const result = await push(checkingId);
    expect(result.linkedTransfers).toBe(0);
  });

  it('joins the two legs once both are in Actual', async () => {
    await push(checkingId);
    const result = await push(cardId);

    expect(result.linkedTransfers).toBe(1);

    const outgoing = h.actual.live('checking').find((t) => t.amount === -280000)!;
    const incoming = h.actual.live('card').find((t) => t.amount === 280000)!;

    expect(outgoing.transferId).toBe(incoming.id);
    expect(incoming.transferId).toBe(outgoing.id);
    // Each leg's payee is the *other* account: that is what a transfer is.
    expect(outgoing.payeeName).toBe('Tarjeta');
    expect(incoming.payeeName).toBe('Cuenta corriente');
  });

  it('creates nothing: a transfer is two transactions that already existed', async () => {
    await push(checkingId);
    await push(cardId);

    expect(h.actual.live('checking')).toHaveLength(2);
    expect(h.actual.live('card')).toHaveLength(2);
  });

  it('keeps the note of the statement being sent on both legs', async () => {
    await push(checkingId);
    await push(cardId);

    const outgoing = h.actual.live('checking').find((t) => t.amount === -280000)!;
    const incoming = h.actual.live('card').find((t) => t.amount === 280000)!;
    expect(incoming.notes).toBe(outgoing.notes);
  });

  it('reports the link in the file view and never links it twice', async () => {
    await push(checkingId);
    await push(cardId);

    const [linked] = await transfersOf(cardId);
    expect(linked).toMatchObject({ linkState: 'linked' });
    expect(linked?.linkedAt).toBeTruthy();

    // A re-push of either side finds nothing left to link.
    expect((await push(cardId)).linkedTransfers).toBe(0);
    expect((await push(checkingId)).linkedTransfers).toBe(0);
    expect(await transfersOf(checkingId)).toMatchObject([{ linkState: 'linked' }]);
  });

  it('offers the pair Actual refused, and links it when asked again', async () => {
    await push(checkingId);
    h.actual.refuseNextLink = true;

    expect((await push(cardId)).linkedTransfers).toBe(0);
    // Both legs are in Actual, so the pair is offered rather than left silent.
    expect(await transfersOf(cardId)).toMatchObject([{ linkState: 'linkable' }]);

    const response = await h.app.inject({
      method: 'POST',
      url: `/api/files/${cardId}/transfers/link`,
      payload: {},
    });
    expect(response.json()).toMatchObject({ linked: 1, refused: [], errors: [] });
    expect(await transfersOf(cardId)).toMatchObject([{ linkState: 'linked' }]);
  });

  it('keeps a linking failure out of what the send is judged on', async () => {
    await push(checkingId);
    h.actual.throwNextLink = true;

    const result = await push(cardId);

    // The rows are in Actual either way, so the file is consolidated and the
    // failure is reported rather than folded into the file's status.
    expect(result).toMatchObject({ added: 2, linkedTransfers: 0, status: 'consolidated' });
    expect(result.errors.join(' ')).toContain('connection reset by peer');
  });

  it('names the reason when Actual will not take a pair', async () => {
    await push(checkingId);
    h.actual.refuseNextLink = true;
    await push(cardId);

    h.actual.refuseNextLink = true;
    const response = await h.app.inject({
      method: 'POST',
      url: `/api/files/${cardId}/transfers/link`,
      payload: {},
    });

    const body = response.json<{ linked: number; refused: { reason: string }[] }>();
    expect(body.linked).toBe(0);
    expect(body.refused).toMatchObject([{ reason: 'reconciled' }]);
  });

  it('refuses to link a file that has no account', async () => {
    const orphan = (await upload(h.app, statementBytes(CARD.slice(0, 9)), 'unknown.xls'))[0]!;
    const response = await h.app.inject({
      method: 'POST',
      url: `/api/files/${orphan.fileId}/transfers/link`,
      payload: {},
    });

    expect(response.statusCode).toBe(409);
  });
});

/**
 * The ordinary case for a card: the account statement is exported and sent, and
 * the card's own statement only turns up days or weeks later. Nothing about the
 * link depends on that gap — what has to be close together is the two rows'
 * booking dates, not the days they were uploaded.
 */
describe('a counterpart statement that arrives after the first was sent', () => {
  let h: Harness;
  let checkingId: number;

  beforeEach(async () => {
    h = harness();
    checkingId = (await upload(h.app, statementBytes(CHECKING), 'movimientos-3.xls'))[0]!.fileId;
    h.repo.learnIdentity({ kind: 'pan', value: CARD_PAN, accountId: 'card', origin: 'user' });
  });

  const sendCardStatement = async (bookedOn: string) => {
    const card = [
      ...header(['Fecha', 'Concepto', 'Importe'], null),
      [bookedOn, 'ABONO EN TARJETA DE CREDITO', 2800],
    ];
    const fileId = (await upload(h.app, statementBytes(card), 'movimientos-4.xls'))[0]!.fileId;
    await h.app.inject({
      method: 'POST',
      url: `/api/files/${fileId}/account`,
      payload: { accountId: 'card', remember: false },
    });
    return {
      fileId,
      result: (await h.app.inject({ method: 'POST', url: `/api/files/${fileId}/push` })).json<{
        linkedTransfers: number;
      }>(),
    };
  };

  const transfersOf = async (fileId: number) =>
    (await h.app.inject({ url: `/api/files/${fileId}` })).json<{ transfers: TransferView[] }>()
      .transfers;

  it('links on the second send, with no need to touch the first file again', async () => {
    const sent = (
      await h.app.inject({ method: 'POST', url: `/api/files/${checkingId}/push` })
    ).json<{ linkedTransfers: number }>();
    expect(sent.linkedTransfers).toBe(0);
    // Alone, the row is a leg with nobody to pair with, and says so.
    expect(await transfersOf(checkingId)).toMatchObject([{ linkState: 'no_counterpart' }]);

    const { result } = await sendCardStatement('19/08/2026');

    expect(result.linkedTransfers).toBe(1);
    // The file that was sent first is now part of a transfer, untouched since.
    expect(await transfersOf(checkingId)).toMatchObject([{ linkState: 'linked' }]);
  });

  it('still links a pair Actual itself would not have merged', async () => {
    // Ten days apart: past Actual's +/-7 fuzzy window, inside our +/-12. The
    // warning is about importing, not about linking — this still becomes one
    // transfer.
    await h.app.inject({ method: 'POST', url: `/api/files/${checkingId}/push` });
    const { fileId, result } = await sendCardStatement('28/08/2026');

    expect(result.linkedTransfers).toBe(1);
    expect(await transfersOf(fileId)).toMatchObject([
      { linkState: 'linked', deltaDays: -10, beyondMergeWindow: true },
    ]);
  });

  it('does not pair legs booked too far apart to be the same movement', async () => {
    // Twenty days is outside the tolerance, so this is not called a pair at all
    // rather than being linked on a guess. The row keeps the payee rule, which
    // is the only thing that can still help there.
    await h.app.inject({ method: 'POST', url: `/api/files/${checkingId}/push` });
    const { result } = await sendCardStatement('07/09/2026');

    expect(result.linkedTransfers).toBe(0);
    expect(await transfersOf(checkingId)).toMatchObject([
      { linkState: 'no_counterpart', counterpartRowId: null, token: CARD_PAN },
    ]);
  });
});

describe('feedback for an upload', () => {
  it('says what identical bytes were already imported as', async () => {
    const h = harness();
    const first = (await upload(h.app, statementBytes(CHECKING), 'movimientos-3.xls'))[0]!;
    expect(first).toMatchObject({ duplicate: false, status: 'matched', previousFilename: null });
    expect(first.rowCount).toBe(2);

    // The same export, saved under a different name — which is exactly how a
    // second copy of one file usually arrives.
    const again = (await upload(h.app, statementBytes(CHECKING), 'movimientos-3 (1).xls'))[0]!;
    expect(again).toMatchObject({
      fileId: first.fileId,
      duplicate: true,
      previousFilename: 'movimientos-3.xls',
    });
    expect(again.previousFilename).not.toBe(again.filename);
  });

  it('names a file it could not read rather than leaving it silent', async () => {
    const h = harness();
    const [outcome] = await upload(h.app, Buffer.from('this is not a workbook'), 'broken.xls');

    expect(outcome).toMatchObject({ status: 'parse_failed', duplicate: false });
    expect(outcome?.fileId).toBeGreaterThan(0);
  });
});
