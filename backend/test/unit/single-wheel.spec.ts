import { DEFAULT_SHIFT_CONFIG } from '../../src/scheduling/shift-config';
import {
  AC_POOL_4,
  AP_POOL_12,
  AP_POOL_17,
  HOLIDAYS_2026,
  YEAR_2026,
  toHolidaySet,
} from '../helpers/fixtures';

import { InfeasiblePoolError, generateRota, generateRotas } from '../../src/scheduling/assignment.service';
import { classifyPeriod } from '../../src/holidays/holidays.service';
import { DayInfo, DoctorInput } from '../../src/scheduling/scheduling.types';
import { addDays, toIsoDate } from '../../src/common/date.utils';
import {
  AssignmentInput,
  DaySlots,
  WheelId,
  assignSingleWheel,
  staggeredInitialPointers,
  startsFullWorkWeek,
  wheelForDay,
} from '../../src/scheduling/single-wheel';

function poolOf(size: number): DoctorInput[] {
  return Array.from({ length: size }, (_, i) => ({
    id: `M${i}`,
    name: `Dr. M${i}`,
    department: 'Medicina General',
  }));
}

// Días consecutivos desde `startIso`; `holidays` son festivos oficiales y `specials`, festivos especiales.
function range(startIso: string, count: number, holidays: string[] = [], specials: string[] = []): DayInfo[] {
  return Array.from({ length: count }, (_, i) => {
    const iso = addDays(startIso, i);
    const date = new Date(`${iso}T00:00:00.000Z`);
    const weekday = date.getUTCDay();
    const publicHoliday = holidays.includes(iso) || specials.includes(iso);
    return {
      date,
      dayType: publicHoliday || weekday === 0 ? 'holiday' : weekday === 6 ? 'saturday' : 'weekday',
      publicHoliday,
      specialHoliday: specials.includes(iso),
    };
  });
}

// Elegidos de cada día en orden (guardias y después refuerzos), sin las plazas que quedan sin cubrir.
const ids = (chosen: DaySlots[]) =>
  chosen.map((day) => [...day.guardias, ...day.refuerzos].flatMap((doctor) => (doctor ? [doctor.id] : [])));
// Como `ids` pero plaza a plaza: '-' es una plaza sin cubrir.
const slotIds = (slots: (DoctorInput | undefined)[]) => slots.map((doctor) => doctor?.id ?? '-');

describe('Rueda de cada tipo de día', () => {
  it('wheelForDay: un festivo oficial va a la rueda de festivos aunque caiga en sábado o domingo', () => {
    const wheels = [
      '2026-01-05', // lunes
      '2026-01-10', // sábado
      '2026-01-11', // domingo
    ].map((iso) => wheelForDay(range(iso, 1)[0]));
    expect(wheels).toEqual(['weekday', 'saturday', 'sunday']);

    expect(wheelForDay(range('2026-01-06', 1, ['2026-01-06'])[0])).toBe('holiday'); // martes festivo
    expect(wheelForDay(range('2026-01-10', 1, ['2026-01-10'])[0])).toBe('holiday'); // sábado festivo
    expect(wheelForDay(range('2026-01-11', 1, ['2026-01-11'])[0])).toBe('holiday'); // domingo festivo
  });

  it('staggeredInitialPointers reparte los punteros: 0, ⌊N/4⌋, ⌊2N/4⌋, ⌊3N/4⌋', () => {
    expect(staggeredInitialPointers(4)).toEqual({ weekday: 0, saturday: 1, sunday: 2, holiday: 3 });
    expect(staggeredInitialPointers(17)).toEqual({ weekday: 0, saturday: 4, sunday: 8, holiday: 12 });
  });

  describe('startsFullWorkWeek', () => {
    it('cierto en el lunes de una semana de 5 laborables', () => {
      expect(startsFullWorkWeek(range('2026-01-12', 7), 0)).toBe(true);
    });

    it('falso si no es lunes', () => {
      expect(startsFullWorkWeek(range('2026-01-12', 7), 1)).toBe(false);
    });

    it('falso en una semana con un festivo entre semana', () => {
      // Miércoles 14 de enero festivo: la semana sólo tiene 4 laborables.
      expect(startsFullWorkWeek(range('2026-01-12', 7, ['2026-01-14']), 0)).toBe(false);
    });

    it('falso si la semana no está completa en el calendario (fin de año)', () => {
      // Lunes 28 a jueves 31 de diciembre: el viernes ya es del año siguiente.
      expect(startsFullWorkWeek(range('2026-12-28', 4), 0)).toBe(false);
    });
  });
});

