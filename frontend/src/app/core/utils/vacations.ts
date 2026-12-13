import { Doctor, VacationRange } from '../models/doctor.model';
import { periodBounds } from './period';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DAY_MS = 86_400_000;

const toMs = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Fechas ISO de `start` a `end`, ambas incluidas. */
export function* daysBetween(start: string, end: string): Generator<string> {
  const endMs = toMs(end);
  for (let ms = toMs(start); ms <= endMs; ms += DAY_MS) {
    yield toIso(ms);
  }
}

/** Todos los días (ISO) de los periodos, de cualquier año. */
export function vacationDays(ranges: readonly VacationRange[]): Set<string> {
  const days = new Set<string>();
  for (const range of ranges) {
    for (const day of daysBetween(range.start, range.end)) {
      days.add(day);
    }
  }
  return days;
}

/** Días de vacaciones (ISO) que caen dentro del periodo que empieza en `year` (febrero a enero). */
export function vacationDaysInPeriod(ranges: readonly VacationRange[], year: number): Set<string> {
  const { start: first, end: last } = periodBounds(year);
  const days = new Set<string>();
  for (const range of ranges) {
    const start = range.start < first ? first : range.start;
    const end = range.end > last ? last : range.end;
    for (const day of daysBetween(start, end)) {
      days.add(day);
    }
  }
  return days;
}

/** Agrupa días sueltos en periodos de días consecutivos, ordenados. */
export function daysToRanges(days: Iterable<string>): VacationRange[] {
  const sorted = [...new Set(days)].sort();
  const ranges: VacationRange[] = [];
  for (const day of sorted) {
    const current = ranges[ranges.length - 1];
    if (current && toMs(day) - toMs(current.end) === DAY_MS) {
      current.end = day;
    } else {
      ranges.push({ start: day, end: day });
    }
  }
  return ranges;
}

export function isOnVacation(ranges: readonly VacationRange[], iso: string): boolean {
  return ranges.some((range) => range.start <= iso && iso <= range.end);
}

/** «5 ago» */
export function formatShortDate(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

/** «2–16 ago · 15 días»; entre meses «30 ago – 1 sep · 3 días»; un día «5 ago · 1 día». */
export function formatRange(range: VacationRange): string {
  const days = (toMs(range.end) - toMs(range.start)) / DAY_MS + 1;
  const count = `${days} ${days === 1 ? 'día' : 'días'}`;
  if (days === 1) return `${formatShortDate(range.start)} · ${count}`;
  if (range.start.slice(0, 7) === range.end.slice(0, 7)) {
    return `${Number(range.start.slice(8, 10))}–${formatShortDate(range.end)} · ${count}`;
  }
  return `${formatShortDate(range.start)} – ${formatShortDate(range.end)} · ${count}`;
}

/**
 * Pasa las vacaciones del equipo actual a la lista subida: sólo las conserva quien coincide
 * en id y nombre (un mismo id con otro nombre es otra persona). `lostCount` cuenta a quienes
 * tenían vacaciones y no las conservan.
 */
export function mergeUploadedVacations(
  current: readonly Doctor[],
  uploaded: readonly Doctor[],
): { doctors: Doctor[]; lostCount: number } {
  const carried = new Set<string>();
  const doctors = uploaded.map((doctor) => {
    const previous = current.find((c) => c.id === doctor.id && c.name === doctor.name);
    if (!previous?.vacations?.length) return doctor;
    carried.add(previous.id);
    return { ...doctor, vacations: previous.vacations };
  });
  const lostCount = current.filter((c) => c.vacations?.length && !carried.has(c.id)).length;
  return { doctors, lostCount };
}
