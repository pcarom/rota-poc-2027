import { addDays, compareIsoDates, toIsoDate } from '../common/date.utils';
import { PERIOD_START_MONTH } from '../common/period';
import {
  PreviousPeriod,
  PreviousPeriodRota,
  buildWheelContinuation,
} from './continuation';
import { InfeasiblePoolError } from './errors';
import { DayCategory, ShiftConfig } from './shift-config';
import { ShiftDetails, dayShifts, usesShifts2027 } from './shifts';
import { calculateStats } from './stats.service';
import { AssignmentInput, GuardiaTurn, WheelId, assignSingleWheel } from './single-wheel';
import { VacationDays, isOnVacation } from './vacations';
import {
  DayAssignment,
  DayInfo,
  DoctorInput,
  DoctorRef,
  RotaSchedule,
  RotaType,
  ShiftRole,
} from './scheduling.types';

export const AC_MIN_HOURS_YEAR = 1620;
export const AC_MIN_HOURS_MONTH = 135;
export const AP_MAX_HOURS_YEAR = 425;

export { InfeasiblePoolError };

const MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// Meses (0 = enero) en el orden del periodo: de febrero a enero.
const PERIOD_MONTHS = Array.from({ length: 12 }, (_, index) => (PERIOD_START_MONTH - 1 + index) % 12);

// Categorías de día que pueden caer en cada rueda de refuerzos (`wheelForDay`).
const WHEEL_CATEGORIES: Readonly<Record<WheelId, readonly DayCategory[]>> = {
  weekday: ['weekday', 'friday'],
  saturday: ['saturday'],
  sunday: ['sunday', 'consecutive_holiday'],
  holiday: ['holiday', 'consecutive_holiday', 'special_holiday'],
};

/**
 * Ruedas de refuerzos cuyos días tienen todos 2 o más. Se mira la configuración y no los días
 * del periodo: con la de por defecto, un periodo sin más festivos que los especiales tendría 2
 * en toda la rueda de festivos y dejaría de repartir como siempre.
 */
function wheelsWithSeveralRefuerzos(days: DayInfo[], config: ShiftConfig): Set<WheelId> {
  if (days.length === 0 || !usesShifts2027(days[0].date)) {
    return new Set();
  }
  return new Set(
    (Object.keys(WHEEL_CATEGORIES) as WheelId[]).filter((wheel) =>
      WHEEL_CATEGORIES[wheel].every((category) => config[category].refuerzos.length >= 2),
    ),
  );
}

export function computeDoctorsPerDay(
  rotaType: RotaType,
  poolSize: number,
  totalYearlyHours: number,
  targetHours?: Record<string, number>,
): number {
  const minTotalHours = targetHours
    ? Object.values(targetHours).reduce((sum, value) => sum + value, 0)
    : poolSize * (rotaType === 'AC' ? AC_MIN_HOURS_YEAR : AP_MAX_HOURS_YEAR);

  return Math.ceil(minTotalHours / totalYearlyHours);
}

export function buildTargetHours(
  rotaType: RotaType,
  pool: DoctorInput[],
): Record<string, number> {
  return Object.fromEntries(
    pool.map((doctor) => [
      doctor.id,
      rotaType === 'AC' ? AC_MIN_HOURS_YEAR : AP_MAX_HOURS_YEAR,
    ]),
  );
}

interface AssignedRota {
  year: number;
  rotaType: RotaType;
  pool: DoctorInput[];
  /** Máximo de guardias propias del grupo en un día. */
  doctorsPerDay: number;
  schedule: DayAssignment[];
  /** Médicos que trabajaron el 31 de enero anterior (continuidad); vacío sin ella */
  restingOnFirstDay: string[];
  /** Turnos que nadie del grupo ha podido cubrir por vacaciones, en orden de fecha. */
  uncovered: UncoveredSlot[];
  /** AC: guardias de cada día (por índice) que el grupo deja sin cubrir, para que las cubra AP. */
  guardiaGapsByDay: ShiftDetails[][];
  /** AP: huecos de la guardia AC que AP no ha podido cubrir; avisan en el cuadrante AC. */
  uncoveredGaps: UncoveredSlot[];
}

