import { Component, HostListener, OnInit, computed, input, output, signal } from '@angular/core';
import { Doctor, RotaType } from '../core/models/doctor.model';
import { isOnVacation } from '../core/utils/vacations';

export interface DayVacationsSelection {
  /** Último día de vacaciones; null si es sólo el día abierto */
  until: string | null;
  doctorIds: string[];
}

const GROUPS: readonly RotaType[] = ['AC', 'AP'];

/** Diálogo para marcar quién está de vacaciones un día concreto, con un fin opcional para extender el periodo. */
@Component({
  selector: 'app-day-vacations-dialog',
  standalone: true,
  template: `
    <div class="dialog-backdrop" (click)="onBackdropClick($event)">
      <form class="dialog" role="dialog" aria-modal="true" (submit)="onSubmit($event)">
        <h3 class="dialog-title">{{ title() }}</h3>
        @for (group of groups(); track group.type) {
          <fieldset class="group">
            <legend class="group-title">{{ group.type }}</legend>
            @for (doctor of group.doctors; track doctor.id) {
              <div class="doctor-row">
                <input
                  type="checkbox"
                  [id]="'vac-doctor-' + doctor.id"
                  [checked]="checked().has(doctor.id)"
                  (change)="toggle(doctor.id)"
                />
                <label [for]="'vac-doctor-' + doctor.id">{{ doctor.name }}</label>
              </div>
            }
          </fieldset>
        }
        <div class="until-field">
          <label for="vac-until">Hasta (opcional)</label>
          <input id="vac-until" type="date" [min]="date()" [value]="until()" (input)="until.set($any($event.target).value)" />
        </div>
        @if (untilInvalid()) {
          <p class="field-error" role="alert">La fecha final no puede ser anterior al día seleccionado.</p>
        }
        @if (error()) {
          <p class="field-error" role="alert">{{ error() }}</p>
        }
        <div class="dialog-actions">
          <button type="button" class="btn-cancel" (click)="cancelled.emit()">Cancelar</button>
          <button type="submit" class="btn-submit" [disabled]="untilInvalid() || saving()">Guardar</button>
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
      max-width: 420px;
      width: 95%;
      max-height: 90vh;
      overflow-y: auto;
      box-sizing: border-box;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
    }

    .dialog-title {
      margin: 0 0 0.75rem;
      font-size: 1rem;
      font-weight: 700;
      color: #333;
    }

    .group {
      margin: 0 0 0.75rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid #e0e0e0;
      border-radius: 6px;
    }

    .group-title {
      padding: 0 0.3rem;
      font-size: 0.72rem;
      font-weight: 700;
      color: #555;
    }

    .doctor-row {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.2rem 0;
      font-size: 0.85rem;
      color: #333;
    }

    .doctor-row label {
      flex: 1;
      cursor: pointer;
    }

    .until-field {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      font-size: 0.8rem;
      color: #555;
    }

    .until-field input {
      font-size: 0.85rem;
      padding: 0.3rem 0.4rem;
      border: 1px solid #bbb;
      border-radius: 5px;
    }

    .until-field input:focus {
      outline: none;
      border-color: #1a237e;
      box-shadow: 0 0 0 2px rgba(26, 35, 126, 0.12);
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
export class DayVacationsDialogComponent implements OnInit {
  /** Día abierto, ISO (AAAA-MM-DD) */
  readonly date = input.required<string>();
  readonly doctors = input.required<readonly Doctor[]>();
  /** Error del servidor; el diálogo sigue abierto para reintentar */
  readonly error = input<string | null>(null);
  readonly saving = input<boolean>(false);

  readonly saved = output<DayVacationsSelection>();
  readonly cancelled = output<void>();

  protected readonly checked = signal<ReadonlySet<string>>(new Set());
  protected readonly until = signal('');

  protected readonly title = computed(() => {
    const label = new Date(`${this.date()}T00:00:00`).toLocaleDateString('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    return `Vacaciones del ${label}`;
  });

  protected readonly groups = computed(() =>
    GROUPS.map((type) => ({ type, doctors: this.doctors().filter((doctor) => doctor.rota_type === type) })).filter(
      (group) => group.doctors.length > 0,
    ),
  );

  protected readonly untilInvalid = computed(() => this.until() !== '' && this.until() < this.date());

  /** Parte de quienes ya están de vacaciones ese día; el padre no recibe nada hasta Guardar. */
  ngOnInit(): void {
    const date = this.date();
    this.checked.set(
      new Set(this.doctors().filter((doctor) => isOnVacation(doctor.vacations ?? [], date)).map((doctor) => doctor.id)),
    );
  }

  protected toggle(doctorId: string): void {
    this.checked.update((current) => {
      const next = new Set(current);
      if (!next.delete(doctorId)) next.add(doctorId);
      return next;
    });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    this.cancelled.emit();
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    if (this.untilInvalid() || this.saving()) return;
    this.saved.emit({ until: this.until() || null, doctorIds: [...this.checked()] });
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.cancelled.emit();
    }
  }
}
