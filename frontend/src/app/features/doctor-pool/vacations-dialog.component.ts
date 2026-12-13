import { AfterViewInit, Component, ElementRef, HostListener, OnInit, ViewChild, computed, input, output, signal } from '@angular/core';
import { Doctor, VacationRange } from '../../core/models/doctor.model';
import { MONTHS_IN_PERIOD, PERIOD_START_MONTH, periodLabel } from '../../core/utils/period';
import { daysBetween, daysToRanges, formatRange, formatShortDate, vacationDaysInPeriod } from '../../core/utils/vacations';

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

interface MonthDay {
  iso: string;
  day: number;
  weekend: boolean;
  label: string;
}

interface MonthGrid {
  name: string;
  /** Huecos antes del día 1 (la semana empieza en lunes) */
  blanks: number[];
  days: MonthDay[];
}

const iso = (year: number, month: number, day: number): string =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** Los 12 meses del periodo: de febrero de `periodYear` a enero de `periodYear + 1`. */
function buildPeriod(periodYear: number): MonthGrid[] {
  return Array.from({ length: MONTHS_IN_PERIOD }, (_, offset) => {
    const index = (PERIOD_START_MONTH - 1 + offset) % MONTHS_IN_PERIOD;
    const year = periodYear + Math.floor((PERIOD_START_MONTH - 1 + offset) / MONTHS_IN_PERIOD);
    const name = MONTH_NAMES[index];
    const month = index + 1;
    const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const firstWeekday = (new Date(Date.UTC(year, index, 1)).getUTCDay() + 6) % 7;
    return {
      name,
      blanks: Array.from({ length: firstWeekday }, (_, i) => i),
      days: Array.from({ length }, (_, i) => {
        const weekday = (firstWeekday + i) % 7;
        return {
          iso: iso(year, month, i + 1),
          day: i + 1,
          weekend: weekday >= 5,
          label: `${i + 1} de ${name.toLowerCase()} de ${year}`,
        };
      }),
    };
  });
}

/** Fechas ISO entre `a` y `b` (en cualquier orden), ambas incluidas. */
function between(a: string, b: string): Iterable<string> {
  return a <= b ? daysBetween(a, b) : daysBetween(b, a);
}