interface UncoveredSlot {
  date: string;
  role: ShiftRole;
  durationHours: number;
}

interface AssignRotaOptions {
  /** AP: plazas de refuerzo de cada día (posiciones en `dayShifts`) ya reservadas para un AC. */
  reservedRefuerzosByDay?: ReadonlySet<number>[];
  /** Cuadrante del periodo anterior del mismo tipo y sus días. */
  previous?: PreviousPeriodRota;
  previousDays?: DayInfo[];
  vacations?: VacationDays;
  /** AC: la guardia del AC de vacaciones queda como hueco para AP (`vacationGuardiaGap`). */
  leaveGuardiaGaps?: boolean;
  /** AP: guardias AC sin cubrir de cada día (por índice), que cubre AP. */
  acGuardiaGapsByDay?: ShiftDetails[][];
}

/**
 * Reparte los turnos cubiertos de un papel en un día entre los médicos elegidos y devuelve sus
 * asignaciones en el orden de elección (el que se guarda y con el que continúa el periodo
 * siguiente). Si duran distinto, el más largo va a quien menos horas acumula en ese papel
 * (`hoursByDoctor`, que se actualiza): con un turno corto y otro largo y un grupo par, la
 * rueda daría siempre el corto a los mismos. Si duran lo mismo, cada uno hace el de su plaza.
 */
function assignShifts(
  shifts: ShiftDetails[],
  chosen: (DoctorInput | undefined)[],
  role: ShiftRole,
  hoursByDoctor: Map<string, number>,
): DoctorRef[] {
  const doctors = chosen.filter((doctor): doctor is DoctorInput => doctor !== undefined);
  const covered = shifts.filter((_, slot) => chosen[slot] !== undefined);
  const hoursOf = (doctor: DoctorInput): number => hoursByDoctor.get(doctor.id) ?? 0;

  const shiftByDoctor = new Map(doctors.map((doctor, index) => [doctor.id, covered[index]]));
  if (new Set(covered.map((shift) => shift.durationHours)).size > 1) {
    const longestFirst = [...covered].sort((left, right) => right.durationHours - left.durationHours);
    [...doctors]
      .sort((left, right) => hoursOf(left) - hoursOf(right))
      .forEach((doctor, index) => shiftByDoctor.set(doctor.id, longestFirst[index]));
  }

  return doctors.map((doctor) => {
    const shift = shiftByDoctor.get(doctor.id) as ShiftDetails;
    hoursByDoctor.set(doctor.id, hoursOf(doctor) + shift.durationHours);
    return { doctorId: doctor.id, doctorName: doctor.name, role, ...shift };
  });
}

/**
 * Giros de la rueda de guardias que se prueban si el grupo no tiene exactamente una guardia cada
 * día, de ninguno a 5 puestos por vuelta; en empate gana el primero. Con sólo los de un puesto
 * quedaban diferencias de hasta 122h sin vacaciones ni refuerzos; con éstos, de hasta 60h.
 */
const GUARDIA_TURNS: readonly GuardiaTurn[] = [
  { laps: 0, steps: 0 },
  { laps: 1, steps: 1 },
  { laps: 2, steps: 1 },
  { laps: 3, steps: 1 },
  { laps: 4, steps: 1 },
  { laps: 1, steps: 2 },
  { laps: 1, steps: 3 },
  { laps: 1, steps: 4 },
  { laps: 1, steps: 5 },
];

// Horas que vale una guardia de más en el mismo día de la semana. Medido: con 0, la diferencia
// entre profesionales en un mismo día llega a 37 guardias; con 2, a 22, y las horas (p95) no cambian.
const WEEKDAY_SPREAD_WEIGHT = 2;
// Horas que vale hacer todas las guardias compartidas con el mismo compañero. Medido: sin este
// término, 189 de 1.722 casos dejan parejas fijas todo el periodo; con 50, 1, y las horas (p95)
// pasan de 42 a 43.
const SAME_PARTNER_WEIGHT = 50;

const spreadOf = (values: number[]): number => Math.max(...values) - Math.min(...values);

