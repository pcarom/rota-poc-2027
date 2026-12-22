import { DayInfo } from './scheduling.types';
import type { ShiftDetails } from './shifts';

export type DayCategory =
  | 'weekday'
  | 'friday'
  | 'saturday'
  | 'sunday'
  | 'holiday'
  | 'consecutive_holiday'
  | 'special_holiday';

export const DAY_CATEGORIES: readonly DayCategory[] = [
  'weekday',
  'friday',
  'saturday',
  'sunday',
  'holiday',
  'consecutive_holiday',
  'special_holiday',
];

export const DAY_CATEGORY_LABELS: Readonly<Record<DayCategory, string>> = {
  weekday: 'Lunes a jueves',
  friday: 'Viernes',
  saturday: 'Sábado',
  sunday: 'Domingo',
  holiday: 'Festivo',
  consecutive_holiday: 'Segundo festivo consecutivo',
  special_holiday: 'Festivo especial',
};

/** Turnos que puede tener cada papel (guardia AC, guardia AP y refuerzo) en un día: de 0 a 3. */
export const MAX_SHIFTS_PER_ROLE = 3;

/** Horas en punto con formato 'HH:00'. */
export interface ShiftRange {
  start: string;
  end: string;
}

/** Turnos de un tipo de día, cada uno con su horario. Una lista vacía es que no hay ninguno. */
export interface DayShiftConfig {
  ac: ShiftRange[];
  ap: ShiftRange[];
  refuerzos: ShiftRange[];
}

/**
 * Configuración de horarios de un equipo desde SHIFTS_2027_FROM_YEAR. El mismo objeto es
 * el tipo de dominio, el JSON de `teams.shift_config` y el cuerpo y respuesta de la API.
 */
export type ShiftConfig = Record<DayCategory, DayShiftConfig>;

interface LegacyDayShiftConfig {
  guardia: ShiftRange;
  refuerzo: ShiftRange;
  /** 1 o 2 */
  refuerzos: number;
}

/** Forma anterior de `teams.shift_config`: una guardia común a AC y AP y un único horario de refuerzo. */
export type LegacyShiftConfig = Record<Exclude<DayCategory, 'consecutive_holiday'>, LegacyDayShiftConfig>;

const range = (start: string, end: string): ShiftRange => ({ start, end });

export const DEFAULT_SHIFT_CONFIG: Readonly<ShiftConfig> = {
  weekday: { ac: [range('15:00', '08:00')], ap: [range('15:00', '08:00')], refuerzos: [range('15:00', '22:00')] },
  friday: { ac: [range('15:00', '09:00')], ap: [range('15:00', '09:00')], refuerzos: [range('15:00', '22:00')] },
  saturday: { ac: [range('09:00', '09:00')], ap: [range('09:00', '09:00')], refuerzos: [range('10:00', '22:00')] },
  sunday: { ac: [range('09:00', '08:00')], ap: [range('09:00', '08:00')], refuerzos: [range('10:00', '22:00')] },
  holiday: { ac: [range('09:00', '08:00')], ap: [range('09:00', '08:00')], refuerzos: [range('10:00', '22:00')] },
  consecutive_holiday: {
    ac: [range('09:00', '08:00')],
    ap: [range('09:00', '08:00')],
    refuerzos: [range('10:00', '22:00'), range('10:00', '22:00')],
  },
  special_holiday: {
    ac: [range('09:00', '08:00')],
    ap: [range('09:00', '08:00')],
    refuerzos: [range('10:00', '22:00'), range('10:00', '22:00')],
  },
};

function fromLegacyDay({ guardia, refuerzo }: LegacyDayShiftConfig, refuerzos: number): DayShiftConfig {
  return {
    ac: [{ ...guardia }],
    ap: [{ ...guardia }],
    refuerzos: Array.from({ length: refuerzos }, () => ({ ...refuerzo })),
  };
}

function isLegacy(stored: ShiftConfig | LegacyShiftConfig): stored is LegacyShiftConfig {
  return 'guardia' in stored.weekday;
}

/**
 * Configuración guardada, en la forma actual. Los equipos que no la han vuelto a guardar
 * conservan en la base de datos la forma anterior: su guardia pasa a AC y a AP, y el segundo
 * festivo consecutivo, que entonces llevaba siempre 2 refuerzos, sale del festivo.
 */
export function normaliseShiftConfig(stored: ShiftConfig | LegacyShiftConfig): ShiftConfig {
  if (!isLegacy(stored)) {
    return stored;
  }
  const convert = (day: LegacyDayShiftConfig): DayShiftConfig => fromLegacyDay(day, day.refuerzos);
  return {
    weekday: convert(stored.weekday),
    friday: convert(stored.friday),
    saturday: convert(stored.saturday),
    sunday: convert(stored.sunday),
    holiday: convert(stored.holiday),
    consecutive_holiday: fromLegacyDay(stored.holiday, 2),
    special_holiday: convert(stored.special_holiday),
  };
}

/** Lo que hace falta de un día para elegir sus turnos. */
export type ShiftDay = Pick<
  DayInfo,
  'date' | 'dayType' | 'publicHoliday' | 'specialHoliday' | 'consecutiveHoliday'
>;

const FRIDAY = 5;
const SATURDAY = 6;
const SUNDAY = 0;

/**
 * Categoría de horario del día; manda la primera que aplique: festivo especial, segundo
 * festivo consecutivo, festivo (caiga en el día que caiga), sábado, domingo, viernes, lunes a
 * jueves. Un día reconstruido sin `publicHoliday` con tipo 'holiday' que no es domingo es un
 * festivo.
 */
export function dayCategory(day: ShiftDay): DayCategory {
  const weekday = day.date.getUTCDay();
  if (day.specialHoliday) {
    return 'special_holiday';
  }
  if (day.consecutiveHoliday) {
    return 'consecutive_holiday';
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
