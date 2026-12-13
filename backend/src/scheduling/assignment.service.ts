import { addDays, compareIsoDates, getIsoWeekday, toIsoDate } from '../common/date.utils';
import { PERIOD_START_MONTH } from '../common/period';
import { isSanidadSpecialHoliday } from '../common/sanidad-holidays';
import {
  PreviousPeriod,
  PreviousPeriodRota,
  buildWheelContinuation,
} from './continuation';
import { InfeasiblePoolError } from './errors';
import { ShiftConfig, dayCategory } from './shift-config';
import { refuerzoShiftDetails, usesShifts2027 } from './shifts';
import { calculateStats } from './stats.service';
import { assignSingleWheel } from './single-wheel';
import { VacationDays, isOnVacation } from './vacations';
import {
  DayAssignment,
  DayInfo,
  DoctorInput,
  RotaSchedule,
  RotaType,
  ShiftRole,
} from './scheduling.types';

export const AC_MIN_HOURS_YEAR = 1620;
export const AC_MIN_HOURS_MONTH = 135;
export const AP_MAX_HOURS_YEAR = 425;

export { InfeasiblePoolError };

const SUNDAY_ISO_WEEKDAY = 6;

const MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// Meses (0 = enero) en el orden del periodo: de febrero a enero.
const PERIOD_MONTHS = Array.from({ length: 12 }, (_, index) => (PERIOD_START_MONTH - 1 + index) % 12);

/**
 * Refuerzos del día, nunca más de 2. Antes del periodo 2027-2028: 2 en un festivo especial
 * de sanidad o en un festivo cuyo día anterior también es festivo; si no, 1. Desde él los
 * fija la configuración del equipo para la categoría del día, salvo el segundo de dos
 * festivos consecutivos, que siempre lleva 2. Sin `previousDay` (1 de febrero cuando no se
 * conoce el 31 de enero anterior) el día anterior es festivo si cae en domingo o es un
 * festivo especial.
 */
export function refuerzosForDay(
  day: DayInfo,
  previousDay: DayInfo | undefined,
  config: ShiftConfig,
): number {
  const configured = usesShifts2027(day.date) ? config[dayCategory(day)].refuerzos : day.specialHoliday ? 2 : 1;
  if (day.dayType !== 'holiday') {
    return configured;
  }
  const previousDate = addDays(toIsoDate(day.date), -1);
  const previousIsHoliday = previousDay
    ? previousDay.dayType === 'holiday'
    : getIsoWeekday(previousDate) === SUNDAY_ISO_WEEKDAY || isSanidadSpecialHoliday(previousDate);

  return previousIsHoliday ? 2 : configured;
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
  schedule: DayAssignment[];
  /** Médicos que trabajaron el 31 de enero anterior (continuidad); vacío sin ella */
  restingOnFirstDay: string[];
  /** Turnos que nadie del grupo ha podido cubrir por vacaciones, en orden de fecha. */
  uncovered: UncoveredSlot[];
  /** AC: guardias que la rueda AC deja como hueco por vacaciones para que las cubra AP. */
  guardiaGaps: UncoveredSlot[];
  /** AP: huecos de la guardia AC que AP no ha podido cubrir; avisan en el cuadrante AC. */
  uncoveredGaps: UncoveredSlot[];
}

interface UncoveredSlot {
  date: string;
  role: ShiftRole;
  durationHours: number;
}

interface AssignRotaOptions {
  /** AP: refuerzos de cada día ya reservados para un AC. */
  reservedRefuerzosByDay?: number[];
  /** Cuadrante del periodo anterior del mismo tipo y sus días. */
  previous?: PreviousPeriodRota;
  previousDays?: DayInfo[];
  vacations?: VacationDays;
  /** AC: la guardia del AC de vacaciones queda como hueco para AP (`vacationGuardiaGap`). */
  leaveGuardiaGaps?: boolean;
  /** AP: días (por índice) con un hueco de la guardia AC que cubre AP. */
  acGuardiaGapByDay?: boolean[];
}