/**
 * Desigualdad del reparto de un grupo (menos es mejor), en horas: diferencia máx-mín de horas
 * totales (guardias, coberturas y refuerzos, las que se ven en las estadísticas), más la mayor
 * diferencia de guardias propias en un mismo día de la semana, más la mayor proporción de
 * guardias compartidas que alguien hace con un mismo compañero (0 a 1), ambas con su peso.
 */
function assignmentUnevenness(pool: DoctorInput[], days: DayInfo[], doctorsByDay: DoctorRef[][]): number {
  const tallies = new Map(
    pool.map(({ id }) => [id, { hours: 0, byWeekday: Array<number>(7).fill(0), byPartner: new Map<string, number>() }]),
  );
  doctorsByDay.forEach((doctors, index) => {
    for (const { doctorId, durationHours } of doctors) {
      tallies.get(doctorId)!.hours += durationHours;
    }
    const guardias = doctors.filter(({ role }) => role === 'guardia');
    for (const { doctorId } of guardias) {
      const tally = tallies.get(doctorId)!;
      tally.byWeekday[days[index].date.getUTCDay()] += 1;
      for (const partner of guardias) {
        if (partner.doctorId !== doctorId) {
          tally.byPartner.set(partner.doctorId, (tally.byPartner.get(partner.doctorId) ?? 0) + 1);
        }
      }
    }
  });

  const all = [...tallies.values()];
  const weekdaySpreads = all[0].byWeekday.map((_, weekday) => spreadOf(all.map(({ byWeekday }) => byWeekday[weekday])));
  const samePartnerShares = all.map(({ byPartner }) => {
    const shared = [...byPartner.values()];
    return shared.length === 0 ? 0 : Math.max(...shared) / shared.reduce((sum, count) => sum + count, 0);
  });
  return (
    spreadOf(all.map(({ hours }) => hours)) +
    WEEKDAY_SPREAD_WEIGHT * Math.max(...weekdaySpreads) +
    SAME_PARTNER_WEIGHT * Math.max(...samePartnerShares)
  );
}

/**
 * Asigna las plazas de un grupo: AC cubre las guardias AC del día; AP cubre las guardias
 * AP, las guardias AC que AC deja sin cubrir (`acGuardiaGapsByDay`) y los refuerzos que no
 * estén ya reservados para un AC (`reservedRefuerzosByDay`). El grupo se asigna siempre en
 * el orden recibido. Con `previous` (cuadrante del periodo anterior del mismo tipo) sólo cambia
 * desde dónde arranca cada rueda; sin él, o sin ningún médico en común, las ruedas arrancan
 * por defecto.
 */
