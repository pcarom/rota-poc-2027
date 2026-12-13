import { Component, computed, input, output } from '@angular/core';
import { CdkDrag } from '@angular/cdk/drag-drop';
import { Doctor } from '../../core/models/doctor.model';
import { vacationDaysInPeriod } from '../../core/utils/vacations';

@Component({
  selector: 'app-doctor-card',
  standalone: true,
  imports: [CdkDrag],
  template: `
    <div class="doctor-card" cdkDrag [cdkDragData]="doctor()">
      <div class="doctor-info">
        <strong class="doctor-name">{{ doctor().name }}</strong>
        <span class="doctor-department">{{ doctor().department }}</span>
      </div>
      <div class="vacation-actions">
        @if (conflict()) {
          <span
            class="vacation-conflict"
            role="img"
            aria-label="Tiene turnos asignados en días de vacaciones"
            title="Tiene turnos asignados en días de vacaciones"
          >!</span>
        }
        <button
          type="button"
          class="vacation-btn"
          [attr.aria-label]="'Vacaciones de ' + doctor().name"
          [attr.title]="'Vacaciones de ' + doctor().name"
          (click)="vacationsRequested.emit(doctor())"
        >
          <svg class="vacation-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="2" y="3" width="12" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5" />
            <path d="M2 6.5h12M5 1.5v3M11 1.5v3" fill="none" stroke="currentColor" stroke-width="1.5" />
          </svg>
          @if (vacationDays() > 0) {
            <span class="vacation-days">{{ vacationDays() }} d</span>
          }
        </button>
      </div>
      <div class="drag-handle">
        <span class="drag-icon">&#x2630;</span>
      </div>
    </div>
  `,
  styles: [`
    .doctor-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.65rem 0.75rem;
      border: 1px solid #e0e0e0;
      border-radius: 8px;
      margin-bottom: 0.5rem;
      background: #fff;
      cursor: grab;
      transition: box-shadow 0.15s ease, transform 0.1s ease;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
    }

    .doctor-card:hover {
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
    }

    .doctor-card:active {
      cursor: grabbing;
      transform: scale(1.02);
    }

    .doctor-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .doctor-name {
      font-size: 0.85rem;
      color: #1a237e;
    }

    .doctor-department {
      font-size: 0.72rem;
      color: #666;
    }

    .vacation-actions {
      display: flex;
      align-items: center;
      gap: 0.3rem;
      margin-left: auto;
      margin-right: 0.6rem;
    }

    .vacation-btn {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.2rem 0.4rem;
      border: 1px solid #b2dfdb;
      border-radius: 5px;
      background: #fff;
      color: #00838f;
      font-size: 0.72rem;
      font-weight: 600;
      cursor: pointer;
    }

    .vacation-btn:hover {
      background: #e0f7fa;
    }

    .vacation-btn:focus-visible {
      outline: 2px solid #1a237e;
      outline-offset: 2px;
    }

    .vacation-conflict {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #c62828;
      color: #fff;
      font-size: 0.7rem;
      font-weight: 700;
    }

    .drag-handle {
      color: #bbb;
      font-size: 1rem;
    }

    .drag-icon {
      user-select: none;
    }

    :host {
      display: block;
    }
  `],
})
export class DoctorCardComponent {
  readonly doctor = input.required<Doctor>();
  /** Periodo del calendario (año en que empieza): la insignia cuenta los días de vacaciones de ese periodo */
  readonly year = input<number | null>(null);
  readonly conflict = input<boolean>(false);

  readonly vacationsRequested = output<Doctor>();

  protected readonly vacationDays = computed(() => {
    const year = this.year();
    return year === null ? 0 : vacationDaysInPeriod(this.doctor().vacations ?? [], year).size;
  });
}
