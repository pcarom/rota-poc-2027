import { compareIsoDates, toIsoDate } from '../common/date.utils';
import { DayInfo, DoctorInput, RotaType, ShiftRole } from './scheduling.types';
import { WheelId, wheelForDay } from './single-wheel';

/** Turno persistido de un cuadrante anterior, en el orden de `rota_assignments` (fecha, id). */
export interface PreviousAssignment {
  date: string; // AAAA-MM-DD
  doctorId: string;
  role: ShiftRole;
}

/** Cuadrante del periodo anterior del mismo tipo y equipo. */
export interface PreviousPeriodRota {
  poolOrder: DoctorInput[];
  assignments: PreviousAssignment[]; // ordenadas por fecha y, dentro del día, por id
}

/** Lo necesario para continuar los cuadrantes del periodo anterior. */
export interface PreviousPeriod {
  days: DayInfo[]; // classifyPeriod(Y-1, festivos del periodo Y-1)
  ac?: PreviousPeriodRota;
  ap?: PreviousPeriodRota;
}

/** Punto de partida de las ruedas que continúa el periodo anterior. */
export interface WheelContinuation {
  /** Arranque de la rueda única de guardias. */
  guardia?: number;
  /** Arranque de cada rueda de refuerzos (sólo AP; vacío en AC). */
  refuerzo: Partial<Record<WheelId, number>>;
  /** Médicos que trabajaron el día anterior al primer día: no salen ese día. */
  restingOnFirstDay: string[];
}

/**
 * Puntero (posición en el grupo actual, en el orden de la petición) que sigue al último
 * médico de una rueda en el periodo anterior: el siguiente a él si sigue en el grupo; si se
 * fue, el siguiente superviviente tras él en el orden de entonces (circular). `undefined`
 * si no estaba ni está: esa rueda arranca por defecto.
 */
function nextPointer(
  lastDoctorId: string,
  previousOrder: DoctorInput[],
  positionById: ReadonlyMap<string, number>,
): number | undefined {
  const current = positionById.get(lastDoctorId);
  if (current !== undefined) {
    return (current + 1) % positionById.size;
  }

  const previousPosition = previousOrder.findIndex((doctor) => doctor.id === lastDoctorId);
  if (previousPosition < 0) {
    return undefined;
  }
  for (let step = 1; step < previousOrder.length; step += 1) {
    const candidate = previousOrder[(previousPosition + step) % previousOrder.length];
    const position = positionById.get(candidate.id);
    if (position !== undefined) {
      return position;
    }
  }
  return undefined;
}

/**
 * Calcula desde dónde arranca cada rueda al continuar el cuadrante del periodo anterior:
 * el médico siguiente al último que hizo un turno de esa rueda. Los días se
 * reclasifican con `previousDays` (las filas guardadas no saben qué día era festivo
 * oficial). `previous.assignments` debe venir ordenada por fecha y, dentro del día, por id.
 * `undefined` si ningún médico del orden anterior sigue en `pool` (nada que continuar).
 */
export function buildWheelContinuation(
  rotaType: RotaType,
  previous: PreviousPeriodRota,
  previousDays: DayInfo[],
  pool: DoctorInput[],
): WheelContinuation | undefined {
  const positionById = new Map(pool.map((doctor, index) => [doctor.id, index]));
  if (!previous.poolOrder.some((doctor) => positionById.has(doctor.id))) {
    return undefined;
  }

  const wheelByDate = new Map(previousDays.map((day) => [toIsoDate(day.date), wheelForDay(day)]));
  const lastDate = previousDays.length > 0 ? toIsoDate(previousDays[previousDays.length - 1].date) : '';

  let lastGuardia: string | undefined;
  let lastGuardiaDate = '';
  const lastRefuerzoByWheel = new Map<WheelId, string>();
  const restingOnFirstDay = new Set<string>();

  for (const assignment of previous.assignments) {
    const wheel = wheelByDate.get(assignment.date);
    if (assignment.date === lastDate) {
      restingOnFirstDay.add(assignment.doctorId);
    }
    if (wheel === undefined) {
      continue;
    }
    // Todo lo que no es refuerzo sale de la rueda de guardias; la guardia AC que cubre un AP
    // va en la rueda de guardias AP, tras la guardia AP del día.
    if (assignment.role !== 'refuerzo') {
      lastGuardia = assignment.doctorId;
      lastGuardiaDate = assignment.date;
    } else if (rotaType === 'AP') {
      lastRefuerzoByWheel.set(wheel, assignment.doctorId);
    }
  }

  const next = (doctorId: string) => nextPointer(doctorId, previous.poolOrder, positionById);
  const refuerzo: Partial<Record<WheelId, number>> = {};
  for (const [wheel, doctorId] of lastRefuerzoByWheel) {
    const pointer = next(doctorId);
    if (pointer !== undefined) {
      refuerzo[wheel] = pointer;
    }
  }

  // Un día AC sin guardia AC es un hueco (el AC del turno estaba de vacaciones y la cubrió AP),
  // y en el periodo la rueda AC avanza en cada hueco: los del final del periodo también cuentan.
  // Un cuadrante sin huecos (anterior a la cobertura AP) siempre tiene guardia el último día.
  const trailingGaps =
    rotaType === 'AC'
      ? previousDays.filter((day) => compareIsoDates(toIsoDate(day.date), lastGuardiaDate) > 0).length
      : 0;
  const guardiaPointer = lastGuardia === undefined ? undefined : next(lastGuardia);

  return {
    guardia: guardiaPointer === undefined ? undefined : (guardiaPointer + trailingGaps) % pool.length,
    refuerzo,
    restingOnFirstDay: [...restingOnFirstDay],
  };
}