/**
 * Asigna las plazas de un grupo: AC cubre la guardia AC del día; AP cubre la guardia
 * AP, la guardia AC de los días con hueco (`acGuardiaGapByDay`) y los refuerzos que no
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
  dayBeforePeriod: DayInfo | undefined,
  {
    reservedRefuerzosByDay = [],
    previous,
    previousDays = [],
    vacations = new Map(),
    leaveGuardiaGaps = false,
    acGuardiaGapByDay = [],
  }: AssignRotaOptions = {},
): AssignedRota {
  if (pool.length < 1) {
    throw new InfeasiblePoolError(`El grupo debe tener al menos 1 profesional (tiene ${pool.length}).`);
  }

  const refuerzosByDay = dayClassifications.map((day, index) =>
    rotaType === 'AP'
      ? Math.max(
          0,
          refuerzosForDay(day, dayClassifications[index - 1] ?? dayBeforePeriod, shiftConfig) -
            (reservedRefuerzosByDay[index] ?? 0),
        )
      : 0,
  );
  const coversByDay = dayClassifications.map((_, index) => (acGuardiaGapByDay[index] ? 1 : 0));

  // La cobertura de la guardia AC es de mejor esfuerzo: no sube el tamaño mínimo del grupo.
  const peakDoctorsPerDay = Math.max(...refuerzosByDay.map((refuerzos) => 1 + refuerzos));
  const minPool = peakDoctorsPerDay * 2;
  if (pool.length < minPool) {
    throw new InfeasiblePoolError(
      `El grupo de ${pool.length} profesionales es demasiado pequeño para ${rotaType}. Se necesitan al menos ${minPool} profesionales (${peakDoctorsPerDay} por día × 2 por la rotación del día de descanso).`,
    );
  }

  // La asignación recibe el grupo tal como llega; el periodo anterior sólo decide dónde
  // arranca cada rueda.
  const continuation = previous
    ? buildWheelContinuation(rotaType, previous, previousDays, pool)
    : undefined;
  // La cobertura sale de la rueda de guardias, justo después de la guardia AP: gasta el
  // turno del siguiente AP y va antes que los refuerzos si faltan profesionales.
  const requiredByDay = refuerzosByDay.map((refuerzos, index) => 1 + coversByDay[index] + refuerzos);
  const assigned = assignSingleWheel(
    {
      pool,
      days: dayClassifications,
      requiredByDay,
      refuerzosByDay,
      continuation,
      vacations,
    },
    { vacationGuardiaGap: leaveGuardiaGaps },
  );
  const uncovered: UncoveredSlot[] = [];
  const guardiaGaps: UncoveredSlot[] = [];
  const uncoveredGaps: UncoveredSlot[] = [];
  const schedule: DayAssignment[] = dayClassifications.map((dayInfo, index) => {
    const roleAt = (position: number): ShiftRole =>
      position === 0 ? 'guardia' : position <= coversByDay[index] ? 'guardia_ac' : 'refuerzo';
    // La rueda cubre primero las guardias: lo que falte son siempre las últimas plazas del día.
    for (let position = assigned[index].length; position < requiredByDay[index]; position += 1) {
      const role = roleAt(position);
      const slot: UncoveredSlot = {
        date: toIsoDate(dayInfo.date),
        role: role === 'refuerzo' ? 'refuerzo' : 'guardia',
        durationHours:
          role === 'refuerzo' ? refuerzoShiftDetails(dayInfo, shiftConfig).durationHours : dayInfo.durationHours,
      };
      if (role === 'guardia_ac') {
        uncoveredGaps.push(slot);
      } else if (leaveGuardiaGaps && role === 'guardia') {
        // En modo hueco la guardia AC sólo queda vacía por un hueco (el del puntero está de
        // vacaciones; si no, el descanso blando lo elegiría a él): la cubre AP.
        guardiaGaps.push(slot);
      } else {
        uncovered.push(slot);
      }
    }
    return {
      ...dayInfo,
      doctors: assigned[index].map((doctor, position) => {
        const role = roleAt(position);
        // El refuerzo siempre lleva su propio horario: la guardia del día y el refuerzo
        // nunca comparten horario (p. ej. sábado desde 2027, 24h de guardia pero 12h de
        // refuerzo), así que sin este horario propio el refuerzo heredaría el de la
        // guardia del día. La guardia AC cubierta por AP tiene el de la guardia del día.
        const refuerzoShift =
          role === 'refuerzo' ? refuerzoShiftDetails(dayInfo, shiftConfig) : undefined;
        return {
          doctorId: doctor.id,
          doctorName: doctor.name,
          role,
          ...refuerzoShift,
        };
      }),
    };
  });

  return {
    year,
    rotaType,
    pool,
    schedule,
    restingOnFirstDay: continuation?.restingOnFirstDay ?? [],
    uncovered,
    guardiaGaps,
    uncoveredGaps,
  };
}

/**
 * Completa las horas mensuales de cada AC con refuerzos. Si un AC no llega a 135h en
 * un mes, hace refuerzos (horario de refuerzo) el día anterior a alguna de sus
 * guardias de ese mes, tantos como hagan falta, mientras quede hueco: el día anterior
 * debe estar en el mismo mes, no ser su día de descanso ni de vacaciones ni tener ya
 * cubiertos todos los refuerzos. Los meses se recorren en el orden del periodo (de
 * febrero a enero); dentro del periodo no se repite ningún mes natural.
 * Devuelve los refuerzos AC reservados por día y los avisos de los meses que no se
 * han podido completar.
 */
