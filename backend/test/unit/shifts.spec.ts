import { fromIsoDate } from '../../src/common/date.utils';
import { DayType } from '../../src/scheduling/scheduling.types';
import {
  DEFAULT_SHIFT_CONFIG,
  ShiftConfig,
  ShiftDay,
  dayCategory,
  shiftFromRange,
} from '../../src/scheduling/shift-config';
import {
  SHIFTS_2027_FROM_YEAR,
  guardiaShiftDetails,
  refuerzoShiftDetails,
  usesShifts2027,
} from '../../src/scheduling/shifts';

function shiftDay(iso: string, options: { holiday?: boolean; special?: boolean } = {}): ShiftDay {
  const date = fromIsoDate(iso);
  const publicHoliday = Boolean(options.holiday || options.special);
  const weekday = date.getUTCDay();
  const dayType: DayType = publicHoliday || weekday === 0 ? 'holiday' : weekday === 6 ? 'saturday' : 'weekday';
  return { date, dayType, publicHoliday, specialHoliday: Boolean(options.special) };
}

const HORARIO = (durationHours: number, shiftStart: string, shiftEnd: string) => ({
  durationHours,
  shiftStart,
  shiftEnd,
});

describe('SHIFTS_2027_FROM_YEAR', () => {
  it('vale 2027', () => {
    expect(SHIFTS_2027_FROM_YEAR).toBe(2027);
  });
});

describe('usesShifts2027 (por periodo)', () => {
  it('el periodo 2026-2027 usa los horarios antiguos en todos sus días, también en enero de 2027', () => {
    expect(usesShifts2027(fromIsoDate('2026-02-01'))).toBe(false);
    expect(usesShifts2027(fromIsoDate('2027-01-31'))).toBe(false);
  });

  it('desde el periodo 2027-2028, la configuración del equipo', () => {
    expect(usesShifts2027(fromIsoDate('2027-02-01'))).toBe(true);
    expect(usesShifts2027(fromIsoDate('2028-01-31'))).toBe(true);
  });
});

describe('dayCategory', () => {
  it.each([
    ['2027-02-01', {}, 'weekday'],
    ['2027-02-04', {}, 'weekday'],
    ['2027-02-05', {}, 'friday'],
    ['2027-02-06', {}, 'saturday'],
    ['2027-02-07', {}, 'sunday'],
    ['2027-10-12', { holiday: true }, 'holiday'],
    ['2027-05-01', { holiday: true }, 'holiday'], // sábado festivo
    ['2027-08-15', { holiday: true }, 'holiday'], // domingo festivo
    ['2027-12-25', { special: true }, 'special_holiday'], // sábado y festivo especial
    ['2027-12-24', { special: true }, 'special_holiday'],
  ] as const)('%s %j es %s', (iso, options, expected) => {
    expect(dayCategory(shiftDay(iso, options))).toBe(expected);
  });

  it('un día sin publicHoliday de tipo festivo que no es domingo cuenta como festivo', () => {
    const day: ShiftDay = { date: fromIsoDate('2027-10-12'), dayType: 'holiday' };
    expect(dayCategory(day)).toBe('holiday');
  });
});

describe('shiftFromRange', () => {
  it('un rango dentro del mismo día no lleva sufijo', () => {
    expect(shiftFromRange({ start: '10:00', end: '22:00' })).toEqual(HORARIO(12, '10:00', '22:00'));
  });

  it('un fin anterior al inicio termina al día siguiente', () => {
    expect(shiftFromRange({ start: '15:00', end: '08:00' })).toEqual(HORARIO(17, '15:00', '08:00+1'));
  });

  it('inicio igual a fin son 24h', () => {
    expect(shiftFromRange({ start: '09:00', end: '09:00' })).toEqual(HORARIO(24, '09:00', '09:00+1'));
  });
});

describe('guardiaShiftDetails (desde el periodo 2027-2028, configuración por defecto)', () => {
  it.each([
    ['lunes', '2027-02-01', {}, HORARIO(17, '15:00', '08:00+1')],
    ['jueves', '2027-02-04', {}, HORARIO(17, '15:00', '08:00+1')],
    ['viernes', '2027-02-05', {}, HORARIO(18, '15:00', '09:00+1')],
    ['sábado', '2027-02-06', {}, HORARIO(24, '09:00', '09:00+1')],
    ['domingo', '2027-02-07', {}, HORARIO(23, '09:00', '08:00+1')],
    ['festivo entre semana', '2027-10-12', { holiday: true }, HORARIO(23, '09:00', '08:00+1')],
    // 1 de mayo de 2027 es sábado y festivo: manda la categoría festivo, no sábado.
    ['sábado festivo', '2027-05-01', { holiday: true }, HORARIO(23, '09:00', '08:00+1')],
    ['domingo festivo', '2027-08-15', { holiday: true }, HORARIO(23, '09:00', '08:00+1')],
    ['festivo especial en sábado', '2027-12-25', { special: true }, HORARIO(23, '09:00', '08:00+1')],
  ])('%s', (_name, iso, options, expected) => {
    expect(guardiaShiftDetails(shiftDay(iso, options), DEFAULT_SHIFT_CONFIG)).toEqual(expected);
  });
});

