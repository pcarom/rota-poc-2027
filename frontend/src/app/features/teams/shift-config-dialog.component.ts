import { Component, HostListener, OnInit, computed, input, output, signal } from '@angular/core';
import {
  DAY_CATEGORIES,
  DAY_CATEGORY_LABELS,
  DayCategory,
  DayShiftConfig,
  ShiftConfig,
  ShiftRange,
} from '../../core/models/team.model';

type RangeField = 'guardia' | 'refuerzo';

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);

const hourOf = (time: string): number => Number(time.slice(0, 2));

/** La guardia puede cruzar la medianoche; con inicio igual a fin dura 24 h. */
const guardiaHours = (range: ShiftRange): number => ((hourOf(range.end) - hourOf(range.start) + 24) % 24) || 24;

/** El refuerzo nunca cruza la medianoche; un valor <= 0 no es válido. */
const refuerzoHours = (range: ShiftRange): number => hourOf(range.end) - hourOf(range.start);

/** Diálogo para editar los horarios de guardia y refuerzo y el número de refuerzos de cada categoría de día. */
@Component({
  selector: 'app-shift-config-dialog',
  standalone: true,
  template: `
    <div class="dialog-backdrop" (click)="onBackdropClick($event)">
      <form class="dialog" role="dialog" aria-modal="true" (submit)="onSubmit($event)">
        <h3 class="dialog-title">{{ title() }}</h3>
        <p class="dialog-hint">
          Se aplica a los cuadrantes del periodo 2027-2028 en adelante al generarlos. Los cuadrantes ya generados no cambian hasta que se regeneran.
        </p>
        <table class="shift-table">
          <colgroup>
            <col class="col-w-day" />
            <col class="col-w-time" /><col class="col-w-time" /><col class="col-w-hours" />
            <col class="col-w-time" /><col class="col-w-time" /><col class="col-w-hours" />
            <col class="col-w-count" />
          </colgroup>
          <thead>
            <tr>
              <th rowspan="2" class="col-day">Día</th>
              <th colspan="3">Guardia</th>
              <th colspan="3">Refuerzo</th>
              <th rowspan="2">Refuerzos</th>
            </tr>
            <tr>
              <th>Inicio</th>
              <th>Fin</th>
              <th>Horas</th>
              <th>Inicio</th>
              <th>Fin</th>
              <th>Horas</th>
            </tr>
          </thead>
          <tbody>
            @for (category of categories; track category) {
              <tr [attr.data-category]="category">
                <th scope="row" class="col-day">{{ labels[category] }}</th>
                @for (field of rangeFields; track field) {
                  @for (edge of edges; track edge.key) {
                    <td>
                      <select
                        class="hour-select"
                        [attr.data-field]="field + '-' + edge.key"
                        [attr.aria-label]="labels[category] + ': ' + edge.label + ' de ' + field"
                        (change)="setHour(category, field, edge.key, $any($event.target).value)"
                      >
                        @for (hour of hourOptions; track hour) {
                          <option [value]="hour" [selected]="hour === draft()[category][field][edge.key]">{{ hour }}</option>
                        }
                      </select>
                    </td>
                  }
                  <td class="hours-cell" [attr.data-hours]="field">
                    @if (field === 'refuerzo' && refuerzoInvalid(category)) {
                      <span class="row-error">No válido</span>
                    } @else {
                      {{ hoursOf(category, field) }} h
                    }
                  </td>
                }
                <td>
                  <select
                    class="hour-select count-select"
                    data-field="refuerzos"
                    [attr.aria-label]="labels[category] + ': número de refuerzos'"
                    (change)="setRefuerzos(category, $any($event.target).value)"
                  >
                    <option value="1" [selected]="draft()[category].refuerzos === 1">1</option>
                    <option value="2" [selected]="draft()[category].refuerzos === 2">2</option>
                  </select>
                </td>
              </tr>
            }
          </tbody>
        </table>
        @if (invalidLabels().length > 0) {
          <p class="field-error" role="alert">
            El refuerzo de {{ joinLabels(invalidLabels()) }} debe terminar el mismo día, después de empezar.
          </p>
        }
        @if (error()) {
          <p class="field-error" role="alert">{{ error() }}</p>
        }
        <div class="dialog-actions">
          <button type="button" class="btn-cancel" (click)="cancelled.emit()">Cancelar</button>
          <button type="submit" class="btn-submit" [disabled]="hasInvalidRow() || saving()">Guardar</button>
        </div>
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
      background: #fff;
      padding: 1.25rem 1.5rem;
      border-radius: 10px;
      max-width: 760px;
      width: 95%;
      max-height: 90vh;
      overflow-y: auto;
      box-sizing: border-box;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
    }

    .dialog-title {
      margin: 0 0 0.5rem;
      font-size: 1rem;
      font-weight: 700;
      color: #333;
    }

    .dialog-hint {
      margin: 0 0 0.9rem;
      font-size: 0.8rem;
      color: #666;
      line-height: 1.45;
    }

    .shift-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 0.78rem;
      color: #333;
    }

    .shift-table th,
    .shift-table td {
      padding: 0.3rem 0.35rem;
      text-align: center;
      border-bottom: 1px solid #eee;
      vertical-align: middle;
    }

    .shift-table thead th {
      font-size: 0.72rem;
      font-weight: 700;
      color: #555;
      background: #f5f5f5;
    }

    .shift-table .col-day {
      text-align: left;
      white-space: nowrap;
      font-weight: 600;
    }

    .hour-select {
      font-size: 0.78rem;
      padding: 0.2rem;
      border: 1px solid #bbb;
      border-radius: 5px;
      background: #fff;
    }

    .hour-select:focus {
      outline: none;
      border-color: #1a237e;
      box-shadow: 0 0 0 2px rgba(26, 35, 126, 0.12);
    }

    .col-w-day { width: 21%; }
    .col-w-time { width: 11%; }
    .col-w-hours { width: 9%; }
    .col-w-count { width: 16%; }

    .hours-cell {
      color: #555;
      white-space: nowrap;
    }

    .row-error {
      font-weight: 600;
      color: #c62828;
    }

    .field-error {
      margin: 0.6rem 0 0;
      font-size: 0.78rem;
      color: #c62828;
    }

    .dialog-actions {
      display: flex;
      gap: 0.75rem;
      justify-content: flex-end;
      margin-top: 1rem;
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
  `],
})
export class ShiftConfigDialogComponent implements OnInit {
  readonly title = input.required<string>();
  readonly config = input.required<ShiftConfig>();
  /** Error del servidor; el diálogo sigue abierto para corregirlo */
  readonly error = input<string | null>(null);
  readonly saving = input<boolean>(false);