function assignRota(
  year: number,
  rotaType: RotaType,
  pool: DoctorInput[],
  dayClassifications: DayInfo[],
  shiftConfig: ShiftConfig,
  {
    reservedRefuerzosByDay = [],
    previous,
    previousDays = [],
    vacations = new Map(),
    leaveGuardiaGaps = false,
    acGuardiaGapsByDay = [],
  }: AssignRotaOptions = {},
): AssignedRota {
  if (pool.length < 1) {
    throw new InfeasiblePoolError(`El grupo debe tener al menos 1 profesional (tiene ${pool.length}).`);
  }

  const shiftsByDay = dayClassifications.map((day, index) => {
    const { ac, ap, refuerzos } = dayShifts(day, shiftConfig);
    return {
      guardias: rotaType === 'AC' ? ac : ap,
      coberturas: acGuardiaGapsByDay[index] ?? [],
      refuerzos:
        rotaType === 'AP' ? refuerzos.filter((_, slot) => !reservedRefuerzosByDay[index]?.has(slot)) : [],
      configuredRefuerzos: refuerzos.length,
    };
  });

  // La cobertura de la guardia AC es de mejor esfuerzo: no sube el tamaño mínimo del grupo.
  const peakDoctorsPerDay = Math.max(...shiftsByDay.map(({ guardias, refuerzos }) => guardias.length + refuerzos.length));
  const minPool = peakDoctorsPerDay * 2;
  if (pool.length < minPool) {
    throw new InfeasiblePoolError(
      `El grupo de ${pool.length} profesionales es demasiado pequeño para ${rotaType}. Se necesitan al menos ${minPool} profesionales (${peakDoctorsPerDay} por día × 2 por la rotación del día de descanso).`,
    );
  }

  // La asignación recibe el grupo tal como llega; el periodo anterior sólo decide dónde
  // arranca cada rueda.
  const continuation = previous
    ? buildWheelContinuation(rotaType, previous, previousDays, pool, shiftConfig)
    : undefined;
  // La cobertura sale de la rueda de guardias, justo después de las guardias AP: gasta el
  // turno del siguiente AP y va antes que los refuerzos si faltan profesionales.
  const input: AssignmentInput = {
    pool,
    days: dayClassifications,
    guardiasByDay: shiftsByDay.map(({ guardias }) => guardias.length),
    coberturasByDay: shiftsByDay.map(({ coberturas }) => coberturas.length),
    refuerzosByDay: shiftsByDay.map(({ refuerzos }) => refuerzos.length),
    configuredRefuerzosByDay: shiftsByDay.map(({ configuredRefuerzos }) => configuredRefuerzos),
    lapRefuerzoWheels: wheelsWithSeveralRefuerzos(dayClassifications, shiftConfig),
    continuation,
    vacations,
  };
  const assignWith = (guardiaTurn?: GuardiaTurn) => {
    const assigned = assignSingleWheel(input, { vacationGuardiaGap: leaveGuardiaGaps, guardiaTurn });
    const guardiaHours = new Map<string, number>();
    const coberturaHours = new Map<string, number>();
    const refuerzoHours = new Map<string, number>();
    const doctorsByDay = shiftsByDay.map(({ guardias, coberturas, refuerzos }, index) => {
      const slots = assigned[index];
      return [
        ...assignShifts(guardias, slots.guardias.slice(0, guardias.length), 'guardia', guardiaHours),
        ...assignShifts(coberturas, slots.guardias.slice(guardias.length), 'guardia_ac', coberturaHours),
        ...assignShifts(refuerzos, slots.refuerzos, 'refuerzo', refuerzoHours),
      ];
    });
    return { assigned, doctorsByDay };
  };
  // Con una guardia al día basta la regla fija de la rueda (`breakLapResonance`), con una pasada.
  const { assigned, doctorsByDay } = input.guardiasByDay.every((count) => count === 1)
    ? assignWith()
    : GUARDIA_TURNS.map((turn) => assignWith(turn))
        .map((result) => ({ ...result, score: assignmentUnevenness(pool, dayClassifications, result.doctorsByDay) }))
        .reduce((best, candidate) => (candidate.score < best.score ? candidate : best));

  const uncovered: UncoveredSlot[] = [];
  const guardiaGapsByDay: ShiftDetails[][] = [];
  const uncoveredGaps: UncoveredSlot[] = [];
  const schedule: DayAssignment[] = dayClassifications.map((dayInfo, index) => {
    const { guardias, coberturas, refuerzos } = shiftsByDay[index];
    const own = assigned[index].guardias.slice(0, guardias.length);
    const covers = assigned[index].guardias.slice(guardias.length);
    const extras = assigned[index].refuerzos;

    const date = toIsoDate(dayInfo.date);
    const uncoveredOf = (shifts: ShiftDetails[], chosen: (DoctorInput | undefined)[]): ShiftDetails[] =>
      shifts.filter((_, slot) => chosen[slot] === undefined);
    const slotsOf = (shifts: ShiftDetails[], role: ShiftRole): UncoveredSlot[] =>
      shifts.map(({ durationHours }) => ({ date, role, durationHours }));

    const uncoveredGuardias = uncoveredOf(guardias, own);
    guardiaGapsByDay.push(leaveGuardiaGaps ? uncoveredGuardias : []);
    if (!leaveGuardiaGaps) {
      uncovered.push(...slotsOf(uncoveredGuardias, 'guardia'));
    }
    uncovered.push(...slotsOf(uncoveredOf(refuerzos, extras), 'refuerzo'));
    uncoveredGaps.push(...slotsOf(uncoveredOf(coberturas, covers), 'guardia'));

    return {
      ...dayInfo,
      doctors: doctorsByDay[index],
    };
  });

  return {
    year,
    rotaType,
    pool,
    doctorsPerDay: Math.max(...shiftsByDay.map(({ guardias }) => guardias.length)),
    schedule,
    restingOnFirstDay: continuation?.restingOnFirstDay ?? [],
    uncovered,
    guardiaGapsByDay,
    uncoveredGaps,
  };
}