describe('Rueda única de guardias', () => {
  it('sin refuerzos, las guardias recorren una sola rueda todos los días, sea cual sea su tipo', () => {
    // 21 dic 2026 (lunes) → 10 ene 2027: laborables, sábados, domingos, festivos especiales
    // (24, 25 y 31 dic, 1 y 6 ene) y un festivo oficial entre semana (29 dic, forzado).
    const days = range('2026-12-21', 21, ['2026-12-29'], ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2027-01-06']);
    const pool = poolOf(5);

    const result = ids(
      assignSingleWheel({ pool, days, guardiasByDay: days.map(() => 1) }),
    );

    expect(result).toEqual(days.map((_, i) => [pool[i % pool.length].id]));
  });

  it('no aplica la corrección de la resonancia semanal a la rueda de guardias (5 profesionales)', () => {
    // El lunes de una semana completa no salta un puesto: esa corrección es sólo de la rueda de refuerzos.
    const days = range('2026-02-02', 28);
    const pool = poolOf(5);

    const result = ids(
      assignSingleWheel({ pool, days, guardiasByDay: days.map(() => 1) }),
    );

    expect(result).toEqual(days.map((_, i) => [pool[i % 5].id]));
  });

  it('los refuerzos siguen las ruedas por tipo de día, escalonadas y desplazadas ⌊N/2⌋', () => {
    // Con 8 profesionales las ruedas de refuerzo arrancan en: laborables 4, sábados 6, domingos 0,
    // festivos 2. Cada día se prueba suelto (nadie arrastra descanso) y la guardia es M0.
    const pool = poolOf(8);
    const refuerzoOf = (iso: string): string[] =>
      ids(assignSingleWheel({ pool, days: range(iso, 1), guardiasByDay: [1], refuerzosByDay: [1] }))[0];

    expect(refuerzoOf('2026-01-12')).toEqual(['M0', 'M4']); // lunes
    expect(refuerzoOf('2026-01-10')).toEqual(['M0', 'M6']); // sábado
    // Domingo: a la rueda de domingos le toca M0, que ya hace la guardia: se salta y sale M1.
    expect(refuerzoOf('2026-01-11')).toEqual(['M0', 'M1']);
  });

  it('el refuerzo del día anterior hace saltar la guardia, que conserva su turno', () => {
    // 4 profesionales. Domingo 11 ene: guardia M0 (rueda única desde 0) y refuerzo M1 (rueda de
    // domingos desde (2 + ⌊4/2⌋) % 4 = M0, que ya hace la guardia: se salta y sale M1). Lunes: a la rueda única le toca M1, que no ha
    // descansado: se salta con deuda y la guardia es M2; el refuerzo (laborables desde M2)
    // salta a M2, ya elegido, y es M3. Martes: la deuda de M1 se cobra primero.
    const pool = poolOf(4);
    const days = range('2026-01-11', 3);
    const result = ids(assignSingleWheel({ pool, days, guardiasByDay: [1, 1, 1], refuerzosByDay: [1, 1, 1] }));

    expect(result).toEqual([
      ['M0', 'M1'],
      ['M2', 'M3'],
      ['M1', 'M0'],
    ]);
  });

  it('deuda contada: un mismo profesional acumula dos deudas en la rueda y la cola FIFO las cobra antes que el puntero', () => {
    // 5 profesionales, una guardia y un refuerzo al día; festivos el 13, el 15 y el 18 de enero.
    // Sólo se sigue la rueda de refuerzos de laborables (arranca en M2). Con 5 profesionales, el lunes
    // 19 ene (semana completa) el puntero de esa rueda salta un puesto sin deuda (resonancia semanal).
    //  - 12 ene: refuerzo M2.
    //  - 14 ene: toca M3, que ayer hizo el refuerzo festivo: se salta (deuda M3) y sale M4.
    //  - 16 ene: toca M0, que ayer hizo el refuerzo festivo: deuda M0 (cola [M3, M0]); M3 también
    //    trabajó ayer y no puede cobrar; sale M1.
    //  - 19 ene: M3 hace la guardia, así que no cobra; se cobra la deuda de M0 antes que el puntero.
    //  - 20 ene: toca M3, que trabajó ayer: segunda deuda de M3 (cola [M3, M3]); sale M4.
    //  - 21 ene: M3 ya descansó y se le cobra UNA deuda (cola [M3]), antes que el puntero (M0, que hace la guardia).
    //  - 22 ene: toca M0, que ayer hizo la guardia: deuda M0 (cola [M3, M0]); sale M1.
    //  - 23 ene: M3 cobra la segunda deuda, cuando con el puntero (M2, que hace la guardia) no le habría tocado.
    const pool = poolOf(5);
    const days = range('2026-01-12', 12, ['2026-01-13', '2026-01-15', '2026-01-18']);
    const result = ids(assignSingleWheel({ pool, days, guardiasByDay: days.map(() => 1), refuerzosByDay: days.map(() => 1) }));

    expect(result).toEqual([
      ['M0', 'M2'], // 12 ene
      ['M1', 'M3'], // 13 ene
      ['M2', 'M4'], // 14 ene
      ['M3', 'M0'], // 15 ene
      ['M4', 'M1'], // 16 ene
      ['M0', 'M3'], // 17 ene
      ['M1', 'M2'], // 18 ene
      ['M3', 'M0'], // 19 ene
      ['M2', 'M4'], // 20 ene
      ['M0', 'M3'], // 21 ene
      ['M4', 'M1'], // 22 ene
      ['M2', 'M3'], // 23 ene
    ]);
  });

  describe('corrección de la resonancia con grupos múltiplos de 7', () => {
    // Guardia del día i con la corrección: la rueda avanza un puesto sin deuda cada N días.
    const rotated = (i: number, n: number) => `M${((i % n) + Math.floor(i / n)) % n}`;
    const guardias = (n: number, count: number, options?: { breakLapResonance?: boolean }) => {
      const days = range('2026-02-02', count);
      return ids(assignSingleWheel({ pool: poolOf(n), days, guardiasByDay: days.map(() => 1) }, options)).map(
        ([id]) => id,
      );
    };

    it.each([7, 14, 21])('con %i profesionales, cada N días la rueda gira un puesto sin deuda', (n) => {
      const result = guardias(n, 6 * n);
      expect(result).toEqual(result.map((_, i) => rotated(i, n)));
    });

    it.each([7, 14, 21])('con %i profesionales, cada vuelta de N días todos hacen exactamente una guardia', (n) => {
      const result = guardias(n, 6 * n);
      for (let lap = 0; lap < 6; lap += 1) {
        expect(new Set(result.slice(lap * n, (lap + 1) * n)).size).toBe(n);
      }
    });

    it('con 7 profesionales, nadie cae siempre el mismo día de la semana', () => {
      const result = guardias(7, 7 * 8);
      const weekdaysOf = (id: string) =>
        new Set(result.flatMap((doctor, i) => (doctor === id ? [i % 7] : [])));
      for (let doctor = 0; doctor < 7; doctor += 1) {
        expect(weekdaysOf(`M${doctor}`).size).toBeGreaterThan(1);
      }
    });

    it('sin la corrección, con 7 profesionales cada uno cae siempre el mismo día', () => {
      const result = guardias(7, 7 * 8, { breakLapResonance: false });
      expect(result).toEqual(result.map((_, i) => `M${i % 7}`));
    });

    it.each([5, 8, 13])('con %i profesionales (no múltiplo de 7) la rueda no gira', (n) => {
      const result = guardias(n, 6 * n);
      expect(result).toEqual(result.map((_, i) => `M${i % n}`));
    });
  });

  describe('integrado en generateRotas (periodo 2026-2027)', () => {
    const dayClassifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026));

    it('la guardia AC recorre el grupo en el orden recibido, en una sola rueda todo el periodo', () => {
      const { ac } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);

      const guardias = ac.schedule.map(
        (day) => day.doctors.find((doctor) => doctor.role === 'guardia')!.doctorId,
      );
      const order = AC_POOL_4.map((doctor) => doctor.id);
      expect(guardias).toEqual(guardias.map((_, i) => order[i % order.length]));
    });

    it('la guardia AP reparte el periodo con diferencia máxima de 1 entre profesionales y respeta el descanso', () => {
      const { ap } = generateRotas(
        YEAR_2026,
        AC_POOL_4,
        AP_POOL_17,
        dayClassifications, DEFAULT_SHIFT_CONFIG,
      );

      const counts = new Map<string, number>();
      for (const day of ap.schedule) {
        for (const doctor of day.doctors.filter((ref) => ref.role === 'guardia')) {
          counts.set(doctor.doctorId, (counts.get(doctor.doctorId) ?? 0) + 1);
        }
      }
      const values = [...counts.values()];
      expect(counts.size).toBe(AP_POOL_17.length);
      expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);

      const byDate = new Map(ap.schedule.map((day) => [toIsoDate(day.date), day]));
      for (const day of ap.schedule) {
        const next = byDate.get(addDays(toIsoDate(day.date), 1));
        const today = new Set(day.doctors.map((doctor) => doctor.doctorId));
        expect(today.size).toBe(day.doctors.length);
        expect(next?.doctors.some((doctor) => today.has(doctor.doctorId)) ?? false).toBe(false);
      }
    });
  });
});

