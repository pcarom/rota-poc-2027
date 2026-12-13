import { isOnVacation, normaliseVacations, vacationDaysForYear } from '../../src/scheduling/vacations';

describe('normaliseVacations', () => {
  it('devuelve una lista vacía si no hay periodos', () => {
    expect(normaliseVacations([])).toEqual([]);
  });

  it('ordena los periodos por inicio', () => {
    expect(
      normaliseVacations([
        { start: '2027-08-10', end: '2027-08-12' },
        { start: '2027-03-01', end: '2027-03-05' },
      ]),
    ).toEqual([
      { start: '2027-03-01', end: '2027-03-05' },
      { start: '2027-08-10', end: '2027-08-12' },
    ]);
  });

  it('fusiona periodos solapados', () => {
    expect(
      normaliseVacations([
        { start: '2027-08-01', end: '2027-08-10' },
        { start: '2027-08-05', end: '2027-08-15' },
        { start: '2027-08-06', end: '2027-08-08' },
      ]),
    ).toEqual([{ start: '2027-08-01', end: '2027-08-15' }]);
  });

  it('fusiona periodos contiguos, también entre meses y años', () => {
    expect(
      normaliseVacations([
        { start: '2027-09-01', end: '2027-09-03' },
        { start: '2027-08-25', end: '2027-08-31' },
        { start: '2027-12-30', end: '2027-12-31' },
        { start: '2028-01-01', end: '2028-01-02' },
      ]),
    ).toEqual([
      { start: '2027-08-25', end: '2027-09-03' },
      { start: '2027-12-30', end: '2028-01-02' },
    ]);
  });

  it('no fusiona periodos separados por un día libre', () => {
    expect(
      normaliseVacations([
        { start: '2027-08-01', end: '2027-08-03' },
        { start: '2027-08-05', end: '2027-08-06' },
      ]),
    ).toHaveLength(2);
  });

  it('no modifica la lista recibida', () => {
    const input = [
      { start: '2027-08-10', end: '2027-08-12' },
      { start: '2027-08-01', end: '2027-08-03' },
    ];
    normaliseVacations(input);
    expect(input[0].start).toBe('2027-08-10');
  });
});

describe('vacationDaysForYear', () => {
  it('indexa por profesional los días de cada periodo, ambos extremos incluidos', () => {
    const days = vacationDaysForYear(
      [{ id: 'a', vacations: [{ start: '2027-08-01', end: '2027-08-03' }] }, { id: 'b' }],
      2027,
    );
    expect([...(days.get('a') ?? [])]).toEqual(['2027-08-01', '2027-08-02', '2027-08-03']);
    expect(days.has('b')).toBe(false);
  });

  it('sólo incluye las fechas del año pedido cuando el periodo cruza años', () => {
    const doctors = [{ id: 'a', vacations: [{ start: '2026-12-30', end: '2027-01-02' }] }];
    expect([...(vacationDaysForYear(doctors, 2026).get('a') ?? [])]).toEqual(['2026-12-30', '2026-12-31']);
    expect([...(vacationDaysForYear(doctors, 2027).get('a') ?? [])]).toEqual(['2027-01-01', '2027-01-02']);
    expect(vacationDaysForYear(doctors, 2028).has('a')).toBe(false);
  });

  it('ignora periodos de otros años', () => {
    expect(vacationDaysForYear([{ id: 'a', vacations: [{ start: '2025-08-01', end: '2025-08-10' }] }], 2027).size).toBe(0);
  });
});

describe('isOnVacation', () => {
  const days = vacationDaysForYear([{ id: 'a', vacations: [{ start: '2027-08-01', end: '2027-08-02' }] }], 2027);

  it('indica si el profesional está de vacaciones ese día', () => {
    expect(isOnVacation(days, 'a', '2027-08-02')).toBe(true);
    expect(isOnVacation(days, 'a', '2027-08-03')).toBe(false);
  });

  it('un profesional sin vacaciones o desconocido nunca está de vacaciones', () => {
    expect(isOnVacation(days, 'b', '2027-08-01')).toBe(false);
    expect(isOnVacation(new Map(), 'a', '2027-08-01')).toBe(false);
  });
});
