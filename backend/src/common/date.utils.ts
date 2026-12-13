import { periodBounds } from './period';

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function fromIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function addDays(value: string, days: number): string {
  const date = fromIsoDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDate(date);
}

export function getIsoMonth(value: string): number {
  return fromIsoDate(value).getUTCMonth() + 1;
}

export function getIsoWeekday(value: string): number {
  const day = fromIsoDate(value).getUTCDay();
  return day === 0 ? 6 : day - 1;
}

export function compareIsoDates(left: string, right: string): number {
  return left.localeCompare(right);
}

/** Días entre dos fechas ISO (`to` - `from`). */
function daysBetween(from: string, to: string): number {
  return Math.round((fromIsoDate(to).getTime() - fromIsoDate(from).getTime()) / 86400000);
}

/**
 * Número de semana (de lunes a domingo) de la fecha dentro del periodo de `year`: la
 * semana 1 es la que contiene el 1 de febrero de `year`, aunque empiece otro día.
 */
export function getPeriodWeekNumber(value: string, year: number): number {
  const { start } = periodBounds(year);
  return Math.floor((daysBetween(start, value) + getIsoWeekday(start)) / 7) + 1;
}

export interface WeekRange {
  week: number;
  from: string;
  to: string;
}

/**
 * Semanas del periodo de `year` (de lunes a domingo, semana 1 la que contiene el 1 de
 * febrero), recortadas al periodo: la primera y la última pueden ser parciales.
 */
export function getPeriodWeeks(year: number): WeekRange[] {
  const { start, end } = periodBounds(year);
  const startWeekday = getIsoWeekday(start);
  const totalWeeks = getPeriodWeekNumber(end, year);

  const weeks: WeekRange[] = [];
  for (let week = 1; week <= totalWeeks; week += 1) {
    const monday = addDays(start, 7 * (week - 1) - startWeekday);
    const sunday = addDays(monday, 6);
    weeks.push({
      week,
      from: compareIsoDates(monday, start) < 0 ? start : monday,
      to: compareIsoDates(sunday, end) > 0 ? end : sunday,
    });
  }
  return weeks;
}

export function stripNextDaySuffix(value: string): string {
  return value.replace(/\+1$/, '');
}

export function formatClockTime(value: string): string {
  return stripNextDaySuffix(value).slice(0, 5);
}

export function formatOvernightShiftEnd(value: string): string {
  return `${formatClockTime(value)}+1`;
}

export function formatShiftEnd(start: string, end: string): string {
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  if (endMinutes <= startMinutes) {
    return formatOvernightShiftEnd(end);
  }
  return formatClockTime(end);
}

function toMinutes(value: string): number {
  const [hours, minutes] = stripNextDaySuffix(value).slice(0, 5).split(':');
  return Number(hours) * 60 + Number(minutes);
}
