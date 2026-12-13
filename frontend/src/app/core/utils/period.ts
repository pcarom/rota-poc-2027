/** Mes (1-12) en el que empieza cada periodo: los cuadrantes van de febrero a enero. */
export const PERIOD_START_MONTH = 2;

/** Meses de un periodo: de febrero a enero. */
export const MONTHS_IN_PERIOD = 12;

export interface PeriodBounds {
  /** ISO YYYY-MM-DD, incluido */
  start: string;
  /** ISO YYYY-MM-DD, incluido */
  end: string;
}

/** Del 1 de febrero de `year` al 31 de enero de `year + 1`. */
export function periodBounds(year: number): PeriodBounds {
  return { start: `${year}-02-01`, end: `${year + 1}-01-31` };
}

/** Año en que empieza el periodo al que pertenece la fecha ISO. */
export function periodOf(isoDate: string): number {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  return month >= PERIOD_START_MONTH ? year : year - 1;
}

export function isInPeriod(isoDate: string, year: number): boolean {
  const { start, end } = periodBounds(year);
  return start <= isoDate && isoDate <= end;
}

/** Fecha local de hoy en ISO (YYYY-MM-DD). */
export function todayIso(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

/** 2027 → «2027-2028» */
export function periodLabel(year: number): string {
  return `${year}-${year + 1}`;
}
