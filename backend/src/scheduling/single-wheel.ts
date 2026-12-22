import { addDays, toIsoDate } from "../common/date.utils";
import type { WheelContinuation } from "./continuation";
import { InfeasiblePoolError } from "./errors";
import { DayInfo, DoctorInput } from "./scheduling.types";
import { VacationDays, isOnVacation } from "./vacations";

const WORKDAYS_PER_WEEK = 5;
const DAYS_PER_WEEK = 7;

/** Método con el que se generan todos los cuadrantes; se persiste en `rotas.strategy`. */
export const ASSIGNMENT_METHOD = "single-wheel" as const;

export type WheelId = "weekday" | "saturday" | "sunday" | "holiday";

/**
 * Rueda a la que pertenece un día. Un festivo oficial va siempre a la rueda de
 * festivos aunque caiga en sábado o domingo; un domingo normal tiene la suya.
 */
export function wheelForDay(day: DayInfo): WheelId {
  if (day.publicHoliday) {
    return "holiday";
  }
  const weekday = day.date.getUTCDay();
  if (weekday === 0) {
    return "sunday";
  }
  return weekday === 6 ? "saturday" : "weekday";
}

export interface AssignmentInput {
  pool: DoctorInput[];
  // Días del periodo en orden cronológico; el resto de listas usan su mismo índice.
  days: DayInfo[];
  // Guardias propias del grupo cada día.
  guardiasByDay: number[];
  // Guardias AC que cubre este grupo (sólo AP): salen de la rueda de guardias tras las propias.
  coberturasByDay?: number[];
  // Refuerzos que hace este grupo cada día.
  refuerzosByDay?: number[];
  // Refuerzos configurados cada día, los haga quien los haga; sin ellos, `refuerzosByDay`.
  configuredRefuerzosByDay?: number[];
  // Ruedas de refuerzos con 2 o más refuerzos en todos sus días: giran en cada vuelta exacta.
  lapRefuerzoWheels?: ReadonlySet<WheelId>;
  // Continuación del periodo anterior; sin ella las ruedas arrancan como siempre.
  continuation?: WheelContinuation;
  // Días de vacaciones de cada médico; sin ellas nadie está de vacaciones.
  vacations?: VacationDays;
}

/**
 * Médicos de un día, una posición por plaza y en el orden en que se eligieron (`undefined` =
 * plaza sin cubrir). `guardias` lleva primero las propias y después las coberturas.
 */
export interface DaySlots {
  guardias: (DoctorInput | undefined)[];
  refuerzos: (DoctorInput | undefined)[];
}

/** Giro de la rueda de guardias: cada `laps` vueltas (0 = nunca) avanza `steps` puestos sin deuda. */
export interface GuardiaTurn {
  laps: number;
  steps: number;
}

const NO_TURN: GuardiaTurn = { laps: 0, steps: 0 };
const ONE_STEP_PER_LAP: GuardiaTurn = { laps: 1, steps: 1 };

interface Wheel {
  pointer: number;
  // Turnos debidos, en orden FIFO: cada salto añade una entrada, de modo que un mismo
  // médico puede aparecer varias veces (una por turno que se le ha saltado).
  pending: string[];
  // Plazas propias que ha dado la rueda (con huecos, sin coberturas) y cuántas llevaba en su
  // último giro por vuelta exacta.
  consumed: number;
  turnedAt: number;
}

/**
 * Punteros iniciales escalonados: laborables 0, sábados ⌊N/4⌋, domingos ⌊2N/4⌋ y
 * festivos ⌊3N/4⌋ (N = tamaño del grupo).
 *
 * Si todas las ruedas arrancaran desde el primer médico, la cabeza de la lista
 * recibiría a la vez el primer turno de todas las ruedas y, a partir de ahí, el +1
 * de cada rueda coincidiría sobre los mismos médicos. Repartir los orígenes reparte
 * también esa carga (ver docs/STRATEGY_COMPARISON.md).
 */
