import { addDays, compareIsoDates } from '../common/date.utils';
import { periodBounds } from '../common/period';

/** Periodo de vacaciones en fechas ISO (AAAA-MM-DD), ambos extremos incluidos. */
export interface VacationRange {
  start: string;
  end: string;
}

/** Fechas ISO de vacaciones de cada profesional (por id) dentro de un periodo. */
export type VacationDays = ReadonlyMap<string, ReadonlySet<string>>;

/** Ordena los periodos y fusiona los solapados o contiguos (el fin + 1 día es el inicio del siguiente). */
export function normaliseVacations(ranges: readonly VacationRange[]): VacationRange[] {
  const sorted = [...ranges].sort((a, b) => compareIsoDates(a.start, b.start));
  const merged: VacationRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && compareIsoDates(range.start, addDays(last.end, 1)) <= 0) {
      if (compareIsoDates(range.end, last.end) > 0) {
        last.end = range.end;
      }
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
}

/** Días de vacaciones de cada profesional que caen en el periodo (1 de febrero de `year` a 31 de enero siguiente). */
export function vacationDaysForPeriod(
  doctors: readonly { id: string; vacations?: readonly VacationRange[] }[],
  year: number,
): VacationDays {
  const { start: periodStart, end: periodEnd } = periodBounds(year);
  const result = new Map<string, Set<string>>();
  for (const doctor of doctors) {
    for (const { start, end } of doctor.vacations ?? []) {
      const from = compareIsoDates(start, periodStart) < 0 ? periodStart : start;
      const to = compareIsoDates(end, periodEnd) > 0 ? periodEnd : end;
      for (let day = from; compareIsoDates(day, to) <= 0; day = addDays(day, 1)) {
        let days = result.get(doctor.id);
        if (!days) {
          days = new Set();
          result.set(doctor.id, days);
        }
        days.add(day);
      }
    }
  }
  return result;
}

export function isOnVacation(vacations: VacationDays, doctorId: string, isoDate: string): boolean {
  return vacations.get(doctorId)?.has(isoDate) ?? false;
}