describe('Corrección de la resonancia semanal con 5 profesionales (rueda de refuerzos de laborables)', () => {
  const five = poolOf(5);
  // De lunes a sábado: cada día una guardia y un refuerzo.
  const days = range('2026-01-12', 70).filter((d) => d.date.getUTCDay() !== 0);
  const refuerzosDeLosViernes = (options?: { breakWeeklyResonance?: boolean }) => {
    const assigned = assignSingleWheel(
      { pool: five, days, guardiasByDay: days.map(() => 1), refuerzosByDay: days.map(() => 1) },
      options,
    );
    return days.flatMap((d, i) => (d.date.getUTCDay() === 5 ? [assigned[i].refuerzos[0]!.id] : []));
  };

  it('con la corrección, el refuerzo de los viernes rota entre varios profesionales', () => {
    expect(new Set(refuerzosDeLosViernes()).size).toBeGreaterThanOrEqual(3);
  });

  it('sin la corrección, el refuerzo de los viernes rota entre menos profesionales', () => {
    const sin = new Set(refuerzosDeLosViernes({ breakWeeklyResonance: false })).size;
    expect(sin).toBeLessThan(new Set(refuerzosDeLosViernes()).size);
  });

  it.each([4, 17])('con %i profesionales el cuadrante es idéntico con o sin la corrección', (n) => {
    const yearDays = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026));
    const input = {
      pool: poolOf(n),
      days: yearDays,
      guardiasByDay: yearDays.map(() => 1),
      refuerzosByDay: yearDays.map(() => 1),
    };
    expect(assignSingleWheel(input)).toEqual(assignSingleWheel(input, { breakWeeklyResonance: false }));
  });
});

describe('Refuerzos y descanso en la rueda única', () => {
  it('el segundo refuerzo toma los dos siguientes de la rueda de festivos', () => {
    // 6 profesionales: la rueda de refuerzos de festivos arranca en (⌊3·6/4⌋ + ⌊6/2⌋) % 6 = 1.
    const result = ids(
      assignSingleWheel({
        pool: poolOf(6),
        days: range('2026-01-06', 1, ['2026-01-06']),
        guardiasByDay: [1],
        refuerzosByDay: [2],
      }),
    );
    expect(result).toEqual([['M0', 'M1', 'M2']]);
  });

  it('descanso blando: completa con no descansados en orden de rueda y sin generar deudas', () => {
    const days = range('2026-01-05', 3);
    // Día 2: sólo M2 descansado; se completa con M0 (siguiente de la rueda).
    // Día 3: sin deudas pendientes, la rueda continúa tras el último tomado.
    const result = ids(assignSingleWheel({ pool: poolOf(3), days, guardiasByDay: [2, 2, 1] }));
    expect(result[0]).toEqual(['M0', 'M1']);
    expect(result[1]).toEqual(['M2', 'M0']);
    expect(result[2]).toEqual(['M1']);
  });

  it('lanza InfeasiblePoolError con el mensaje de siempre si no hay profesionales distintos suficientes', () => {
    const run = () =>
      assignSingleWheel({ pool: poolOf(3), days: range('2026-01-05', 1), guardiasByDay: [4] });
    expect(run).toThrow(InfeasiblePoolError);
    expect(run).toThrow('No hay suficientes profesionales elegibles el 2026-01-05. El grupo es demasiado pequeño.');
  });
});