export function staggeredInitialPointers(poolSize: number): Record<WheelId, number> {
  return {
    weekday: 0,
    saturday: Math.floor(poolSize / 4),
    sunday: Math.floor((2 * poolSize) / 4),
    holiday: Math.floor((3 * poolSize) / 4),
  };
}

/**
 * Asignación por rueda única: las guardias recorren el grupo en una sola rueda, en el
 * orden de la lista, todos los días del periodo sin distinguir laborable, sábado, domingo,
 * festivo ni festivo especial. Arranca en `continuation.guardia` o, sin cuadrante del periodo
 * anterior, en el primer médico.
 *
 * Los refuerzos tienen cuatro ruedas por tipo de día (laborables, sábados, domingos,
 * festivos) con punteros escalonados (`staggeredInitialPointers`) y desplazados ⌊N/2⌋
 * respecto al arranque de las guardias, para que la guardia y el refuerzo de un mismo día
 * no recaigan en médicos contiguos de la lista. Con cuadrante del periodo anterior, cada
 * rueda de refuerzos continúa tras el último médico que hizo un turno de ella y quien
 * trabajó el 31 de enero descansa el 1 de febrero (`input.continuation`). Cada día se
 * cubren primero las guardias y después los refuerzos; un médico elegido para la guardia
 * no está disponible para el refuerzo de ese día. Si un día requiere varios médicos de
 * una rueda, se toman los siguientes. Las coberturas (`coberturasByDay`, guardias AC que hace
 * AP) salen de la rueda de guardias tras las propias y antes que los refuerzos.
 *
 * Choque con el día de descanso: «saltar y conservar turno». Un médico no está
 * descansado si hizo guardia el día anterior (en cualquier rueda) o ya ha sido
 * elegido ese mismo día. Si le toca en su rueda y no está descansado, se salta, el
 * puntero avanza sobre él y se anota una deuda en la cola de pendientes de esa rueda.
 * Cada salto genera una deuda, aunque el médico ya tuviera otras: la cola admite
 * repeticiones. Al llenar un día se consideran primero los pendientes (FIFO) y
 * después la rueda desde su puntero; elegir a alguien de la cola consume UNA deuda.
 * Un médico nunca sale dos veces el mismo día, aunque acumule varias deudas.
 *
 * Descanso blando: si en todo el grupo no hay suficientes descansados para cubrir el
 * día, se completa con no descansados siguiendo el orden de la rueda (pendientes
 * primero). Esos huecos no generan deuda nueva: no se ha saltado a nadie, se ha
 * incumplido el descanso porque no había alternativa. Sin vacaciones ni coberturas esta rama
 * es inalcanzable desde `generateRota`: su tamaño mínimo de grupo, 2 × pico de turnos
 * propios, garantiza siempre suficientes descansados. Lanza `InfeasiblePoolError` si algún
 * día no tiene suficientes médicos distintos para sus turnos propios (sin las coberturas,
 * que son de mejor esfuerzo).
 *
 * Vacaciones (`input.vacations`): restricción dura, también en el descanso blando. Quien
 * está de vacaciones se salta SIN apuntar deuda (sus turnos pasan a los siguientes y a la
 * vuelta ocupa su sitio natural en la rueda); las deudas que ya tuviera por descanso se
 * conservan hasta que vuelva. Si un día no hay disponibles para todos los huecos, se
 * cubren los que se puedan (primero la guardia) y el resto queda sin cubrir: son siempre
 * las últimas plazas (`undefined`), nunca un error.
 *
 * `vacationGuardiaGap` (desactivada por defecto; la usa el grupo AC): si, tras cobrar las
 * deudas libres de la cola, el médico del puntero de la rueda de guardias está de
 * vacaciones, el puntero avanza un puesto SIN deuda y esa guardia queda vacía (hueco) en
 * lugar de pasar al siguiente: los demás conservan exactamente sus días y el hueco lo cubre
 * otro grupo. Con varias guardias se decide plaza a plaza, así que el hueco queda en su
 * posición. Sólo afecta al médico del puntero; un ausente al que se llega tras un salto
 * por descanso se salta sin deuda como siempre. Las ruedas de refuerzos no cambian.
 *
 * `breakWeeklyResonance` (activada por defecto) aplica la corrección de la resonancia
 * semanal a la rueda de refuerzos de laborables; ver `startsFullWorkWeek`.
 *
 * `breakLapResonance` (activada por defecto) corrige la resonancia de la vuelta: si el tamaño
 * del grupo N es múltiplo de 7 y hay una guardia al día, cada vuelta dura semanas completas y
 * cada médico caería siempre el mismo día. Por eso, al terminar una vuelta (N plazas propias,
 * contando las que quedan como hueco y no las coberturas) la rueda de guardias avanza un puesto
 * SIN apuntar deuda. El saltado hace el último turno de la vuelta siguiente, así que nadie
 * pierde guardias. Las ruedas de refuerzos de `lapRefuerzoWheels` giran igual, pero sólo si la
 * vuelta termina al acabar un día (en laborables, sólo si no actúa la corrección semanal).
 *
 * `guardiaTurn` sustituye esa regla en la rueda de guardias por otro giro. Con una dotación que
 * no sea de una guardia al día ninguno vale siempre (el mismo giro rompe unas resonancias y
 * crea otras), y quien llama elige midiendo (`assignRota`). Si la vuelta termina a mitad de día,
 * la rueda gira ahí mismo, entre dos plazas del día.
 */