function planAcRefuerzos(
  acRota: AssignedRota,
  dayClassifications: DayInfo[],
  shiftConfig: ShiftConfig,
  dayBeforePeriod: DayInfo | undefined,
  vacations: VacationDays = new Map(),
): { reservedByDay: number[]; warnings: string[] } {
  const { schedule, pool, restingOnFirstDay } = acRota;
  const indexByDate = new Map(schedule.map((day, index) => [toIsoDate(day.date), index]));
  const capacity = dayClassifications.map((day, index) =>
    refuerzosForDay(day, dayClassifications[index - 1] ?? dayBeforePeriod, shiftConfig),
  );
  const reservedByDay = schedule.map(() => 0);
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
            .reduce((total, doctor) => total + (doctor.durationHours ?? day.durationHours), 0),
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
          hasDoctor(indexByDate.get(addDays(refuerzoDate, -1)), doctor.id) ||
          reservedByDay[refuerzoIndex] >= capacity[refuerzoIndex]
        ) {
          continue;
        }

        const refuerzoDay = schedule[refuerzoIndex];
        const shift = refuerzoShiftDetails(refuerzoDay, shiftConfig);
        refuerzoDay.doctors.push({
          doctorId: doctor.id,
          doctorName: doctor.name,
          role: 'refuerzo',
          ...shift,
        });
        reservedByDay[refuerzoIndex] += 1;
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
  const { year, rotaType, pool, schedule, guardiaGaps } = rota;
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
      (sum, day) =>
        sum +
        day.doctors.reduce((total, doctor) => total + (doctor.durationHours ?? day.durationHours), 0),
      0,
    ) + [...rota.uncovered, ...guardiaGaps].reduce((sum, slot) => sum + slot.durationHours, 0);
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
    doctorsPerDay: 1,
    schedule: [...schedule].sort((left, right) =>
      compareIsoDates(toIsoDate(left.date), toIsoDate(right.date)),
    ),
    stats: { doctors: stats },
    warnings,
  };
}

/**
 * Genera un único cuadrante sin interacción con el otro grupo: AC sólo con su guardia
 * diaria y AP con su guardia y todos los refuerzos. El producto usa `generateRotas`.
 */
export function generateRota(
  year: number,
  rotaType: RotaType,
  pool: DoctorInput[],
  dayClassifications: DayInfo[],
  shiftConfig: ShiftConfig,
  dayBeforePeriod?: DayInfo,
  vacations: VacationDays = new Map(),
): RotaSchedule {
  return finalizeRota(assignRota(year, rotaType, pool, dayClassifications, shiftConfig, dayBeforePeriod, { vacations }));
}

/**
 * Genera de una sola vez los cuadrantes AC y AP del periodo (del 1 de febrero de `year` al
 * 31 de enero siguiente, `dayClassifications`). Cada día hay una guardia AC, una guardia
 * AP y uno o dos refuerzos (`refuerzosForDay`). Los refuerzos los cubre AP
 * salvo los que necesita un AC para llegar a sus horas mensuales (`planAcRefuerzos`),
 * que se reservan antes de asignar AP. Con `previousPeriod`, cada grupo que ya tenía
 * cuadrante del periodo anterior lo continúa (cada rueda arranca tras el último médico que la
 * usó, descanso el 1 de febrero para quien trabajó el 31 de enero). Cada grupo se asigna
 * en el orden recibido y el resultado es determinista. Nadie sale en sus días de
 * `vacations`; los turnos que no se pueden cubrir por ellas quedan vacíos, con aviso.
 * Si al AC al que le toca la guardia está de vacaciones, la rueda AC avanza como si la
 * hubiera hecho y esa guardia AC la cubre el siguiente de la rueda de guardias AP
 * (`guardia_ac` en el cuadrante AP); si AP no puede, avisa el cuadrante AC.
 */
export function generateRotas(
  year: number,
  acPool: DoctorInput[],
  apPool: DoctorInput[],
  dayClassifications: DayInfo[],
  shiftConfig: ShiftConfig,
  dayBeforePeriod?: DayInfo,
  previousPeriod?: PreviousPeriod,
  vacations: VacationDays = new Map(),
): { ac: RotaSchedule; ap: RotaSchedule } {
  const acRota = assignRota(year, 'AC', acPool, dayClassifications, shiftConfig, dayBeforePeriod, {
    previous: previousPeriod?.ac,
    previousDays: previousPeriod?.days,
    vacations,
    leaveGuardiaGaps: true,
  });
  const { reservedByDay, warnings } = planAcRefuerzos(
    acRota,
    dayClassifications,
    shiftConfig,
    dayBeforePeriod,
    vacations,
  );
  const gapDates = new Set(acRota.guardiaGaps.map((slot) => slot.date));
  const apRota = assignRota(year, 'AP', apPool, dayClassifications, shiftConfig, dayBeforePeriod, {
    reservedRefuerzosByDay: reservedByDay,
    previous: previousPeriod?.ap,
    previousDays: previousPeriod?.days,
    vacations,
    acGuardiaGapByDay: dayClassifications.map((day) => gapDates.has(toIsoDate(day.date))),
  });

  return { ac: finalizeRota(acRota, warnings, apRota.uncoveredGaps), ap: finalizeRota(apRota) };
}