describe('Rueda única integrada en generateRota', () => {
  const classifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026));

  it('mantiene estadísticas, avisos y descanso con un grupo AP', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_12, classifications, DEFAULT_SHIFT_CONFIG);

    expect(rota.schedule).toHaveLength(365);
    expect(rota.stats.doctors).toHaveLength(AP_POOL_12.length);
    expect(Array.isArray(rota.warnings)).toBe(true);

    for (let i = 1; i < rota.schedule.length; i += 1) {
      const previous = new Set(rota.schedule[i - 1].doctors.map((d) => d.doctorId));
      for (const doctor of rota.schedule[i].doctors) {
        expect(previous.has(doctor.doctorId)).toBe(false);
      }
    }
  });

  it('funciona con el grupo AC mínimo', () => {
    const rota = generateRota(YEAR_2026, 'AC', AC_POOL_4, classifications, DEFAULT_SHIFT_CONFIG);
    expect(rota.schedule.every((d) => d.doctors.length === 1)).toBe(true);
  });
});

describe('Rueda única con continuación del periodo anterior', () => {
  const base = { refuerzo: {}, restingOnFirstDay: [] as string[] };

  it('la rueda de guardias arranca en guardia', () => {
    const days = range('2026-01-02', 4);
    const pool = poolOf(5);
    const result = ids(
      assignSingleWheel({
        pool,
        days,
        guardiasByDay: days.map(() => 1),
        continuation: { ...base, guardia: 3 },
      }),
    );
    expect(result).toEqual([['M3'], ['M4'], ['M0'], ['M1']]);
  });

  it('quien trabajó el día anterior al primer día no sale el primer día', () => {
    const days = range('2026-01-02', 2);
    const pool = poolOf(5);
    const result = ids(
      assignSingleWheel({
        pool,
        days,
        guardiasByDay: days.map(() => 1),
        continuation: { ...base, guardia: 3, restingOnFirstDay: ['M3'] },
      }),
    );
    expect(result[0]).toEqual(['M4']);
  });

  it('las ruedas de refuerzo sin puntero continuado usan su arranque por defecto', () => {
    // Sábado con 4 profesionales: guardia M0 y refuerzo en la rueda de sábados, por defecto
    // ⌊4/4⌋ + ⌊4/2⌋ = 3. Sólo hay puntero continuado para la de laborables.
    const result = ids(
      assignSingleWheel({
        pool: poolOf(4),
        days: range('2026-01-03', 1),
        guardiasByDay: [1],
        refuerzosByDay: [1],
        continuation: { ...base, refuerzo: { weekday: 2 } },
      }),
    );
    expect(result).toEqual([['M0', 'M3']]);
  });

  it('el puntero de refuerzo continuado se usa sin el desplazamiento ⌊N/2⌋', () => {
    const input = { pool: poolOf(4), days: range('2026-01-02', 1), guardiasByDay: [1], refuerzosByDay: [1] };

    expect(ids(assignSingleWheel({ ...input, continuation: { ...base, refuerzo: { weekday: 1 } } }))).toEqual([
      ['M0', 'M1'], // sin desplazar: el puntero 1 es M1
    ]);
    expect(ids(assignSingleWheel(input))).toEqual([['M0', 'M2']]); // por defecto: 0 + ⌊4/2⌋ = 2
  });
});

