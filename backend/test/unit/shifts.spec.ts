import { fromIsoDate } from '../../src/common/date.utils';
import { DayType } from '../../src/scheduling/scheduling.types';
import {
  DAY_CATEGORIES,
  DEFAULT_SHIFT_CONFIG,
  LegacyShiftConfig,
  ShiftConfig,
  ShiftDay,
  dayCategory,
  normaliseShiftConfig,
  shiftFromRange,
} from '../../src/scheduling/shift-config';
import {
  SHIFTS_2027_FROM_YEAR,
  dayShifts,
  refuerzoShiftToAdd,
  usesShifts2027,
} from '../../src/scheduling/shifts';
import { classifyDay } from '../../src/holidays/holidays.service';

interface DayOptions {
  holiday?: boolean;
  special?: boolean;
  consecutive?: boolean;
}

function shiftDay(iso: string, options: DayOptions = {}): ShiftDay {
  const date = fromIsoDate(iso);
  const publicHoliday = Boolean(options.holiday || options.special);
  const weekday = date.getUTCDay();
  const dayType: DayType = publicHoliday || weekday === 0 ? 'holiday' : weekday === 6 ? 'saturday' : 'weekday';
  return {
    date,
    dayType,
    publicHoliday,
    specialHoliday: Boolean(options.special),
    consecutiveHoliday: Boolean(options.consecutive),
  };
}

// Las guardias AC y AP del día, que por defecto son una de cada grupo con el mismo horario.
function guardiaShift(day: ShiftDay, config: ShiftConfig) {
  const { ac, ap } = dayShifts(day, config);
  expect(ac).toHaveLength(1);
  expect(ap).toEqual(ac);
  return ac[0];
}

const refuerzoShift = (day: ShiftDay, config: ShiftConfig) => dayShifts(day, config).refuerzos[0];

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
    ['2027-10-13', { holiday: true, consecutive: true }, 'consecutive_holiday'],
    ['2027-05-02', { consecutive: true }, 'consecutive_holiday'], // domingo tras sábado festivo
    ['2027-12-25', { special: true, consecutive: true }, 'special_holiday'], // gana el festivo especial
  ] as const)('%s %j es %s', (iso, options, expected) => {
    expect(dayCategory(shiftDay(iso, options))).toBe(expected);
  });

  it('un día sin publicHoliday de tipo festivo que no es domingo cuenta como festivo', () => {
    const day: ShiftDay = { date: fromIsoDate('2027-10-12'), dayType: 'holiday' };
    expect(dayCategory(day)).toBe('holiday');
  });
});

