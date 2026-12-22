import { periodOf } from '../common/period';
import { toIsoDate } from '../common/date.utils';
import { DEFAULT_SHIFT_CONFIG, ShiftConfig, ShiftDay, dayCategory, shiftFromRange } from './shift-config';

// A partir del periodo que empieza este año (2027-2028) los horarios los configura cada
// equipo (`ShiftConfig`). Los periodos anteriores usan en todos sus días, también en enero,
// el horario histórico fijo, sin configuración.
export const SHIFTS_2027_FROM_YEAR = 2027;

export interface ShiftDetails {
  durationHours: number;
  shiftStart: string;
  shiftEnd: string;
}

/** Turnos de un día, una entrada por plaza: guardias AC, guardias AP y refuerzos. */
export interface DayShifts {
  ac: ShiftDetails[];
  ap: ShiftDetails[];
  refuerzos: ShiftDetails[];
}

/** true si la fecha es de un periodo con el régimen de horarios vigente desde SHIFTS_2027_FROM_YEAR. */
export function usesShifts2027(date: Date): boolean {
  return periodOf(toIsoDate(date)) >= SHIFTS_2027_FROM_YEAR;
}

const GUARDIA_17H: Readonly<ShiftDetails> = { durationHours: 17, shiftStart: '15:00', shiftEnd: '08:00+1' };
const GUARDIA_18H: Readonly<ShiftDetails> = { durationHours: 18, shiftStart: '15:00', shiftEnd: '09:00+1' };
const GUARDIA_23H: Readonly<ShiftDetails> = { durationHours: 23, shiftStart: '09:00', shiftEnd: '08:00+1' };
const REFUERZO_7H: Readonly<ShiftDetails> = { durationHours: 7, shiftStart: '15:00', shiftEnd: '22:00' };
const REFUERZO_12H: Readonly<ShiftDetails> = { durationHours: 12, shiftStart: '10:00', shiftEnd: '22:00' };

function historicalShifts(day: ShiftDay): DayShifts {
  const guardia =
    day.dayType === 'holiday' ? GUARDIA_23H : day.dayType === 'saturday' ? GUARDIA_18H : GUARDIA_17H;
  const refuerzo = day.dayType === 'holiday' ? REFUERZO_12H : REFUERZO_7H;
  return {
    ac: [guardia],
    ap: [guardia],
    refuerzos: day.specialHoliday || day.consecutiveHoliday ? [refuerzo, refuerzo] : [refuerzo],
  };
}

/**
 * Turnos del día: la única fuente de cuántas plazas hay de cada papel y con qué horario.
 * Antes del periodo 2027-2028 es el régimen histórico y se ignora `config`: una guardia AC y
 * una AP iguales y un refuerzo (7h de lunes a sábado y 12h en festivo), o dos en festivo
 * especial y en el segundo de dos festivos consecutivos. Desde él salen de la configuración
 * del equipo para la categoría del día.
 */
export function dayShifts(day: ShiftDay, config: ShiftConfig): DayShifts {
  if (!usesShifts2027(day.date)) {
    return historicalShifts(day);
  }

  const { ac, ap, refuerzos } = config[dayCategory(day)];
  return {
    ac: ac.map(shiftFromRange),
    ap: ap.map(shiftFromRange),
    refuerzos: refuerzos.map(shiftFromRange),
  };
}

/**
 * Horario de un refuerzo que se añade a mano: la primera plaza configurada que no cubra ya
 * uno de los refuerzos del día (`covered`, de AC y de AP); con todas cubiertas, la primera. Si
 * el día no tiene refuerzos configurados, el primero por defecto de su categoría.
 */
export function refuerzoShiftToAdd(
  day: ShiftDay,
  config: ShiftConfig,
  covered: readonly Pick<ShiftDetails, 'shiftStart' | 'shiftEnd'>[],
): ShiftDetails {
  const configured = dayShifts(day, config).refuerzos;
  if (configured.length === 0) {
    return shiftFromRange(DEFAULT_SHIFT_CONFIG[dayCategory(day)].refuerzos[0]);
  }
  const pending = [...covered];
  const uncovered = configured.find((shift) => {
    const match = pending.findIndex(
      ({ shiftStart, shiftEnd }) => shiftStart === shift.shiftStart && shiftEnd === shift.shiftEnd,
    );
    if (match >= 0) {
      pending.splice(match, 1);
    }
    return match < 0;
  });
  return uncovered ?? configured[0];
}