describe('Vacaciones en la rueda única', () => {
  // Fechas ISO consecutivas desde `startIso`, ambos extremos incluidos.
  const daysFrom = (startIso: string, count: number): string[] =>
    Array.from({ length: count }, (_, i) => addDays(startIso, i));
  const vacationsOf = (entries: Record<string, string[]>): Map<string, Set<string>> =>
    new Map(Object.entries(entries).map(([doctorId, dates]) => [doctorId, new Set(dates)]));

  it('sin vacaciones, o con vacaciones que no tocan a nadie del grupo ni a sus días, el resultado es idéntico', () => {
    const yearDays = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026));
    const unrelated = vacationsOf({ X99: daysFrom('2026-03-01', 30), M0: daysFrom('2025-12-01', 31) });
    const optionsList = [{}, { breakWeeklyResonance: false }, { breakLapResonance: false }];

    for (const n of [4, 5, 7, 8, 17]) {
      const inputs = [
        { pool: poolOf(n), days: yearDays, guardiasByDay: yearDays.map(() => 1) },
        {
          pool: poolOf(n),
          days: yearDays,
          guardiasByDay: yearDays.map(() => 1),
          refuerzosByDay: yearDays.map((day) => (day.specialHoliday ? 2 : 1)),
        },
        {
          pool: poolOf(n),
          days: yearDays,
          guardiasByDay: yearDays.map(() => 1),
          refuerzosByDay: yearDays.map(() => 1),
          continuation: { guardia: 2, refuerzo: { weekday: 1, holiday: 0 }, restingOnFirstDay: ['M1'] },
        },
      ];
      for (const input of inputs) {
        for (const options of optionsList) {
          const expected = assignSingleWheel(input, options);
          expect(assignSingleWheel({ ...input, vacations: new Map() }, options)).toEqual(expected);
          expect(assignSingleWheel({ ...input, vacations: unrelated }, options)).toEqual(expected);
        }
      }
    }
  });

  it('nadie hace guardia ni refuerzo en sus días de vacaciones, y el día se cubre igual si hay disponibles', () => {
    const yearDays = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026));
    const pool = poolOf(8);
    // Cada profesional, 15 días en un mes distinto; M0 y M1 coinciden en agosto.
    const vacations = vacationsOf({
      M0: daysFrom('2026-08-03', 15),
      M1: daysFrom('2026-08-10', 15),
      M2: daysFrom('2027-01-04', 15),
      M3: daysFrom('2026-03-20', 15),
      M4: daysFrom('2026-05-11', 15),
      M5: daysFrom('2026-07-01', 15),
      M6: daysFrom('2026-10-26', 15),
      M7: daysFrom('2026-12-20', 12),
    });
    const plazasByDay = yearDays.map((day) => (day.specialHoliday ? 3 : 2));
    const result = assignSingleWheel({
      pool,
      days: yearDays,
      guardiasByDay: yearDays.map(() => 1),
      refuerzosByDay: yearDays.map((day) => (day.specialHoliday ? 2 : 1)),
      vacations,
    });

    for (const [index, day] of yearDays.entries()) {
      const date = toIsoDate(day.date);
      const chosen = ids(result)[index];
      expect(chosen).toHaveLength(plazasByDay[index]);
      for (const doctorId of chosen) {
        expect(vacations.get(doctorId)?.has(date) ?? false).toBe(false);
      }
    }
  });

  it('el salto por vacaciones no genera deuda: sus turnos pasan a los siguientes y a la vuelta ocupa su sitio natural', () => {
    // 5 profesionales, sólo guardias, sin festivos. M1 de vacaciones del 3 al 7 de febrero.
    // Sin deuda, a la vuelta M1 sale cada 5 días como los demás, no antes.
    const days = range('2026-02-02', 31);
    const result = ids(
      assignSingleWheel({
        pool: poolOf(5),
        days,
        guardiasByDay: days.map(() => 1),
        vacations: vacationsOf({ M1: daysFrom('2026-02-03', 5) }),
      }),
    ).map(([id]) => id);

    expect(result.slice(0, 6)).toEqual(['M0', 'M2', 'M3', 'M4', 'M0', 'M2']);
    expect(result.slice(6)).toEqual(result.slice(6).map((_, i) => `M${(i + 6 + 2) % 5}`));

    // Del 8 de febrero en adelante (25 días), exactamente 5 guardias cada uno: M1 no recupera las perdidas.
    const counts = new Map<string, number>();
    for (const id of result.slice(6)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    expect([...counts.values()]).toEqual([5, 5, 5, 5, 5]);
  });

  it('la deuda previa por descanso se conserva durante las vacaciones y se cobra a la vuelta', () => {
    // 4 profesionales, guardia y refuerzo (como en «el refuerzo del día anterior hace saltar la
    // guardia»): el lunes 12 M1 se salta con deuda. El martes 13 está de vacaciones, así que la
    // deuda no se cobra (sin vacaciones habría salido de guardia); el miércoles 14 sí.
    const days = range('2026-01-11', 4);
    const result = ids(
      assignSingleWheel({
        pool: poolOf(4),
        days,
        guardiasByDay: [1, 1, 1, 1],
        refuerzosByDay: [1, 1, 1, 1],
        vacations: vacationsOf({ M1: ['2026-01-13'] }),
      }),
    );

    expect(result).toEqual([
      ['M0', 'M1'],
      ['M2', 'M3'],
      ['M0', 'M2'],
      ['M1', 'M3'],
    ]);
  });

  it('el descanso blando no elige nunca a quien está de vacaciones', () => {
    // Como «descanso blando» pero con M0 de vacaciones el día 2: se completa con M1 en vez de M0.
    const days = range('2026-01-05', 2);
    const result = ids(
      assignSingleWheel({
        pool: poolOf(3),
        days,
        guardiasByDay: [2, 2],
        vacations: vacationsOf({ M0: ['2026-01-06'] }),
      }),
    );
    expect(result).toEqual([
      ['M0', 'M1'],
      ['M2', 'M1'],
    ]);
  });

  it('si no hay disponibles para todos los huecos, cubre la guardia y deja sin cubrir el final del día, sin lanzar error', () => {
    // Festivo con 2 refuerzos y 4 profesionales, M1 y M2 de vacaciones: guardia M0 y un solo refuerzo, M3.
    const run = () =>
      ids(
        assignSingleWheel({
          pool: poolOf(4),
          days: range('2026-01-06', 1, ['2026-01-06']),
          guardiasByDay: [1],
          refuerzosByDay: [2],
          vacations: vacationsOf({ M1: ['2026-01-06'], M2: ['2026-01-06'] }),
        }),
      );
    expect(run).not.toThrow();
    expect(run()).toEqual([['M0', 'M3']]);
  });

  it('si todos están de vacaciones, el día queda vacío y las ruedas siguen al día siguiente donde estaban', () => {
    const days = range('2026-01-12', 3);
    const result = ids(
      assignSingleWheel({
        pool: poolOf(4),
        days,
        guardiasByDay: [1, 1, 1],
        refuerzosByDay: [1, 1, 1],
        vacations: vacationsOf({ M0: ['2026-01-13'], M1: ['2026-01-13'], M2: ['2026-01-13'], M3: ['2026-01-13'] }),
      }),
    );
    expect(result).toEqual([['M0', 'M2'], [], ['M1', 'M3']]);
  });
});

