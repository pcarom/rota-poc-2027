import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { isInPeriod } from '../utils/period';

export interface HolidayRecord {
  id: number;
  year: number;
  city: string;
  date: string;
  name: string;
  source: 'api' | 'manual';
  /** Festivo especial de sanidad (24, 25 y 31 dic, 1 y 6 ene): no se puede desmarcar */
  special?: boolean;
}

export interface HolidaysResponse {
  year: number;
  city: string;
  holidays: HolidayRecord[];
}

/**
 * Festivos del periodo mostrado. La API de festivos trabaja por año NATURAL, pero un periodo va de
 * febrero de Y a enero de Y+1: se cargan los dos años naturales y se filtran al periodo.
 */
@Injectable({ providedIn: 'root' })
export class HolidaysService {
  private readonly http = inject(HttpClient);

  /** Festivos recibidos de cada año natural */
  private readonly recordsByYear = signal<ReadonlyMap<number, readonly HolidayRecord[]>>(new Map());
  /** Año en que empieza el periodo mostrado */
  private readonly period = signal<number | null>(null);

  private readonly periodHolidays = computed(() => {
    const period = this.period();
    if (period === null) return [];
    return [...this.recordsByYear().values()].flat().filter((h) => isInPeriod(h.date, period));
  });

  readonly allHolidayDates = computed<ReadonlySet<string>>(() => new Set(this.periodHolidays().map((h) => h.date)));
  readonly manualHolidayDates = computed<ReadonlySet<string>>(
    () => new Set(this.periodHolidays().filter((h) => h.source === 'manual').map((h) => h.date)),
  );
  readonly specialHolidayDates = computed<ReadonlySet<string>>(
    () => new Set(this.periodHolidays().filter((h) => h.special).map((h) => h.date)),
  );

  /** `year` es siempre el año NATURAL de la ruta `/holidays/:year`. */
  getHolidays(year: number): Observable<HolidaysResponse> {
    return this.http.get<HolidaysResponse>(`/api/v1/holidays/${year}`);
  }

  markHoliday(year: number, date: string, name: string): Observable<HolidaysResponse> {
    return this.http.post<HolidaysResponse>(`/api/v1/holidays/${year}`, { date, name }).pipe(
      tap((response) => this.store(year, response.holidays)),
    );
  }

  unmarkHoliday(year: number, date: string): Observable<HolidaysResponse> {
    return this.http.delete<HolidaysResponse>(`/api/v1/holidays/${year}/${date}`).pipe(
      tap((response) => this.store(year, response.holidays)),
    );
  }

  /** Carga los festivos del periodo que empieza en `periodYear`: los años naturales Y e Y+1. */
  loadHolidays(periodYear: number): void {
    this.period.set(periodYear);
    for (const year of [periodYear, periodYear + 1]) {
      this.getHolidays(year).subscribe({
        next: (response) => this.store(year, response.holidays),
      });
    }
  }

  private store(year: number, holidays: HolidayRecord[]): void {
    this.recordsByYear.update((current) => new Map(current).set(year, holidays));
  }
}