/**
 * Completa las horas mensuales de cada AC con refuerzos. Si un AC no llega a 135h en
 * un mes, hace refuerzos (horario de refuerzo) el día anterior a alguna de sus
 * guardias de ese mes, tantos como hagan falta, mientras quede hueco: el día anterior
 * debe estar en el mismo mes, no ser su día de descanso ni de vacaciones ni tener ya
 * cubiertos todos los refuerzos. De los libres de ese día toma el más largo. Los meses
 * se recorren en el orden del periodo (de febrero a enero); dentro del periodo no se
 * repite ningún mes natural. Devuelve las plazas de refuerzo reservadas de cada día
 * (posiciones en `dayShifts`) y los avisos de los meses que no se han podido completar.
 */
function planAcRefuerzos(
  acRota: AssignedRota,
  dayClassifications: DayInfo[],
  shiftConfig: ShiftConfig,
  vacations: VacationDays = new Map(),
): { reservedByDay: Set<number>[]; warnings: string[] } {
  const { schedule, pool, restingOnFirstDay } = acRota;
  const indexByDate = new Map(schedule.map((day, index) => [toIsoDate(day.date), index]));
  const refuerzosByDay = dayClassifications.map((day) => dayShifts(day, shiftConfig).refuerzos);
  const reservedByDay = schedule.map(() => new Set<number>());
  // Plaza libre más larga del día; a igual duración, la primera.
  const longestFreeSlot = (index: number): number | undefined =>
    refuerzosByDay[index]
      .map((shift, slot) => ({ slot, hours: shift.durationHours }))
      .filter(({ slot }) => !reservedByDay[index].has(slot))
      .sort((left, right) => right.hours - left.hours)[0]?.slot;
  const hasDoctor = (index: number | undefined, doctorId: string): boolean =>
    index !== undefined && schedule[index].doctors.some((doctor) => doctor.doctorId === doctorId);
  const shortfalls: string[] = [];

  for (const month of PERIOD_MONTHS) {
    const monthDays = schedule
      .map((day, index) => ({ day, index }))
      .filter(({ day }) => day.date.getUTCMonth() === month);
    if (monthDays.length === 0) {
      continue;
    }
    const hoursOf = (doctorId: string): number =>
      monthDays.reduce(
        (sum, { day }) =>
          sum +
          day.doctors
            .filter((doctor) => doctor.doctorId === doctorId)
            .reduce((total, doctor) => total + doctor.durationHours, 0),
        0,
      );

    // Primero quien más horas necesita.
    const deficits = pool
      .map((doctor) => ({ doctor, missing: AC_MIN_HOURS_MONTH - hoursOf(doctor.id) }))
      .filter(({ missing }) => missing > 0)
      .sort((left, right) => right.missing - left.missing);

    for (const { doctor } of deficits) {
      let missing = AC_MIN_HOURS_MONTH - hoursOf(doctor.id);
      const guardiaDays = monthDays.filter(({ day }) =>
        day.doctors.some((ref) => ref.doctorId === doctor.id && ref.role !== 'refuerzo'),
      );

      for (const { day } of guardiaDays) {
        if (missing <= 0) {
          break;
        }
        const refuerzoDate = addDays(toIsoDate(day.date), -1);
        const refuerzoIndex = indexByDate.get(refuerzoDate);
        if (
          refuerzoIndex === undefined ||
          schedule[refuerzoIndex].date.getUTCMonth() !== month ||
          // Quien trabajó el 31 de enero anterior descansa el 1 de febrero.
          (refuerzoIndex === 0 && restingOnFirstDay.includes(doctor.id)) ||
          hasDoctor(refuerzoIndex, doctor.id) ||
          isOnVacation(vacations, doctor.id, refuerzoDate) ||
          hasDoctor(indexByDate.get(addDays(refuerzoDate, -1)), doctor.id)
        ) {
          continue;
        }
        const slot = longestFreeSlot(refuerzoIndex);
        if (slot === undefined) {
          continue;
        }

        const shift = refuerzosByDay[refuerzoIndex][slot];
        schedule[refuerzoIndex].doctors.push({
          doctorId: doctor.id,
          doctorName: doctor.name,
          role: 'refuerzo',
          ...shift,
        });
        reservedByDay[refuerzoIndex].add(slot);
        missing -= shift.durationHours;
      }

      if (missing > 0) {
        shortfalls.push(`${doctor.name} (${MONTH_NAMES[month]}, faltan ${missing}h)`);
      }
    }
  }

  const warnings =
    shortfalls.length > 0
      ? [
          `No hay hueco para más refuerzos y algunos profesionales AC quedan por debajo de ${AC_MIN_HOURS_MONTH}h en el mes: ${shortfalls.join('; ')}.`,
        ]
      : [];

  return { reservedByDay, warnings };
}