export function assignSingleWheel(
  input: AssignmentInput,
  {
    breakWeeklyResonance = true,
    breakLapResonance = true,
    vacationGuardiaGap = false,
    guardiaTurn,
  }: {
    breakWeeklyResonance?: boolean;
    breakLapResonance?: boolean;
    vacationGuardiaGap?: boolean;
    guardiaTurn?: GuardiaTurn;
  } = {},
): DaySlots[] {
  const { pool, days, guardiasByDay } = input;
  const size = pool.length;
  const doctorById = new Map(pool.map((doctor) => [doctor.id, doctor]));
  const { continuation } = input;
  const vacations: VacationDays = input.vacations ?? new Map();
  const initialPointers = staggeredInitialPointers(size);
  const newWheel = (pointer: number): Wheel => ({ pointer, pending: [], consumed: 0, turnedAt: 0 });
  // Un puntero continuado se usa tal cual; el desplazamiento sólo vale para el arranque por defecto.
  const buildRefuerzoWheels = (): Record<WheelId, Wheel> => {
    const start = (wheel: WheelId): number =>
      (continuation?.refuerzo[wheel] ?? initialPointers[wheel] + Math.floor(size / 2)) % size;
    return {
      weekday: newWheel(start("weekday")),
      saturday: newWheel(start("saturday")),
      sunday: newWheel(start("sunday")),
      holiday: newWheel(start("holiday")),
    };
  };
  // Rueda única: todas las guardias, sea cual sea el tipo de día, comparten esta rueda (puntero y deuda).
  const guardiaWheel = newWheel((continuation?.guardia ?? 0) % size);
  const refuerzoWheels = buildRefuerzoWheels();
  const lastAssigned = new Map<string, string>();
  // Quien trabajó el 31 de enero anterior descansa el primer día del periodo.
  if (days.length > 0) {
    const dayBeforeFirst = addDays(toIsoDate(days[0].date), -1);
    for (const doctorId of continuation?.restingOnFirstDay ?? []) {
      lastAssigned.set(doctorId, dayBeforeFirst);
    }
  }
  const result: DaySlots[] = [];

  // Corrección semanal: refuerzos configurados de una semana completa, múltiplo del grupo.
  const configuredRefuerzos = input.configuredRefuerzosByDay ?? input.refuerzosByDay ?? [];
  const startsResonantWeek = (dayIndex: number): boolean => {
    if (!breakWeeklyResonance || !startsFullWorkWeek(days, dayIndex)) {
      return false;
    }
    const weekly = configuredRefuerzos
      .slice(dayIndex, dayIndex + WORKDAYS_PER_WEEK)
      .reduce((sum, count) => sum + count, 0);
    return weekly > 0 && weekly % size === 0;
  };
  const defaultTurn = breakLapResonance && size % DAYS_PER_WEEK === 0 ? ONE_STEP_PER_LAP : NO_TURN;
  const turn = guardiaTurn ?? defaultTurn;
  const turnsOnLap = new Set<Wheel>();
  if (breakLapResonance) {
    for (const wheel of input.lapRefuerzoWheels ?? []) {
      if (wheel !== "weekday" || !days.some((_, dayIndex) => startsResonantWeek(dayIndex))) {
        turnsOnLap.add(refuerzoWheels[wheel]);
      }
    }
  }
  // `turnedAt` evita girar dos veces por la misma vuelta si hay días sin turnos entre medias.
  const turnAfterLaps = (wheel: Wheel, { laps, steps }: GuardiaTurn): void => {
    if (laps > 0 && wheel.consumed > wheel.turnedAt && wheel.consumed % (size * laps) === 0) {
      wheel.pointer = (wheel.pointer + steps) % size;
      wheel.turnedAt = wheel.consumed;
    }
  };

  for (const [dayIndex, day] of days.entries()) {
    // Si los refuerzos de la semana dan vueltas exactas, cada médico cae siempre el mismo día
    // (el del viernes no llega nunca al sábado). Como se hace a mano, el lunes de cada semana
    // de 5 laborables se salta un puesto SIN apuntar deuda: el saltado hace el viernes, así
    // que nadie pierde refuerzos y el día de cada uno va rotando.
    if (startsResonantWeek(dayIndex)) {
      const wheel = refuerzoWheels.weekday;
      wheel.pointer = (wheel.pointer + 1) % size;
    }
    const refuerzoWheel = refuerzoWheels[wheelForDay(day)];
    if (turnsOnLap.has(refuerzoWheel)) {
      turnAfterLaps(refuerzoWheel, ONE_STEP_PER_LAP);
    }

    const currentDate = toIsoDate(day.date);
    const previousDate = addDays(currentDate, -1);
    const guardias = guardiasByDay[dayIndex];
    const coberturas = input.coberturasByDay?.[dayIndex] ?? 0;
    const refuerzos = input.refuerzosByDay?.[dayIndex] ?? 0;
    const isRested = (doctorId: string): boolean =>
      lastAssigned.get(doctorId) !== previousDate;
    const isAway = (doctorId: string): boolean => isOnVacation(vacations, doctorId, currentDate);

    if (size < guardias + refuerzos) {
      throw new InfeasiblePoolError(
        `No hay suficientes profesionales elegibles el ${currentDate}. El grupo es demasiado pequeño.`,
      );
    }

    const chosen: string[] = [];
    const isFree = (doctorId: string): boolean =>
      isRested(doctorId) && !chosen.includes(doctorId) && !isAway(doctorId);
    const fill = (wheel: Wheel, count: number): void => {
      const target = chosen.length + count;
      const freeCount = pool.filter((doctor) => isFree(doctor.id)).length;

      if (freeCount >= count) {
        // Primero la deuda de la rueda (FIFO): sólo quien esté descansado y aún no
        // elegido hoy; cada elección consume una única deuda (la más antigua suya).
        for (const doctorId of [...wheel.pending]) {
          if (chosen.length < target && isFree(doctorId)) {
            chosen.push(doctorId);
            wheel.pending.splice(wheel.pending.indexOf(doctorId), 1);
          }
        }
        // Después la rueda; quien no pueda salir hoy se salta y suma una deuda.
        for (let step = 0; chosen.length < target && step < size; step += 1) {
          const doctorId = pool[wheel.pointer].id;
          wheel.pointer = (wheel.pointer + 1) % size;
          if (isFree(doctorId)) {
            chosen.push(doctorId);
          } else if (!isAway(doctorId)) {
            wheel.pending.push(doctorId);
          }
        }
        if (chosen.length < target) {
          throw new InfeasiblePoolError(
            `No hay suficientes profesionales elegibles el ${currentDate}. El grupo es demasiado pequeño.`,
          );
        }
        return;
      }

      // Orden de rueda: pendientes primero y luego la rueda desde su puntero.
      // `offset` es la distancia al puntero (null si viene de la cola de pendientes).
      const candidates: { id: string; offset: number | null }[] = [
        ...wheel.pending.map((id) => ({ id, offset: null })),
        ...pool.map((_, offset) => ({
          id: pool[(wheel.pointer + offset) % size].id,
          offset,
        })),
      ];
      const seen = new Set<string>(chosen);
      const ordered = candidates.filter(
        (entry) => !isAway(entry.id) && !seen.has(entry.id) && seen.add(entry.id),
      );
      const picks = [
        ...ordered.filter((entry) => isRested(entry.id)),
        ...ordered.filter((entry) => !isRested(entry.id)),
      ].slice(0, count);

      let furthest = -1;
      for (const pick of picks) {
        chosen.push(pick.id);
        if (pick.offset === null) {
          wheel.pending.splice(wheel.pending.indexOf(pick.id), 1);
        } else {
          furthest = Math.max(furthest, pick.offset);
        }
      }
      wheel.pointer = (wheel.pointer + furthest + 1) % size;
    };

    // Elige `count` médicos de la rueda; las plazas que no se puedan cubrir son las últimas.
    const take = (wheel: Wheel, count: number): (DoctorInput | undefined)[] => {
      const first = chosen.length;
      if (count > 0) {
        fill(wheel, count);
      }
      return Array.from({ length: count }, (_, slot) => doctorById.get(chosen[first + slot]));
    };
    // Modo hueco: la plaza del ausente queda vacía para que la cubra el otro grupo y el resto
    // del grupo conserve sus días; una deuda libre en la cola se cobra antes.
    const takeOrLeaveGap = (wheel: Wheel): DoctorInput | undefined => {
      if (!wheel.pending.some(isFree) && isAway(pool[wheel.pointer].id)) {
        wheel.pointer = (wheel.pointer + 1) % size;
        return undefined;
      }
      return take(wheel, 1)[0];
    };

    // Las guardias propias se eligen por tramos que acaban donde acaba la vuelta: si es a mitad
    // de día, la rueda gira ahí y nadie pierde su turno. Las coberturas van con el último tramo.
    const guardiaSlots: (DoctorInput | undefined)[] = [];
    let remaining = guardias;
    do {
      if (remaining > 0) {
        turnAfterLaps(guardiaWheel, turn);
      }
      const leftInLap = size - (guardiaWheel.consumed % size);
      const own = turn.laps > 0 ? Math.min(remaining, leftInLap) : remaining;
      remaining -= own;
      const count = own + (remaining === 0 ? coberturas : 0);
      guardiaSlots.push(
        ...(vacationGuardiaGap
          ? Array.from({ length: count }, () => takeOrLeaveGap(guardiaWheel))
          : take(guardiaWheel, count)),
      );
      guardiaWheel.consumed += own;
    } while (remaining > 0);
    const refuerzoSlots = take(refuerzoWheel, refuerzos);
    refuerzoWheel.consumed += refuerzos;

    for (const doctorId of chosen) {
      lastAssigned.set(doctorId, currentDate);
    }
    result.push({ guardias: guardiaSlots, refuerzos: refuerzoSlots });
  }

  return result;
}

/**
 * Cierto si `days[index]` es un lunes y los cinco días siguientes del calendario (lunes a
 * viernes) son laborables que van a la rueda de laborables. Una semana con un festivo entre
 * semana ya descoloca la rueda por sí sola, y una semana partida (fin del periodo) no se toca.
 */
export function startsFullWorkWeek(days: DayInfo[], index: number): boolean {
  const monday = days[index];
  if (!monday || monday.date.getUTCDay() !== 1) {
    return false;
  }
  for (let offset = 0; offset < WORKDAYS_PER_WEEK; offset += 1) {
    const candidate = days[index + offset];
    if (
      !candidate ||
      toIsoDate(candidate.date) !== addDays(toIsoDate(monday.date), offset) ||
      wheelForDay(candidate) !== "weekday"
    ) {
      return false;
    }
  }
  return true;
}