describe('Hueco de la guardia AC por vacaciones (vacationGuardiaGap)', () => {
  const daysFrom = (startIso: string, count: number): string[] =>
    Array.from({ length: count }, (_, i) => addDays(startIso, i));
  const vacationsOf = (entries: Record<string, string[]>): Map<string, Set<string>> =>
    new Map(Object.entries(entries).map(([doctorId, dates]) => [doctorId, new Set(dates)]));
  const gap = { vacationGuardiaGap: true };

  it('sin vacaciones, o con vacaciones que no tocan a nadie del grupo, el resultado es idéntico al de siempre', () => {
    const yearDays = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026));
    const unrelated = vacationsOf({ X99: daysFrom('2026-03-01', 30), M0: daysFrom('2025-12-01', 31) });
    for (const n of [2, 4, 5, 7, 8, 14]) {
      const inputs = [
        { pool: poolOf(n), days: yearDays, guardiasByDay: yearDays.map(() => 1) },
        {
          pool: poolOf(n),
          days: yearDays,
          guardiasByDay: yearDays.map(() => 1),
          continuation: { guardia: 1, refuerzo: {}, restingOnFirstDay: ['M1'] },
        },
      ];
      for (const input of inputs) {
        for (const options of [{}, { breakLapResonance: false }]) {
          const expected = assignSingleWheel(input, options);
          expect(assignSingleWheel(input, { ...options, ...gap })).toEqual(expected);
          expect(assignSingleWheel({ ...input, vacations: unrelated }, { ...options, ...gap })).toEqual(expected);
        }
      }
    }
  });

  it('si al AC del puntero le toca de vacaciones, el puntero avanza sin deuda y el día queda vacío', () => {
    // Como «el salto por vacaciones no genera deuda», pero en modo hueco: los turnos de M1 en
    // sus vacaciones quedan vacíos en lugar de pasar al siguiente.
    const days = range('2026-02-02', 12);
    const result = ids(
      assignSingleWheel(
        { pool: poolOf(5), days, guardiasByDay: days.map(() => 1), vacations: vacationsOf({ M1: daysFrom('2026-02-03', 5) }) },
        gap,
      ),
    );
    expect(result).toEqual([['M0'], [], ['M2'], ['M3'], ['M4'], ['M0'], ['M1'], ['M2'], ['M3'], ['M4'], ['M0'], ['M1']]);
  });

  it('todo el periodo, con varios AC de vacaciones, cada uno conserva exactamente los días de guardia que tendría sin ellas', () => {
    const yearDays = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026));
    for (const n of [4, 5, 7]) {
      const pool = poolOf(n);
      const vacations = vacationsOf(
        Object.fromEntries(pool.map((doctor, index) => [doctor.id, daysFrom(addDays('2026-02-20', index * 45), 21)])),
      );
      const input = { pool, days: yearDays, guardiasByDay: yearDays.map(() => 1) };
      const plain = ids(assignSingleWheel(input));
      const withGaps = ids(assignSingleWheel({ ...input, vacations }, gap));

      const expected = plain.map(([doctorId], index) =>
        vacations.get(doctorId)?.has(toIsoDate(yearDays[index].date)) ? [] : [doctorId],
      );
      expect(withGaps).toEqual(expected);
      expect(withGaps.some((day) => day.length === 0)).toBe(true);
    }
  });

  it('primero se cobran las deudas pendientes libres: entonces no hay hueco aunque el del puntero esté de vacaciones', () => {
    // M0 trabajó el día anterior al primer día: se salta con deuda y sale M1. El día 2 se cobra la
    // deuda de M0 aunque M2 (puntero) esté de vacaciones. El día 3 no hay deuda y M2 sigue fuera: hueco.
    const days = range('2026-01-12', 4);
    const input = {
      pool: poolOf(4),
      days,
      guardiasByDay: days.map(() => 1),
      continuation: { refuerzo: {}, restingOnFirstDay: ['M0'] },
      vacations: vacationsOf({ M2: ['2026-01-13', '2026-01-14'] }),
    };
    expect(ids(assignSingleWheel(input, gap))).toEqual([['M1'], ['M0'], [], ['M3']]);
    expect(ids(assignSingleWheel(input))).toEqual([['M1'], ['M0'], ['M3'], ['M0']]);
  });

  it('quien está de vacaciones y se alcanza tras un salto por descanso se salta sin deuda, sin hueco', () => {
    // M0 (puntero) no ha descansado: deuda. M1, de vacaciones, no es el del puntero: se salta sin deuda.
    const days = range('2026-01-12', 2);
    const input = {
      pool: poolOf(4),
      days,
      guardiasByDay: [1, 1],
      continuation: { refuerzo: {}, restingOnFirstDay: ['M0'] },
      vacations: vacationsOf({ M1: ['2026-01-12'] }),
    };
    expect(ids(assignSingleWheel(input, gap))).toEqual([['M2'], ['M0']]);
    expect(ids(assignSingleWheel(input, gap))).toEqual(ids(assignSingleWheel(input)));
  });

  it('también con el descanso blando: si nadie está libre y el del puntero está de vacaciones, hay hueco', () => {
    // 2 profesionales: el día 2 M0 no ha descansado y M1 (puntero) está de vacaciones.
    const days = range('2026-01-12', 3);
    const input = { pool: poolOf(2), days, guardiasByDay: [1, 1, 1], vacations: vacationsOf({ M1: ['2026-01-13'] }) };
    expect(ids(assignSingleWheel(input, gap))).toEqual([['M0'], [], ['M0']]);
    // Sin el modo hueco, el descanso blando repite a M0.
    expect(ids(assignSingleWheel(input))).toEqual([['M0'], ['M0'], ['M1']]);
  });

  it('las ruedas de refuerzos no cambian: quien está de vacaciones en ellas se salta sin deuda, como siempre', () => {
    // Refuerzo de laborables desde M2 (0 + ⌊4/2⌋), de vacaciones: sale M3.
    const days = range('2026-01-12', 1);
    const input = {
      pool: poolOf(4),
      days,
      guardiasByDay: [1],
      refuerzosByDay: [1],
      vacations: vacationsOf({ M2: ['2026-01-12'] }),
    };
    expect(ids(assignSingleWheel(input, gap))).toEqual([['M0', 'M3']]);
  });
});