/**
 * Estadísticas y avisos de límites del periodo de un cuadrante ya asignado. `uncoveredGaps` son
 * los huecos de la guardia AC que AP no ha podido cubrir: avisan como turnos AC sin cubrir.
 */
function finalizeRota(
  rota: AssignedRota,
  extraWarnings: string[] = [],
  uncoveredGaps: UncoveredSlot[] = [],
): RotaSchedule {
  const { year, rotaType, pool, schedule } = rota;
  const uncovered = [...rota.uncovered, ...uncoveredGaps].sort((left, right) =>
    compareIsoDates(left.date, right.date),
  );
  const targetHours = buildTargetHours(rotaType, pool);
  const stats = calculateStats(schedule, pool, targetHours);
  // Los turnos sin cubrir por vacaciones y las guardias AC que cubre AP siguen siendo
  // cobertura del periodo: sin ellos, unas vacaciones harían parecer el grupo demasiado grande
  // (AC) o esconderían que es pequeño (AP).
  const totalCapacityHours =
    schedule.reduce(
      (sum, day) => sum + day.doctors.reduce((total, doctor) => total + doctor.durationHours, 0),
      0,
    ) + [...rota.uncovered, ...rota.guardiaGapsByDay.flat()].reduce((sum, slot) => sum + slot.durationHours, 0);
  const totalTargetHours = Object.values(targetHours).reduce((sum, value) => sum + value, 0);

  // Los límites de horas no bloquean la generación: el cuadrante se devuelve con un
  // único aviso agregado y la desviación de cada médico queda en las estadísticas.
  // AC tiene un mínimo (1.620h) y AP un máximo (425h).
  const warnings: string[] = [];
  if (rotaType === 'AC') {
    const shortfalls = stats
      .map((doctor) => doctor.targetHours - doctor.totalHours)
      .filter((shortfall) => shortfall > 0);
    if (shortfalls.length > 0) {
      const missingHours = shortfalls.reduce((sum, value) => sum + value, 0);
      const cause =
        totalCapacityHours < totalTargetHours
          ? `El grupo de ${pool.length} profesionales es demasiado grande para ${rotaType}: el objetivo de ${totalTargetHours}h supera la capacidad anual de cobertura de ${totalCapacityHours}h. `
          : '';
      const below =
        shortfalls.length === 1
          ? '1 profesional queda'
          : `${shortfalls.length} profesionales quedan`;
      warnings.push(
        `${cause}${below} por debajo del mínimo de ${AC_MIN_HOURS_YEAR}h; faltan ${missingHours}h en total.`,
      );
    }
  } else {
    const excesses = stats
      .map((doctor) => doctor.totalHours - doctor.targetHours)
      .filter((excess) => excess > 0);
    if (excesses.length > 0) {
      const excessHours = excesses.reduce((sum, value) => sum + value, 0);
      const minDoctors = Math.ceil(totalCapacityHours / AP_MAX_HOURS_YEAR);
      const cause =
        totalCapacityHours > totalTargetHours
          ? `El grupo de ${pool.length} profesionales es demasiado pequeño para ${rotaType}: la cobertura anual de ${totalCapacityHours}h supera el máximo de ${AP_MAX_HOURS_YEAR}h por profesional (se necesitan al menos ${minDoctors} profesionales). `
          : '';
      const above =
        excesses.length === 1
          ? '1 profesional queda'
          : `${excesses.length} profesionales quedan`;
      warnings.push(
        `${cause}${above} por encima del máximo de ${AP_MAX_HOURS_YEAR}h; sobran ${excessHours}h en total.`,
      );
    }
  }
  if (uncovered.length > 0) {
    const slots = uncovered.map((slot) => `${slot.date} (${slot.role})`).join(', ');
    const count =
      uncovered.length === 1 ? `Queda 1 turno de ${rotaType}` : `Quedan ${uncovered.length} turnos de ${rotaType}`;
    warnings.push(`${count} sin cubrir porque no hay profesionales disponibles por vacaciones: ${slots}.`);
  }
  warnings.push(...extraWarnings);

  return {
    year,
    rotaType,
    doctorsPerDay: rota.doctorsPerDay,
    schedule: [...schedule].sort((left, right) =>
      compareIsoDates(toIsoDate(left.date), toIsoDate(right.date)),
    ),
    stats: { doctors: stats },
    warnings,
  };
}