describe('dayCategory con la clasificación del calendario', () => {
  const categoryOf = (iso: string, holidays: string[] = []) =>
    dayCategory(classifyDay(fromIsoDate(iso), new Set(holidays.map(fromIsoDate))));

  it('sábado festivo y domingo: el sábado es festivo y el domingo, segundo festivo consecutivo', () => {
    expect(categoryOf('2027-05-01', ['2027-05-01'])).toBe('holiday');
    expect(categoryOf('2027-05-02', ['2027-05-01'])).toBe('consecutive_holiday');
    expect(categoryOf('2027-05-09', ['2027-05-01'])).toBe('sunday');
  });

  it('un lunes festivo sigue al domingo, y el tercer festivo seguido también es consecutivo', () => {
    expect(categoryOf('2027-12-06', ['2027-12-06', '2027-12-07'])).toBe('consecutive_holiday');
    expect(categoryOf('2027-12-07', ['2027-12-06', '2027-12-07'])).toBe('consecutive_holiday');
    expect(categoryOf('2027-12-08', ['2027-12-06', '2027-12-07'])).toBe('weekday');
  });

  it('el 25 de diciembre y el 1 de enero siguen a otro festivo, pero son festivos especiales', () => {
    expect(classifyDay(fromIsoDate('2027-12-25'), new Set()).consecutiveHoliday).toBe(true);
    expect(categoryOf('2027-12-25')).toBe('special_holiday');
    expect(classifyDay(fromIsoDate('2028-01-01'), new Set()).consecutiveHoliday).toBe(true);
    expect(categoryOf('2028-01-01')).toBe('special_holiday');
  });

  it('el 26 de diciembre festivo es el segundo festivo consecutivo tras el 25', () => {
    expect(categoryOf('2028-12-26', ['2028-12-26'])).toBe('consecutive_holiday');
  });

  it('el 1 de febrero festivo mira el 31 de enero, aunque sea del periodo anterior', () => {
    // El 1 de febrero de 2028 es martes.
    expect(categoryOf('2028-02-01', ['2028-01-31', '2028-02-01'])).toBe('consecutive_holiday');
    expect(categoryOf('2028-02-01', ['2028-02-01'])).toBe('holiday');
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

describe('dayShifts, guardia (desde el periodo 2027-2028, configuración por defecto)', () => {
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
    expect(guardiaShift(shiftDay(iso, options), DEFAULT_SHIFT_CONFIG)).toEqual(expected);
  });
});

describe('dayShifts, guardia (antes del periodo 2027-2028, sin cambios)', () => {
  it('un viernes de enero de 2027 (periodo 2026-2027) sigue en 17h e ignora la configuración', () => {
    const config = customConfig();
    config.friday.ac = [{ start: '14:00', end: '10:00' }];
    expect(guardiaShift(shiftDay('2027-01-29'), config)).toEqual(HORARIO(17, '15:00', '08:00+1'));
  });

  it('viernes laborable sigue en 17h', () => {
    expect(guardiaShift(shiftDay('2026-01-02'), DEFAULT_SHIFT_CONFIG)).toEqual(HORARIO(17, '15:00', '08:00+1'));
  });

  it('sábado sigue en 18h', () => {
    expect(guardiaShift(shiftDay('2026-01-03'), DEFAULT_SHIFT_CONFIG)).toEqual(HORARIO(18, '15:00', '09:00+1'));
  });

  it('festivo sigue en 23h', () => {
    expect(guardiaShift(shiftDay('2026-01-06', { holiday: true }), DEFAULT_SHIFT_CONFIG)).toEqual(
      HORARIO(23, '09:00', '08:00+1'),
    );
  });

  it('ignora la configuración del equipo', () => {
    expect(guardiaShift(shiftDay('2026-01-03'), customConfig())).toEqual(HORARIO(18, '15:00', '09:00+1'));
  });
});

describe('dayShifts, refuerzo (desde el periodo 2027-2028, configuración por defecto)', () => {
  it.each([
    ['lunes a viernes', '2027-02-05', {}, HORARIO(7, '15:00', '22:00')],
    ['sábado', '2027-02-06', {}, HORARIO(12, '10:00', '22:00')],
    ['domingo', '2027-02-07', {}, HORARIO(12, '10:00', '22:00')],
    ['festivo entre semana', '2027-10-12', { holiday: true }, HORARIO(12, '10:00', '22:00')],
    ['sábado festivo', '2027-05-01', { holiday: true }, HORARIO(12, '10:00', '22:00')],
    ['festivo especial', '2027-12-25', { special: true }, HORARIO(12, '10:00', '22:00')],
  ])('%s', (_name, iso, options, expected) => {
    expect(refuerzoShift(shiftDay(iso, options), DEFAULT_SHIFT_CONFIG)).toEqual(expected);
  });
});

describe('dayShifts, refuerzo (antes del periodo 2027-2028, sin cambios)', () => {
  it('un sábado de enero de 2027 (periodo 2026-2027) sigue en 7h', () => {
    expect(refuerzoShift(shiftDay('2027-01-30'), customConfig())).toEqual(HORARIO(7, '15:00', '22:00'));
  });

  it('sábado sigue en 7h', () => {
    expect(refuerzoShift(shiftDay('2026-01-03'), DEFAULT_SHIFT_CONFIG)).toEqual(HORARIO(7, '15:00', '22:00'));
  });

  it('festivo sigue en 12h', () => {
    expect(refuerzoShift(shiftDay('2026-01-06', { holiday: true }), DEFAULT_SHIFT_CONFIG)).toEqual(
      HORARIO(12, '10:00', '22:00'),
    );
  });

  it('ignora la configuración del equipo', () => {
    expect(refuerzoShift(shiftDay('2026-01-03'), customConfig())).toEqual(HORARIO(7, '15:00', '22:00'));
  });
});

function customConfig(): ShiftConfig {
  const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
  config.saturday.refuerzos = [{ start: '09:00', end: '15:00' }];
  config.saturday.ac = [{ start: '08:00', end: '20:00' }];
  config.saturday.ap = [{ start: '08:00', end: '20:00' }];
  return config;
}

describe('configuración personalizada (desde el periodo 2027-2028)', () => {
  it('el refuerzo de sábado de 09:00 a 15:00 dura 6h', () => {
    expect(refuerzoShift(shiftDay('2027-02-06'), customConfig())).toEqual(HORARIO(6, '09:00', '15:00'));
  });

  it('el refuerzo de sábado de 09:00 a 22:00 dura 13h', () => {
    const config = customConfig();
    config.saturday.refuerzos = [{ start: '09:00', end: '22:00' }];
    expect(refuerzoShift(shiftDay('2027-02-06'), config)).toEqual(HORARIO(13, '09:00', '22:00'));
  });

  it('la guardia sale de la configuración de la categoría', () => {
    expect(guardiaShift(shiftDay('2027-02-06'), customConfig())).toEqual(HORARIO(12, '08:00', '20:00'));
  });

  it('cambiar el sábado no toca el viernes', () => {
    expect(refuerzoShift(shiftDay('2027-02-05'), customConfig())).toEqual(HORARIO(7, '15:00', '22:00'));
  });
});

describe('dayShifts: número de turnos', () => {
  const counts = (day: ShiftDay, config: ShiftConfig = DEFAULT_SHIFT_CONFIG) => {
    const { ac, ap, refuerzos } = dayShifts(day, config);
    return [ac.length, ap.length, refuerzos.length];
  };

  it('por defecto: una guardia de cada grupo y 1 refuerzo, 2 en festivo especial y en el segundo consecutivo', () => {
    expect(counts(shiftDay('2027-02-01'))).toEqual([1, 1, 1]);
    expect(counts(shiftDay('2027-02-06'))).toEqual([1, 1, 1]);
    expect(counts(shiftDay('2027-10-12', { holiday: true }))).toEqual([1, 1, 1]);
    expect(counts(shiftDay('2027-10-13', { holiday: true, consecutive: true }))).toEqual([1, 1, 2]);
    expect(counts(shiftDay('2027-12-24', { special: true }))).toEqual([1, 1, 2]);
  });

  it('antes del periodo 2027-2028 ignora la configuración: 2 refuerzos en festivo especial y en el segundo consecutivo', () => {
    const config = customConfig();
    for (const category of DAY_CATEGORIES) {
      config[category] = { ac: [], ap: [], refuerzos: [] };
    }
    expect(counts(shiftDay('2026-03-10'), config)).toEqual([1, 1, 1]);
    expect(counts(shiftDay('2026-10-12', { holiday: true, consecutive: true }), config)).toEqual([1, 1, 2]);
    expect(counts(shiftDay('2027-01-06', { special: true }), config)).toEqual([1, 1, 2]);
  });

  it('cada papel tiene sus propios turnos y horarios, en el orden configurado', () => {
    const config = customConfig();
    config.weekday = {
      ac: [{ start: '08:00', end: '14:00' }, { start: '20:00', end: '08:00' }],
      ap: [],
      refuerzos: [{ start: '15:00', end: '22:00' }, { start: '10:00', end: '14:00' }, { start: '10:00', end: '14:00' }],
    };
    expect(dayShifts(shiftDay('2027-02-01'), config)).toEqual({
      ac: [HORARIO(6, '08:00', '14:00'), HORARIO(12, '20:00', '08:00+1')],
      ap: [],
      refuerzos: [HORARIO(7, '15:00', '22:00'), HORARIO(4, '10:00', '14:00'), HORARIO(4, '10:00', '14:00')],
    });
  });
});

describe('refuerzoShiftToAdd', () => {
  const config = customConfig();
  config.weekday.refuerzos = [{ start: '10:00', end: '14:00' }, { start: '15:00', end: '22:00' }, { start: '15:00', end: '22:00' }];
  config.friday.refuerzos = [];
  const day = shiftDay('2027-02-01');
  const morning = { shiftStart: '10:00', shiftEnd: '14:00' };
  const evening = { shiftStart: '15:00', shiftEnd: '22:00' };

  it('toma la primera plaza configurada que no esté cubierta', () => {
    expect(refuerzoShiftToAdd(day, config, [])).toEqual(HORARIO(4, '10:00', '14:00'));
    expect(refuerzoShiftToAdd(day, config, [morning])).toEqual(HORARIO(7, '15:00', '22:00'));
    expect(refuerzoShiftToAdd(day, config, [evening])).toEqual(HORARIO(4, '10:00', '14:00'));
  });

  it('dos plazas con el mismo horario son dos plazas', () => {
    const partial = structuredClone(config);
    partial.weekday.refuerzos = [{ start: '15:00', end: '22:00' }, { start: '15:00', end: '22:00' }, { start: '10:00', end: '14:00' }];
    expect(refuerzoShiftToAdd(day, partial, [evening])).toEqual(HORARIO(7, '15:00', '22:00'));
    expect(refuerzoShiftToAdd(day, partial, [evening, evening])).toEqual(HORARIO(4, '10:00', '14:00'));
  });

  it('con todas cubiertas, la primera configurada', () => {
    expect(refuerzoShiftToAdd(day, config, [evening, morning, evening])).toEqual(HORARIO(4, '10:00', '14:00'));
  });

  it('en un día sin refuerzos configurados, el primero por defecto de su categoría', () => {
    expect(refuerzoShiftToAdd(shiftDay('2027-02-05'), config, [])).toEqual(HORARIO(7, '15:00', '22:00'));
  });
});

describe('normaliseShiftConfig', () => {
  const legacyConfig = (): LegacyShiftConfig => ({
    weekday: { guardia: { start: '15:00', end: '08:00' }, refuerzo: { start: '15:00', end: '22:00' }, refuerzos: 1 },
    friday: { guardia: { start: '15:00', end: '09:00' }, refuerzo: { start: '15:00', end: '22:00' }, refuerzos: 1 },
    saturday: { guardia: { start: '09:00', end: '09:00' }, refuerzo: { start: '10:00', end: '22:00' }, refuerzos: 1 },
    sunday: { guardia: { start: '09:00', end: '08:00' }, refuerzo: { start: '10:00', end: '22:00' }, refuerzos: 1 },
    holiday: { guardia: { start: '09:00', end: '08:00' }, refuerzo: { start: '10:00', end: '22:00' }, refuerzos: 1 },
    special_holiday: { guardia: { start: '09:00', end: '08:00' }, refuerzo: { start: '10:00', end: '22:00' }, refuerzos: 2 },
  });

  it('la configuración antigua por defecto pasa a ser la nueva por defecto', () => {
    expect(normaliseShiftConfig(legacyConfig())).toEqual(DEFAULT_SHIFT_CONFIG);
  });

  it('la guardia pasa a AC y AP, los refuerzos se repiten y el segundo festivo sale del festivo con 2 refuerzos', () => {
    const legacy = legacyConfig();
    legacy.saturday = { guardia: { start: '08:00', end: '20:00' }, refuerzo: { start: '09:00', end: '15:00' }, refuerzos: 2 };
    legacy.holiday = { guardia: { start: '08:00', end: '08:00' }, refuerzo: { start: '11:00', end: '21:00' }, refuerzos: 1 };
    const config = normaliseShiftConfig(legacy);

    expect(config.saturday).toEqual({
      ac: [{ start: '08:00', end: '20:00' }],
      ap: [{ start: '08:00', end: '20:00' }],
      refuerzos: [{ start: '09:00', end: '15:00' }, { start: '09:00', end: '15:00' }],
    });
    expect(config.holiday.refuerzos).toEqual([{ start: '11:00', end: '21:00' }]);
    expect(config.consecutive_holiday).toEqual({
      ac: [{ start: '08:00', end: '08:00' }],
      ap: [{ start: '08:00', end: '08:00' }],
      refuerzos: [{ start: '11:00', end: '21:00' }, { start: '11:00', end: '21:00' }],
    });
  });

  it('es idempotente: una configuración nueva no cambia', () => {
    const config = customConfig();
    config.sunday = { ac: [], ap: [], refuerzos: [] };
    expect(normaliseShiftConfig(config)).toEqual(config);
    const converted = normaliseShiftConfig(legacyConfig());
    expect(normaliseShiftConfig(converted)).toEqual(converted);
  });
});