describe('Varias guardias al día', () => {
  const ONE_PER_LAP = { guardiaTurn: { laps: 1, steps: 1 } };
  const daysFrom = (startIso: string, count: number): string[] =>
    Array.from({ length: count }, (_, i) => addDays(startIso, i));
  const vacationsOf = (entries: Record<string, string[]>): Map<string, Set<string>> =>
    new Map(Object.entries(entries).map(([doctorId, dates]) => [doctorId, new Set(dates)]));
  const run = (n: number, days: DayInfo[], guardiasByDay: number[], extra: Partial<AssignmentInput> = {}, options = {}) =>
    assignSingleWheel({ pool: poolOf(n), days, guardiasByDay, ...extra }, options);

  it.each([
    [2, 4], [2, 5], [2, 6], [2, 8], [2, 9], [3, 6], [3, 7], [3, 9], [3, 12],
  ])('con %i guardias al día y %i profesionales: sin repetir en el día ni al día siguiente y con reparto igual', (k, n) => {
    const days = range('2027-02-01', 364);
    const result = ids(run(n, days, days.map(() => k)));
    const counts = new Map<string, number>();
    result.forEach((day, index) => {
      expect(new Set(day).size).toBe(k);
      expect(day.filter((id) => index > 0 && result[index - 1].includes(id))).toEqual([]);
      day.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
    });
    expect(counts.size).toBe(n);
    expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);
  });

  it('si las guardias del día dividen al grupo, girar en cada vuelta evita emparejar siempre a los mismos', () => {
    const days = range('2027-02-01', 60);
    const partnersOf = (options = {}) => {
      const partners = new Map<string, Set<string>>();
      for (const [first, second] of ids(run(8, days, days.map(() => 2), {}, options))) {
        for (const [id, other] of [[first, second], [second, first]]) {
          partners.set(id, (partners.get(id) ?? new Set()).add(other));
        }
      }
      return [...partners.values()].map((set) => set.size);
    };
    expect(Math.min(...partnersOf(ONE_PER_LAP))).toBeGreaterThan(1);
    expect(partnersOf()).toEqual(Array(8).fill(1));
  });

  it('con 8 guardias por semana y 8 profesionales, girar en cada vuelta evita que alguien quede fijo en un día de la semana', () => {
    const days = range('2027-02-01', 7 * 12);
    const guardiasByDay = days.map((day) => (day.date.getUTCDay() === 6 ? 2 : 1));
    const weekdaysOf = (options = {}) => {
      const weekdays = new Map<string, Set<number>>();
      ids(run(8, days, guardiasByDay, {}, options)).forEach((day, index) =>
        day.forEach((id) => weekdays.set(id, (weekdays.get(id) ?? new Set()).add(days[index].date.getUTCDay()))),
      );
      return [...weekdays.values()].map((set) => set.size);
    };
    expect(Math.min(...weekdaysOf(ONE_PER_LAP))).toBeGreaterThan(3);
    expect(weekdaysOf()).toEqual(Array(8).fill(1));
  });

  it('tras una vuelta exacta, los días sin guardias no hacen girar la rueda otra vez', () => {
    // 4 profesionales, 2 guardias los dos primeros días (una vuelta), dos días sin guardias y otra vez 2.
    const days = range('2027-02-01', 5);
    const result = ids(run(4, days, [2, 2, 0, 0, 2], {}, ONE_PER_LAP));
    expect(result).toEqual([['M0', 'M1'], ['M2', 'M3'], [], [], ['M1', 'M2']]);
  });

  it('si la vuelta termina a mitad de día, la rueda gira ahí: cada vuelta da una guardia a cada uno', () => {
    // 5 profesionales y 2 guardias al día: la primera vuelta acaba en la primera guardia del día 3.
    const days = range('2027-02-01', 5);
    const result = ids(run(5, days, days.map(() => 2), {}, ONE_PER_LAP));
    expect(result).toEqual([['M0', 'M1'], ['M2', 'M3'], ['M4', 'M1'], ['M2', 'M3'], ['M4', 'M0']]);
  });

  it('en modo hueco también gira a mitad de día, contando los huecos', () => {
    const days = range('2027-02-01', 5);
    const vacations = vacationsOf({ M4: ['2027-02-03'], M2: ['2027-02-04'] });
    const result = run(5, days, days.map(() => 2), { vacations }, { ...ONE_PER_LAP, vacationGuardiaGap: true });
    expect(result.map((day) => slotIds(day.guardias))).toEqual([
      ['M0', 'M1'], ['M2', 'M3'], ['-', 'M1'], ['-', 'M3'], ['M4', 'M0'],
    ]);
  });

  it('guardiaTurn: cada cuántas vueltas gira y cuántos puestos', () => {
    const days = range('2027-02-01', 20);
    const laps = (guardiaTurn: { laps: number; steps: number }) => {
      const order = ids(run(5, days, days.map(() => 1), {}, { guardiaTurn })).map(([id]) => id.slice(1)).join('');
      return order.match(/.{5}/g);
    };
    expect(laps({ laps: 0, steps: 0 })).toEqual(['01234', '01234', '01234', '01234']);
    expect(laps({ laps: 1, steps: 1 })).toEqual(['01234', '12340', '23401', '34012']);
    expect(laps({ laps: 2, steps: 1 })).toEqual(['01234', '01234', '12340', '12340']);
    expect(laps({ laps: 1, steps: 2 })).toEqual(['01234', '23401', '40123', '12340']);
  });

  it('hueco parcial: cada plaza cuyo puntero está de vacaciones queda vacía en su sitio y los demás conservan sus días', () => {
    const days = range('2027-02-01', 10);
    const guardiasByDay = days.map(() => 2);
    const vacations = vacationsOf({ M1: ['2027-02-01'], M2: ['2027-02-02'], M4: ['2027-02-03'], M5: ['2027-02-03'] });
    const plain = run(6, days, guardiasByDay).map((day) => slotIds(day.guardias));
    const withGaps = run(6, days, guardiasByDay, { vacations }, { vacationGuardiaGap: true }).map((day) => slotIds(day.guardias));

    expect(withGaps.slice(0, 3)).toEqual([['M0', '-'], ['-', 'M3'], ['-', '-']]);
    expect(withGaps.slice(3)).toEqual(plain.slice(3));
  });

  it('la cobertura va detrás de las guardias propias, no cuenta para el tamaño del grupo ni para la vuelta', () => {
    const [day] = range('2027-02-01', 1);
    const result = run(3, [day], [1], { coberturasByDay: [3], refuerzosByDay: [1] });
    expect(slotIds(result[0].guardias)).toEqual(['M0', 'M1', 'M2', '-']);
    expect(slotIds(result[0].refuerzos)).toEqual(['-']);

    // 7 profesionales, una guardia propia al día y una cobertura el primero: el giro sigue siendo el día 8.
    const days = range('2027-02-01', 9);
    const covered = ids(run(7, days, days.map(() => 1), { coberturasByDay: [1, 0, 0, 0, 0, 0, 0, 0, 0] }));
    expect(covered.map((ids) => ids[0])).toEqual(['M0', 'M2', 'M3', 'M4', 'M5', 'M6', 'M0', 'M2', 'M3']);
  });

  it('quien falta en la rueda de refuerzos deja sin cubrir las últimas plazas', () => {
    const vacations = vacationsOf({ M1: daysFrom('2027-02-01', 1), M2: daysFrom('2027-02-01', 1) });
    const [result] = run(4, range('2027-02-01', 1), [1], { refuerzosByDay: [2], vacations });
    expect(slotIds(result.guardias)).toEqual(['M0']);
    expect(slotIds(result.refuerzos)).toEqual(['M3', '-']);
  });
});