/**
 * Genera un único cuadrante sin interacción con el otro grupo: AC sólo con sus guardias
 * diarias y AP con sus guardias y todos los refuerzos. El producto usa `generateRotas`.
 */
export function generateRota(
  year: number,
  rotaType: RotaType,
  pool: DoctorInput[],
  dayClassifications: DayInfo[],
  shiftConfig: ShiftConfig,
  vacations: VacationDays = new Map(),
): RotaSchedule {
  return finalizeRota(assignRota(year, rotaType, pool, dayClassifications, shiftConfig, { vacations }));
}

/**
 * Genera de una sola vez los cuadrantes AC y AP del periodo (del 1 de febrero de `year` al
 * 31 de enero siguiente, `dayClassifications`). Cada día tiene las guardias AC, las guardias
 * AP y los refuerzos de `dayShifts`. Los refuerzos los cubre AP
 * salvo los que necesita un AC para llegar a sus horas mensuales (`planAcRefuerzos`),
 * que se reservan antes de asignar AP. Con `previousPeriod`, cada grupo que ya tenía
 * cuadrante del periodo anterior lo continúa (cada rueda arranca tras el último médico que la
 * usó, descanso el 1 de febrero para quien trabajó el 31 de enero). Cada grupo se asigna
 * en el orden recibido y el resultado es determinista. Nadie sale en sus días de
 * `vacations`; los turnos que no se pueden cubrir por ellas quedan vacíos, con aviso.
 * Si al AC al que le toca una guardia está de vacaciones, la rueda AC avanza como si la
 * hubiera hecho y esa guardia AC, con su horario, la cubre el siguiente de la rueda de guardias
 * AP (`guardia_ac` en el cuadrante AP); si AP no puede, avisa el cuadrante AC.
 */
export function generateRotas(
  year: number,
  acPool: DoctorInput[],
  apPool: DoctorInput[],
  dayClassifications: DayInfo[],
  shiftConfig: ShiftConfig,
  previousPeriod?: PreviousPeriod,
  vacations: VacationDays = new Map(),
): { ac: RotaSchedule; ap: RotaSchedule } {
  const acRota = assignRota(year, 'AC', acPool, dayClassifications, shiftConfig, {
    previous: previousPeriod?.ac,
    previousDays: previousPeriod?.days,
    vacations,
    leaveGuardiaGaps: true,
  });
  const { reservedByDay, warnings } = planAcRefuerzos(acRota, dayClassifications, shiftConfig, vacations);
  const apRota = assignRota(year, 'AP', apPool, dayClassifications, shiftConfig, {
    reservedRefuerzosByDay: reservedByDay,
    previous: previousPeriod?.ap,
    previousDays: previousPeriod?.days,
    vacations,
    acGuardiaGapsByDay: acRota.guardiaGapsByDay,
  });

  return { ac: finalizeRota(acRota, warnings, apRota.uncoveredGaps), ap: finalizeRota(apRota) };
}