/** Ficha de vacaciones de un profesional: edita los días del periodo mostrado en el calendario (de febrero a enero). */
@Component({
  selector: 'app-vacations-dialog',
  standalone: true,
  template: `
    <div class="dialog-backdrop" (click)="onBackdropClick($event)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="vacations-title" tabindex="-1" #dialogEl (submit)="onSubmit($event)">
        <header class="dialog-header">
          <h3 class="dialog-title" id="vacations-title">Vacaciones del profesional</h3>
          <p class="dialog-subtitle">{{ doctor().name }} · {{ doctor().rota_type }} · {{ doctor().department }}</p>
          <p class="dialog-hint">Haga clic en un día para marcarlo o desmarcarlo; con Mayús + clic marca un periodo.</p>
        </header>

        <div class="dialog-body">
          <div class="months">
            @for (month of grid(); track month.name) {
              <section class="mini-month">
                <h4 class="month-name">{{ month.name }}</h4>
                <div class="cells">
                  @for (weekday of weekdays; track $index) {
                    <span class="weekday" [class.weekend]="$index >= 5">{{ weekday }}</span>
                  }
                  @for (blank of month.blanks; track blank) {
                    <span class="blank"></span>
                  }
                  @for (d of month.days; track d.iso) {
                    <button
                      type="button"
                      class="day"
                      [class.on]="draft().has(d.iso)"
                      [class.weekend]="d.weekend"
                      [class.assigned]="assignedDates().has(d.iso)"
                      [attr.data-date]="d.iso"
                      [attr.aria-pressed]="draft().has(d.iso)"
                      [attr.aria-label]="d.label + (assignedDates().has(d.iso) ? ', ' + assignedDates().get(d.iso) : '')"
                      [attr.title]="assignedDates().has(d.iso) ? assignedDates().get(d.iso) : null"
                      (click)="onDayClick(d.iso, $event)"
                    >{{ d.day }}</button>
                  }
                </div>
              </section>
            }
          </div>

          <aside class="side">
            <h4 class="side-title">Periodos</h4>
            @if (periods().length === 0) {
              <p class="periods-empty">Sin vacaciones en el periodo {{ periodText() }}.</p>
            } @else {
              <ul class="period-list">
                @for (period of periods(); track period.start) {
                  <li class="period">
                    <span class="period-label">{{ formatRange(period) }}</span>
                    <button type="button" class="btn-remove" (click)="removePeriod(period)">Quitar</button>
                  </li>
                }
              </ul>
              <p class="total">{{ draft().size }} {{ draft().size === 1 ? 'día' : 'días' }}</p>
            }
            <p class="legend"><span class="dot"></span> Día con turno asignado</p>
            @if (conflicts().length > 0) {
              <p class="conflict-notice" role="alert">{{ conflictText() }}</p>
            }
          </aside>
        </div>

        <footer class="dialog-footer">
          @if (error()) {
            <p class="field-error" role="alert">{{ error() }}</p>
          }
          <div class="dialog-actions">
            <button type="button" class="btn-cancel" (click)="cancelled.emit()">Cancelar</button>
            <button type="submit" class="btn-submit" [disabled]="saving()">Guardar</button>
          </div>
        </footer>
      </form>
    </div>
  `,
  styles: [`
    .dialog-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.5);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1000;
    }

    .dialog {
      display: flex;
      flex-direction: column;
      background: #fff;
      border-radius: 10px;
      max-width: 1000px;
      width: 95%;
      max-height: 90vh;
      box-sizing: border-box;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
    }

    .dialog:focus {
      outline: none;
    }

    .dialog-header {
      padding: 1.1rem 1.5rem 0.5rem;
    }

    .dialog-title {
      margin: 0;
      font-size: 1rem;
      font-weight: 700;
      color: #333;
    }

    .dialog-subtitle {
      margin: 0.2rem 0 0;
      font-size: 0.85rem;
      font-weight: 600;
      color: #1a237e;
    }

    .dialog-hint {
      margin: 0.4rem 0 0;
      font-size: 0.8rem;
      color: #666;
    }

    .dialog-body {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 230px;
      gap: 1rem;
      padding: 0.5rem 1.5rem;
      overflow-y: auto;
      min-height: 0;
    }

    .months {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 0.9rem 0.8rem;
      align-content: start;
    }

    .month-name {
      margin: 0 0 0.25rem;
      font-size: 0.78rem;
      font-weight: 700;
      color: #333;
    }

    .cells {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      gap: 2px;
    }

    .weekday {
      text-align: center;
      font-size: 0.62rem;
      font-weight: 700;
      color: #888;
    }

    .weekday.weekend {
      color: #b06a6a;
    }

    .day {
      position: relative;
      aspect-ratio: 1;
      padding: 0;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: #333;
      font-size: 0.68rem;
      cursor: pointer;
    }

    .day.weekend {
      background: #f5f5f5;
      color: #777;
    }

    .day:hover {
      background: #e0f7fa;
    }

    .day.on,
    .day.on:hover {
      background: #00838f;
      color: #fff;
      font-weight: 700;
    }

    .day.assigned::after {
      content: '';
      position: absolute;
      right: 2px;
      bottom: 2px;
      width: 4px;
      height: 4px;
      border-radius: 50%;
      background: #1a237e;
    }

    .day.on.assigned::after {
      background: #ffcdd2;
      box-shadow: 0 0 0 1px #c62828;
    }

    .day:focus-visible,
    .btn-remove:focus-visible {
      outline: 2px solid #1a237e;
      outline-offset: 1px;
    }

    .side {
      font-size: 0.8rem;
      color: #333;
    }

    .side-title {
      margin: 0 0 0.4rem;
      font-size: 0.82rem;
      font-weight: 700;
    }

    .periods-empty {
      margin: 0 0 0.6rem;
      color: #666;
    }

    .period-list {
      list-style: none;
      margin: 0 0 0.5rem;
      padding: 0;
    }

    .period {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.3rem 0;
      border-bottom: 1px solid #eee;
    }

    .btn-remove {
      padding: 0.15rem 0.5rem;
      border: 1px solid #ccc;
      border-radius: 5px;
      background: #fff;
      color: #555;
      font-size: 0.72rem;
      cursor: pointer;
    }

    .total {
      margin: 0 0 0.6rem;
      font-weight: 700;
      color: #00838f;
    }

    .legend {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0 0 0.6rem;
      font-size: 0.72rem;
      color: #666;
    }

    .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #1a237e;
    }

    .conflict-notice {
      margin: 0;
      padding: 0.5rem 0.6rem;
      border: 1px solid #ef9a9a;
      border-radius: 6px;
      background: #ffebee;
      color: #b71c1c;
      font-size: 0.76rem;
      line-height: 1.4;
    }

    .dialog-footer {
      padding: 0.5rem 1.5rem 1.1rem;
    }

    .field-error {
      margin: 0 0 0.6rem;
      font-size: 0.78rem;
      color: #c62828;
    }

    .dialog-actions {
      display: flex;
      gap: 0.75rem;
      justify-content: flex-end;
    }

    .btn-cancel,
    .btn-submit {
      padding: 0.5rem 1.25rem;
      font-size: 0.85rem;
      font-weight: 600;
      border-radius: 6px;
      cursor: pointer;
    }

    .btn-cancel {
      border: 1px solid #ccc;
      background: #fff;
      color: #555;
    }

    .btn-submit {
      border: none;
      background: #1a237e;
      color: #fff;
    }

    .btn-submit:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    @media (max-width: 700px) {
      .dialog-body {
        grid-template-columns: minmax(0, 1fr);
      }

      .months {
        grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
      }
    }
  `],
})
export class VacationsDialogComponent implements OnInit, AfterViewInit {
  readonly doctor = input.required<Doctor>();
  /** Periodo que muestra el calendario (año en que empieza): el único cuyos días se editan */
  readonly year = input.required<number>();
  /** Vacaciones actuales del profesional (pueden incluir días de otros periodos, que no se tocan aquí) */
  readonly vacations = input.required<VacationRange[]>();
  /** Fecha ISO de cada turno ya asignado al profesional → etiqueta («guardia AC», «refuerzo»…) */
  readonly assignedDates = input<ReadonlyMap<string, string>>(new Map());
  /** Error del servidor; el diálogo sigue abierto para reintentar */
  readonly error = input<string | null>(null);
  readonly saving = input<boolean>(false);

