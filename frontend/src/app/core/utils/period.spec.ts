import { PERIOD_START_MONTH, isInPeriod, periodBounds, periodLabel, periodOf, todayIso } from './period';

describe('period', () => {
  it('el periodo empieza en febrero', () => {
    expect(PERIOD_START_MONTH).toBe(2);
  });

  it('periodBounds va del 1 de febrero de Y al 31 de enero de Y+1', () => {
    expect(periodBounds(2027)).toEqual({ start: '2027-02-01', end: '2028-01-31' });
  });

  it('periodOf: el 31 de enero pertenece al periodo anterior y el 1 de febrero al del año', () => {
    expect(periodOf('2028-01-31')).toBe(2027);
    expect(periodOf('2028-02-01')).toBe(2028);
    expect(periodOf('2027-12-31')).toBe(2027);
    expect(periodOf('2027-01-01')).toBe(2026);
  });

  it('isInPeriod respeta los límites, ambos incluidos', () => {
    expect(isInPeriod('2027-02-01', 2027)).toBe(true);
    expect(isInPeriod('2028-01-31', 2027)).toBe(true);
    expect(isInPeriod('2027-01-31', 2027)).toBe(false);
    expect(isInPeriod('2028-02-01', 2027)).toBe(false);
  });

  it('periodLabel da «2027-2028»', () => {
    expect(periodLabel(2027)).toBe('2027-2028');
    expect(periodLabel(2026)).toBe('2026-2027');
  });
});

describe('todayIso', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('da la fecha local de hoy en ISO', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2028, 0, 5, 23, 30));
    expect(todayIso()).toBe('2028-01-05');
  });
});