  readonly saved = output<ShiftConfig>();
  readonly cancelled = output<void>();

  protected readonly categories = DAY_CATEGORIES;
  protected readonly labels = DAY_CATEGORY_LABELS;
  protected readonly hourOptions = HOUR_OPTIONS;
  protected readonly rangeFields: readonly RangeField[] = ['guardia', 'refuerzo'];
  protected readonly edges: readonly { key: keyof ShiftRange; label: string }[] = [
    { key: 'start', label: 'inicio' },
    { key: 'end', label: 'fin' },
  ];

  /** Copia editable: la configuración recibida no se toca hasta que el padre confirma el guardado. */
  protected readonly draft = signal<ShiftConfig>({} as ShiftConfig);

  protected readonly hasInvalidRow = computed(() => DAY_CATEGORIES.some((category) => this.refuerzoInvalid(category)));

  /** Etiquetas de las filas con el refuerzo inválido, en el orden de la tabla. */
  protected readonly invalidLabels = computed(() =>
    DAY_CATEGORIES.filter((category) => this.refuerzoInvalid(category)).map((category) => DAY_CATEGORY_LABELS[category]),
  );

  ngOnInit(): void {
    this.draft.set(structuredClone(this.config()));
  }

  protected hoursOf(category: DayCategory, field: RangeField): number {
    const range = this.draft()[category][field];
    return field === 'guardia' ? guardiaHours(range) : refuerzoHours(range);
  }

  protected refuerzoInvalid(category: DayCategory): boolean {
    return refuerzoHours(this.draft()[category].refuerzo) <= 0;
  }

  /** «A», «A y B», «A, B y C»: sin coma antes de la «y». */
  protected joinLabels(labels: string[]): string {
    return labels.length < 2 ? (labels[0] ?? '') : `${labels.slice(0, -1).join(', ')} y ${labels[labels.length - 1]}`;
  }

  protected setHour(category: DayCategory, field: RangeField, edge: keyof ShiftRange, value: string): void {
    this.update(category, (day) => ({ ...day, [field]: { ...day[field], [edge]: value } }));
  }

  protected setRefuerzos(category: DayCategory, value: string): void {
    this.update(category, (day) => ({ ...day, refuerzos: Number(value) }));
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    this.cancelled.emit();
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    if (!this.hasInvalidRow() && !this.saving()) {
      this.saved.emit(this.draft());
    }
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.cancelled.emit();
    }
  }

  private update(category: DayCategory, change: (day: DayShiftConfig) => DayShiftConfig): void {
    this.draft.update((draft) => ({ ...draft, [category]: change(draft[category]) }));
  }
}