  /** Periodos de vacaciones del periodo mostrado */
  readonly saved = output<VacationRange[]>();
  readonly cancelled = output<void>();

  @ViewChild('dialogEl') private dialogEl!: ElementRef<HTMLElement>;

  protected readonly weekdays = WEEKDAYS;
  protected readonly formatRange = formatRange;
  protected readonly periodText = computed(() => periodLabel(this.year()));
  protected readonly grid = computed(() => buildPeriod(this.year()));

  /** Copia editable: lo recibido no se toca hasta que el padre confirma el guardado. */
  protected readonly draft = signal<ReadonlySet<string>>(new Set());
  protected readonly periods = computed(() => daysToRanges(this.draft()));

  /** Último día pulsado: origen del periodo marcado con Mayús + clic */
  private anchor: string | null = null;

  /** Turnos asignados que caen en días de vacaciones del borrador, por fecha */
  protected readonly conflicts = computed(() =>
    [...this.assignedDates()].filter(([date]) => this.draft().has(date)).sort(([a], [b]) => a.localeCompare(b)),
  );

  protected readonly conflictText = computed(() => {
    const conflicts = this.conflicts();
    const list = conflicts.map(([date, label]) => `${formatShortDate(date)} (${label})`).join(', ');
    return `Tiene ${conflicts.length} ${conflicts.length === 1 ? 'turno asignado' : 'turnos asignados'} en días de vacaciones: ${list}.`;
  });

  ngOnInit(): void {
    this.draft.set(vacationDaysInPeriod(this.vacations(), this.year()));
  }

  ngAfterViewInit(): void {
    this.dialogEl.nativeElement.focus();
  }

  protected onDayClick(date: string, event: MouseEvent): void {
    const next = new Set(this.draft());
    const turnOn = !next.has(date);
    const days = event.shiftKey && this.anchor ? between(this.anchor, date) : [date];
    for (const day of days) {
      if (turnOn) next.add(day);
      else next.delete(day);
    }
    this.draft.set(next);
    this.anchor = date;
  }

  protected removePeriod(period: VacationRange): void {
    const next = new Set(this.draft());
    for (const day of daysBetween(period.start, period.end)) {
      next.delete(day);
    }
    this.draft.set(next);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    this.cancelled.emit();
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    if (!this.saving()) {
      this.saved.emit(this.periods());
    }
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.cancelled.emit();
    }
  }
}