describe('Resonancia de los refuerzos con varias plazas', () => {
  const partnersCount = (n: number, days: DayInfo[], extra: Partial<AssignmentInput>, options = {}) => {
    const partners = new Map<string, Set<string>>();
    const result = assignSingleWheel(
      { pool: poolOf(n), days, guardiasByDay: days.map(() => 0), refuerzosByDay: days.map(() => 2), ...extra },
      options,
    );
    for (const { refuerzos } of result) {
      const [first, second] = slotIds(refuerzos);
      partners.set(first, (partners.get(first) ?? new Set()).add(second));
      partners.set(second, (partners.get(second) ?? new Set()).add(first));
    }
    return Math.min(...[...partners.values()].map((set) => set.size));
  };

  it('una rueda con 2 refuerzos todos sus días gira en vuelta exacta y no empareja siempre a los mismos', () => {
    const saturdays = range('2027-02-01', 350).filter((day) => day.date.getUTCDay() === 6);
    expect(partnersCount(8, saturdays, {})).toBe(1);
    expect(partnersCount(8, saturdays, { lapRefuerzoWheels: new Set<WheelId>(['saturday']) })).toBeGreaterThan(1);
  });

  it('la corrección semanal de laborables se aplica si los refuerzos de la semana completa son múltiplo del grupo', () => {
    // 10 refuerzos por semana y 10 profesionales: sin corrección, cada uno haría siempre el mismo día.
    const days = range('2027-02-01', 7 * 10).filter((day) => ![0, 6].includes(day.date.getUTCDay()));
    const fridays = (options = {}) => {
      const result = assignSingleWheel(
        { pool: poolOf(10), days, guardiasByDay: days.map(() => 0), refuerzosByDay: days.map(() => 2) },
        options,
      );
      return new Set(days.flatMap((day, index) => (day.date.getUTCDay() === 5 ? slotIds(result[index].refuerzos) : []))).size;
    };
    expect(fridays()).toBe(10);
    expect(fridays({ breakWeeklyResonance: false })).toBe(2);
  });

  it('la corrección semanal cuenta los refuerzos configurados, no los que quedan tras reservar para AC', () => {
    const days = range('2027-02-01', 5);
    const input = { pool: poolOf(5), days, guardiasByDay: days.map(() => 0), refuerzosByDay: [1, 0, 1, 1, 1] };
    const first = (extra: Partial<AssignmentInput>) => slotIds(assignSingleWheel({ ...input, ...extra })[0].refuerzos)[0];
    expect(first({})).toBe('M2'); // 4 refuerzos: sin salto
    expect(first({ configuredRefuerzosByDay: [1, 1, 1, 1, 1] })).toBe('M3');
  });

  it('en laborables no se suman las dos correcciones', () => {
    const days = range('2027-02-01', 7 * 6).filter((day) => ![0, 6].includes(day.date.getUTCDay()));
    const input = { pool: poolOf(10), days, guardiasByDay: days.map(() => 0), refuerzosByDay: days.map(() => 2) };
    expect(assignSingleWheel({ ...input, lapRefuerzoWheels: new Set<WheelId>(['weekday']) })).toEqual(assignSingleWheel(input));
  });
});
