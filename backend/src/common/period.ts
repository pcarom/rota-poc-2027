/**
 * Periodo de un cuadrante: del 1 de febrero de `year` al 31 de enero de `year + 1`, ambos
 * incluidos. `year` (rutas, cuerpos, respuestas y `rotas.year`) es el año en que empieza.
 * El frontend tiene una copia con las mismas firmas en `frontend/src/app/core/utils/period.ts`.
 */
export const PERIOD_START_MONTH = 2;

/** Fechas ISO (AAAA-MM-DD), ambas incluidas. */
export interface PeriodBounds {
  start: string;
  end: string;
}

const START_MONTH_DAY = `${String(PERIOD_START_MONTH).padStart(2, '0')}-01`;

export function periodBounds(year: number): PeriodBounds {
  return { start: `${year}-${START_MONTH_DAY}`, end: `${year + 1}-01-31` };
}

/** Año de inicio del periodo al que pertenece la fecha ISO. */
export function periodOf(isoDate: string): number {
  const year = Number(isoDate.slice(0, 4));
  return Number(isoDate.slice(5, 7)) >= PERIOD_START_MONTH ? year : year - 1;
}

export function isInPeriod(isoDate: string, year: number): boolean {
  const { start, end } = periodBounds(year);
  return start <= isoDate && isoDate <= end;
}

export function periodLabel(year: number): string {
  return `${year}-${year + 1}`;
}