describe('guardiaShiftDetails (antes del periodo 2027-2028, sin cambios)', () => {
  it('un viernes de enero de 2027 (periodo 2026-2027) sigue en 17h e ignora la configuración', () => {
    const config = customConfig();
    config.friday.guardia = { start: '14:00', end: '10:00' };
    expect(guardiaShiftDetails(shiftDay('2027-01-29'), config)).toEqual(HORARIO(17, '15:00', '08:00+1'));
  });

  it('viernes laborable sigue en 17h', () => {
    expect(guardiaShiftDetails(shiftDay('2026-01-02'), DEFAULT_SHIFT_CONFIG)).toEqual(HORARIO(17, '15:00', '08:00+1'));
  });

  it('sábado sigue en 18h', () => {
    expect(guardiaShiftDetails(shiftDay('2026-01-03'), DEFAULT_SHIFT_CONFIG)).toEqual(HORARIO(18, '15:00', '09:00+1'));
  });

  it('festivo sigue en 23h', () => {
    expect(guardiaShiftDetails(shiftDay('2026-01-06', { holiday: true }), DEFAULT_SHIFT_CONFIG)).toEqual(
      HORARIO(23, '09:00', '08:00+1'),
    );
  });

  it('ignora la configuración del equipo', () => {
    expect(guardiaShiftDetails(shiftDay('2026-01-03'), customConfig())).toEqual(HORARIO(18, '15:00', '09:00+1'));
  });
});

describe('refuerzoShiftDetails (desde el periodo 2027-2028, configuración por defecto)', () => {
  it.each([
    ['lunes a viernes', '2027-02-05', {}, HORARIO(7, '15:00', '22:00')],
    ['sábado', '2027-02-06', {}, HORARIO(12, '10:00', '22:00')],
    ['domingo', '2027-02-07', {}, HORARIO(12, '10:00', '22:00')],
    ['festivo entre semana', '2027-10-12', { holiday: true }, HORARIO(12, '10:00', '22:00')],
    ['sábado festivo', '2027-05-01', { holiday: true }, HORARIO(12, '10:00', '22:00')],
    ['festivo especial', '2027-12-25', { special: true }, HORARIO(12, '10:00', '22:00')],
  ])('%s', (_name, iso, options, expected) => {
    expect(refuerzoShiftDetails(shiftDay(iso, options), DEFAULT_SHIFT_CONFIG)).toEqual(expected);
  });
});

describe('refuerzoShiftDetails (antes del periodo 2027-2028, sin cambios)', () => {
  it('un sábado de enero de 2027 (periodo 2026-2027) sigue en 7h', () => {
    expect(refuerzoShiftDetails(shiftDay('2027-01-30'), customConfig())).toEqual(HORARIO(7, '15:00', '22:00'));
  });

  it('sábado sigue en 7h', () => {
    expect(refuerzoShiftDetails(shiftDay('2026-01-03'), DEFAULT_SHIFT_CONFIG)).toEqual(HORARIO(7, '15:00', '22:00'));
  });

  it('festivo sigue en 12h', () => {
    expect(refuerzoShiftDetails(shiftDay('2026-01-06', { holiday: true }), DEFAULT_SHIFT_CONFIG)).toEqual(
      HORARIO(12, '10:00', '22:00'),
    );
  });

  it('ignora la configuración del equipo', () => {
    expect(refuerzoShiftDetails(shiftDay('2026-01-03'), customConfig())).toEqual(HORARIO(7, '15:00', '22:00'));
  });
});

function customConfig(): ShiftConfig {
  const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
  config.saturday.refuerzo = { start: '09:00', end: '15:00' };
  config.saturday.guardia = { start: '08:00', end: '20:00' };
  return config;
}

describe('configuración personalizada (desde el periodo 2027-2028)', () => {
  it('el refuerzo de sábado de 09:00 a 15:00 dura 6h', () => {
    expect(refuerzoShiftDetails(shiftDay('2027-02-06'), customConfig())).toEqual(HORARIO(6, '09:00', '15:00'));
  });

  it('el refuerzo de sábado de 09:00 a 22:00 dura 13h', () => {
    const config = customConfig();
    config.saturday.refuerzo = { start: '09:00', end: '22:00' };
    expect(refuerzoShiftDetails(shiftDay('2027-02-06'), config)).toEqual(HORARIO(13, '09:00', '22:00'));
  });

  it('la guardia sale de la configuración de la categoría', () => {
    expect(guardiaShiftDetails(shiftDay('2027-02-06'), customConfig())).toEqual(HORARIO(12, '08:00', '20:00'));
  });

  it('cambiar el sábado no toca el viernes', () => {
    expect(refuerzoShiftDetails(shiftDay('2027-02-05'), customConfig())).toEqual(HORARIO(7, '15:00', '22:00'));
  });
});
