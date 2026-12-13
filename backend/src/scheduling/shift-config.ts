import { DayInfo } from './scheduling.types';
import type { ShiftDetails } from './shifts';

export type DayCategory =
  | 'weekday'
  | 'friday'
  | 'saturday'
  | 'sunday'
  | 'holiday'
  | 'special_holiday';

export const DAY_CATEGORIES: readonly DayCategory[] = [
  'weekday',
  'friday',
  'saturday',
  'sunday',
  'holiday',
  'special_holiday',
];

export const DAY_CATEGORY_LABELS: Readonly<Record<DayCategory, string>> = {
  weekday: 'Lunes a jueves',
  friday: 'Viernes',
  saturday: 'Sábado',
  sunday: 'Domingo',
  holiday: 'Festivo',
  special_holiday: 'Festivo especial',
};

/** Horas en punto con formato 'HH:00'. */
export interface ShiftRange {
  start: string;
  end: string;
}

export interface DayShiftConfig {
  guardia: ShiftRange;
  refuerzo: ShiftRange;
  /** 1 o 2 */
  refuerzos: number;
}

/**
 * Configuración de horarios de un equipo desde SHIFTS_2027_FROM_YEAR. El mismo objeto es
 * el tipo de dominio, el JSON de `teams.shift_config` y el cuerpo y respuesta de la API.
 */
export type ShiftConfig = Record<DayCategory, DayShiftConfig>;

const WEEKDAY_REFUERZO: Readonly<ShiftRange> = { start: '15:00', end: '22:00' };
const HOLIDAY_REFUERZO: Readonly<ShiftRange> = { start: '10:00', end: '22:00' };

export const DEFAULT_SHIFT_CONFIG: Readonly<ShiftConfig> = {
  weekday: { guardia: { start: '15:00', end: '08:00' }, refuerzo: { ...WEEKDAY_REFUERZO }, refuerzos: 1 },
  friday: { guardia: { start: '15:00', end: '09:00' }, refuerzo: { ...WEEKDAY_REFUERZO }, refuerzos: 1 },
  saturday: { guardia: { start: '09:00', end: '09:00' }, refuerzo: { ...HOLIDAY_REFUERZO }, refuerzos: 1 },
  sunday: { guardia: { start: '09:00', end: '08:00' }, refuerzo: { ...HOLIDAY_REFUERZO }, refuerzos: 1 },
  holiday: { guardia: { start: '09:00', end: '08:00' }, refuerzo: { ...HOLIDAY_REFUERZO }, refuerzos: 1 },
  special_holiday: { guardia: { start: '09:00', end: '08:00' }, refuerzo: { ...HOLIDAY_REFUERZO }, refuerzos: 2 },
};

/** Lo que hace falta de un día para elegir su horario. */
export type ShiftDay = Pick<DayInfo, 'date' | 'dayType' | 'publicHoliday' | 'specialHoliday'>;

const FRIDAY = 5;
const SATURDAY = 6;
const SUNDAY = 0;

/**
 * Categoría de horario del día; manda la primera que aplique: festivo especial, festivo
 * (caiga en el día que caiga), sábado, domingo, viernes, lunes a jueves. Un día
 * reconstruido sin `publicHoliday` con tipo 'holiday' que no es domingo es un festivo.
 */
export function dayCategory(day: ShiftDay): DayCategory {
  const weekday = day.date.getUTCDay();
  if (day.specialHoliday) {
    return 'special_holiday';
  }
  if (day.publicHoliday || (day.dayType === 'holiday' && weekday !== SUNDAY)) {
    return 'holiday';
  }
  if (weekday === SATURDAY) {
    return 'saturday';
  }
  if (weekday === SUNDAY) {
    return 'sunday';
  }
  return weekday === FRIDAY ? 'friday' : 'weekday';
}

function hourOf(time: string): number {
  return Number.parseInt(time.slice(0, 2), 10);
}

/**
 * Horario y horas derivados del rango. Si el fin no es posterior al inicio termina al día
 * siguiente ('+1'); inicio igual a fin son 24h.
 */
export function shiftFromRange(range: ShiftRange): ShiftDetails {
  const start = hourOf(range.start);
  const end = hourOf(range.end);
  const crossesMidnight = end <= start;
  return {
    durationHours: crossesMidnight ? end - start + 24 : end - start,
    shiftStart: range.start,
    shiftEnd: crossesMidnight ? `${range.end}+1` : range.end,
  };
}
