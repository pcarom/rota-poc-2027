import {
  PERIOD_START_MONTH,
  isInPeriod,
  periodBounds,
  periodLabel,
  periodOf,
} from '../../src/common/period';

describe('Periodo del cuadrante (de febrero a enero)', () => {
  it('empieza en febrero', () => {
    expect(PERIOD_START_MONTH).toBe(2);
  });

  it('periodBounds va del 1 de febrero de Y al 31 de enero de Y+1', () => {
    expect(periodBounds(2027)).toEqual({ start: '2027-02-01', end: '2028-01-31' });
    expect(periodBounds(2026)).toEqual({ start: '2026-02-01', end: '2027-01-31' });
  });

  it('periodOf: enero pertenece al periodo del año anterior; febrero, al del año de la fecha', () => {
    expect(periodOf('2027-01-31')).toBe(2026);
    expect(periodOf('2027-02-01')).toBe(2027);
    expect(periodOf('2027-12-31')).toBe(2027);
    expect(periodOf('2028-01-01')).toBe(2027);
    expect(periodOf('2028-02-29')).toBe(2028);
  });

  it('isInPeriod incluye los dos extremos y nada fuera de ellos', () => {
    expect(isInPeriod('2027-02-01', 2027)).toBe(true);
    expect(isInPeriod('2028-01-31', 2027)).toBe(true);
    expect(isInPeriod('2027-01-31', 2027)).toBe(false);
    expect(isInPeriod('2028-02-01', 2027)).toBe(false);
  });

  it('periodLabel une el año de inicio y el siguiente', () => {
    expect(periodLabel(2027)).toBe('2027-2028');
    expect(periodLabel(2026)).toBe('2026-2027');
  });
});
