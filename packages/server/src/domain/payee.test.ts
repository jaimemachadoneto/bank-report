import { describe, expect, it } from 'vitest';
import { buildNote, cleanPayee } from './payee.js';

describe('cleanPayee', () => {
  it('strips a format-level prefix but keeps the merchant', () => {
    expect(cleanPayee('COMPRA EN LIDL RUB -MIRASOL').payeeName).toBe('LIDL RUB -MIRASOL');
    expect(cleanPayee('CARD-APPLE.COM/BILL').payeeName).toBe('APPLE.COM/BILL');
    expect(cleanPayee('RECIBO ENDESA ENERGIA').payeeName).toBe('ENDESA ENERGIA');
  });

  it('pulls a transfer reference out into the note', () => {
    const cleaned = cleanPayee('TRF.EX-100000001 DE NOMBRE APELLIDO');
    expect(cleaned.payeeName).toBe('NOMBRE APELLIDO');
    expect(cleaned.reference).toBe('100000001');
  });

  it('never leaves a bare card number as the payee', () => {
    const cleaned = cleanPayee('TARJ.CRDTO 4111111111111111');
    expect(cleaned.payeeName).toBe('Recibo tarjeta');
    expect(cleaned.reference).toBe('···1111');
  });

  it('never leaves a bare loan number as the payee', () => {
    expect(cleanPayee('CUOTA PTMO 853464942-1').payeeName).toBe('Cuota prestamo');
  });

  it('masks a card number rather than copying it into a note', () => {
    expect(cleanPayee('TRASPASO A 4111111111111111').reference).toBe('···1111');
  });

  it('leaves an unrecognised concept alone', () => {
    expect(cleanPayee('ALGO RARO DEL BANCO').payeeName).toBe('ALGO RARO DEL BANCO');
  });

  it('collapses runaway padding whitespace', () => {
    expect(cleanPayee('RECIBO SECURITAS      ').payeeName).toBe('SECURITAS');
  });
});

describe('buildNote', () => {
  it('says nothing when there is nothing to say', () => {
    expect(buildNote({ reference: null, valueDateNote: null })).toBeNull();
  });

  it('joins a reference and a value date', () => {
    expect(buildNote({ reference: '123', valueDateNote: 'Valor: 01/09/2026' })).toBe(
      'Ref. 123 · Valor: 01/09/2026',
    );
  });
});
