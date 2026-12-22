import { Component, computed, input, output } from '@angular/core';
import { CdkDropList, CdkDragDrop } from '@angular/cdk/drag-drop';
import { MergedDayAssignment, DoctorRef, isAcCover, isOwnGuardia, shiftScheduleText } from '../../core/models/rota.model';
import { Doctor } from '../../core/models/doctor.model';

export interface ReplacementEvent {
  date: string;
  newDoctor: Doctor;
  acDoctors: DoctorRef[];
  apDoctors: DoctorRef[];
}

/** Lista vacía compartida: una referencia estable evita invalidar las celdas sin ausencias en cada recálculo. */
export const NO_ABSENT: readonly Doctor[] = [];

export interface DayContextMenuEvent {
  date: string;
  dayType: string;
  x: number;
  y: number;
}

@Component({
  selector: 'app-day-cell',
  standalone: true,
  imports: [CdkDropList],
  template: `
    <div
      class="day-cell"
      [class.day-weekday]="effectiveDayType() === 'weekday'"
      [class.day-saturday]="effectiveDayType() === 'saturday'"
      [class.day-holiday]="effectiveDayType() === 'holiday'"
      [class.day-holiday-manual]="effectiveDayType() === 'holiday-manual'"
      [class.day-holiday-special]="effectiveDayType() === 'holiday-special'"
      [attr.title]="effectiveDayType() === 'holiday-special' ? 'Festivo especial de sanidad' : null"
      [class.drop-target]="assignment() !== null"
      [class.zoomable]="zoomable()"
      cdkDropList
      (click)="onDayClick()"
      (contextmenu)="onDayRightClick($event)"
      (cdkDropListDropped)="onDrop($event)"
      [cdkDropListEnterPredicate]="canDrop"
    >
      <div class="day-head">
        <span class="day-number">{{ day() }}</span>
        @if (zoomable() && absent().length > 0) {
          <span class="absent-line" [attr.title]="absentFullLine()">{{ absentLine() }}</span>
        }
      </div>
      @if (absent().length > 0) {
        @if (!zoomable()) {
          <div class="absent-section" data-testid="day-absent">
            <span class="section-header">De vacaciones</span>
            @for (doctor of absent(); track doctor.id) {
              <span class="absent-name">{{ doctor.name }}</span>
            }
          </div>
        }
      }
      @if (assignment()) {
        <div class="assignments" data-testid="day-assignments">
          @if (acGuardias().length > 0) {
            <div class="ac-section" title="Atención Continuada">
              <span class="section-header">AC</span>
              @for (guardia of acGuardias(); track guardia.doctor.doctor_id) {
                <span
                  class="doctor-pill clickable"
                  [class.conflict]="isAbsent(guardia.doctor.doctor_id)"
                  [attr.title]="pillTitle(guardia.doctor, guardia.coveredByAp ? apCoverTitle : null)"
                  (click)="onDoctorClick($event, guardia.doctor)"
                >{{ guardia.doctor.doctor_name }}@if (guardia.coveredByAp) { (AP)}</span>
                @if (!zoomable() && schedule(guardia.doctor); as time) {
                  <span class="shift-time">{{ time }}</span>
                }
              }
            </div>
          }
          @if (apGuardias().length > 0) {
            <div class="ap-section" title="Atención Primaria">
              <span class="section-header">AP</span>
              @for (doc of apGuardias(); track doc.doctor_id) {
                <span
                  class="doctor-pill clickable"
                  [class.conflict]="isAbsent(doc.doctor_id)"
                  [attr.title]="pillTitle(doc)"
                  (click)="onDoctorClick($event, doc)"
                >{{ doc.doctor_name }}</span>
                @if (!zoomable() && schedule(doc); as time) {
                  <span class="shift-time">{{ time }}</span>
                }
              }
            </div>
          }
          @if (refuerzos().length > 0) {
            <div class="refuerzo-section" title="Refuerzos del día">
              <span class="section-header">REFUERZO</span>
              @for (ref of refuerzos(); track ref.doctor.doctor_id) {
                <span
                  class="doctor-pill refuerzo clickable"
                  [class.refuerzo-ac]="ref.fromAc"
                  [class.refuerzo-ap]="!ref.fromAc"
                  [class.conflict]="isAbsent(ref.doctor.doctor_id)"
                  [attr.title]="pillTitle(ref.doctor, ref.fromAc ? acRefuerzoTitle : null)"
                  (click)="onDoctorClick($event, ref.doctor)"
                >{{ ref.doctor.doctor_name }}@if (ref.fromAc) { (AC)}</span>
                @if (!zoomable() && schedule(ref.doctor); as time) {
                  <span class="shift-time">{{ time }}</span>
                }
              }
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    :host {
      display: flex;
      min-height: 0;
    }

    .day-cell {
      flex: 1;
      display: flex;
      flex-direction: column;
      padding: 4px;
      border: 1px solid #e0e0e0;
      border-radius: 4px;
      font-size: 0.75rem;
      background: #fff;
      transition: background-color 0.15s ease;
      overflow: hidden;
      min-height: 0;
      position: relative;
    }

    .day-cell:hover {
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
    }

    .day-cell.zoomable {
      cursor: zoom-in;
    }

    .day-cell.drop-target {
      cursor: pointer;
    }

    .day-cell.drop-target.zoomable {
      cursor: zoom-in;
    }

    .day-weekday {
      background: #ffffff;
    }

    .day-saturday {
      background: #fff8e1;
    }

    .day-holiday {
      background: #fce4ec;
    }

    .day-holiday-manual {
      background: #f8bbd0;
    }

    /* outline y no box-shadow: el box-shadow de :hover lo taparía */
    .day-holiday-special {
      background: #f3e5f5;
      outline: 2px solid #8e24aa;
      outline-offset: -2px;
    }

    .day-holiday-special .day-number::after {
      content: '★';
      position: absolute;
      top: -1px;
      right: 2px;
      font-size: 0.7rem;
      color: #8e24aa;
    }

    .day-holiday-manual .day-number::after {
      content: '';
      position: absolute;
      top: 2px;
      right: 2px;
      width: 6px;
      height: 6px;
      background: #c62828;
      border-radius: 50%;
    }

    /* Posiciona la estrella y el punto de festivo; las ausencias comparten fila con el número para no restar altura a los turnos */
    .day-head {
      display: flex;
      align-items: baseline;
      gap: 4px;
      margin-bottom: 1px;
      position: relative;
    }

    .day-number {
      flex: none;
      font-weight: 600;
      font-size: 0.8rem;
      color: #333;
    }

    .assignments {
      display: flex;
      flex-direction: column;
      gap: 1px;
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      scrollbar-gutter: stable;
      padding-right: 2px;
    }

    /* Compacto: en los meses de seis semanas cabe un día con dos refuerzos sin scroll */
    .ac-section,
    .ap-section,
    .refuerzo-section {
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 1px 3px;
      border-radius: 3px;
    }

    .section-header {
      font-weight: 700;
      font-size: 0.6rem;
      line-height: 1.15;
      opacity: 0.7;
      letter-spacing: 0.03em;
    }

    .ac-section {
      background: #e3f2fd;
    }

    .ac-section .section-header {
      color: #1565c0;
    }

    .ap-section {
      background: #e8f5e9;
    }

    .ap-section .section-header {
      color: #2e7d32;
    }

    .doctor-pill {
      display: inline-block;
      font-size: 0.6rem;
      font-weight: 500;
      padding: 1px 5px;
      border-radius: 8px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
      line-height: 1.3;
    }

    .ac-section .doctor-pill {
      background: #bbdefb;
      color: #0d47a1;
    }

    .ap-section .doctor-pill {
      background: #c8e6c9;
      color: #1b5e20;
    }

    .shift-time {
      font-size: 0.6rem;
      line-height: 1.2;
      padding-left: 5px;
      color: #555;
    }

    .refuerzo-section {
      background: #fff3e0;
    }

    .refuerzo-section .section-header {
      color: #e65100;
    }

    /* Cada refuerzo conserva el color de su grupo: verde AP, azul AC */
    .refuerzo-section .doctor-pill.refuerzo-ap {
      background: #c8e6c9;
      color: #1b5e20;
    }

    .refuerzo-section .doctor-pill.refuerzo-ac {
      background: #bbdefb;
      color: #0d47a1;
    }

    .refuerzo-section .doctor-pill.refuerzo::before {
      content: 'R: ';
      font-weight: 700;
      opacity: 0.75;
    }

    /* Doble señal (borde y trazo) para no depender sólo del color; gana a los fondos AC/AP/refuerzo */
    .doctor-pill.conflict,
    .ac-section .doctor-pill.conflict,
    .ap-section .doctor-pill.conflict,
    .refuerzo-section .doctor-pill.conflict {
      background: #ffebee;
      color: #b71c1c;
      outline: 1px solid #c62828;
      outline-offset: -1px;
      text-decoration: line-through;
    }

    .absent-line {
      flex: 1;
      min-width: 0;
      padding-right: 12px;
      text-align: right;
      font-size: 0.6rem;
      line-height: 1.2;
      color: #6d4c41;
      font-style: italic;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .absent-section {
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 1px 3px;
      margin-bottom: 1px;
      border-radius: 3px;
      background: #efebe9;
    }

    .absent-section .section-header {
      color: #6d4c41;
    }

    .absent-name {
      font-size: 0.6rem;
      line-height: 1.3;
      color: #4e342e;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .doctor-pill.clickable {
      cursor: pointer;
      transition: filter 0.12s ease;
    }

    .doctor-pill.clickable:hover {
      filter: brightness(0.9);
    }

  `],
})
export class DayCellComponent {
  readonly day = input.required<number>();
  readonly assignment = input<MergedDayAssignment | null>(null);
  readonly dayType = input<string>('weekday');
  readonly date = input<string>('');
  readonly zoomable = input<boolean>(true);
  readonly isManualHoliday = input<boolean>(false);
  readonly isSpecialHoliday = input<boolean>(false);
  /** Profesionales de vacaciones este día; no dependen del filtro por profesional */
  readonly absent = input<readonly Doctor[]>(NO_ABSENT);

  protected readonly vacationConflictTitle = 'De vacaciones este día';
  protected readonly apCoverTitle = 'Guardia AC cubierta por un profesional AP';
  protected readonly acRefuerzoTitle = 'Refuerzo de un profesional AC para completar sus horas del mes';
  protected readonly schedule = shiftScheduleText;

  readonly doctorDropped = output<ReplacementEvent>();
  readonly doctorClicked = output<{ doctor_id: string; doctor_name: string }>();
  readonly daySelected = output<string>();
  readonly dayContextMenu = output<DayContextMenuEvent>();

  /** Guardias AC del día: la cobertura de un profesional AP vive en el cuadrante AP y va después de la guardia del AC */
  readonly acGuardias = computed(() => {
    const assignment = this.assignment();
    if (!assignment) return [];
    return [
      ...assignment.acDoctors
        .filter((doctor) => doctor.role !== 'refuerzo')
        .map((doctor) => ({ doctor, coveredByAp: false })),
      ...assignment.apDoctors
        .filter(isAcCover)
        .map((doctor) => ({ doctor, coveredByAp: true })),
    ];
  });

  readonly apGuardias = computed(() =>
    (this.assignment()?.apDoctors ?? []).filter(isOwnGuardia),
  );

  /** Refuerzos del día: primero los AP y después los que cubre un médico AC */
  readonly refuerzos = computed(() => {
    const assignment = this.assignment();
    if (!assignment) return [];
    return [
      ...assignment.apDoctors
        .filter((doctor) => doctor.role === 'refuerzo')
        .map((doctor) => ({ doctor, fromAc: false })),
      ...assignment.acDoctors
        .filter((doctor) => doctor.role === 'refuerzo')
        .map((doctor) => ({ doctor, fromAc: true })),
    ];
  });

  private static readonly MAX_ABSENT_NAMES = 2;

  private readonly absentIds = computed(() => new Set(this.absent().map((doctor) => doctor.id)));

  protected readonly absentLine = computed(() => {
    const names = this.absent().map((doctor) => doctor.name);
    const shown = names.slice(0, DayCellComponent.MAX_ABSENT_NAMES).join(', ');
    const hidden = names.length - DayCellComponent.MAX_ABSENT_NAMES;
    return `Ausentes: ${shown}${hidden > 0 ? ` +${hidden}` : ''}`;
  });

  protected readonly absentFullLine = computed(() => `Ausentes: ${this.absent().map((doctor) => doctor.name).join(', ')}`);

  protected isAbsent(doctorId: string): boolean {
    return this.absentIds().has(doctorId);
  }

  /** Aviso de la píldora (el conflicto prevalece) y, debajo, el horario del turno */
  protected pillTitle(ref: DoctorRef, note: string | null = null): string | null {
    const warning = this.isAbsent(ref.doctor_id) ? this.vacationConflictTitle : note;
    return [warning, shiftScheduleText(ref)].filter(Boolean).join('\n') || null;
  }

  readonly effectiveDayType = computed<string>(() => {
    if (this.isSpecialHoliday()) {
      return 'holiday-special';
    }
    if (this.isManualHoliday()) {
      return 'holiday-manual';
    }
    return this.dayType();
  });

  canDrop = (): boolean => {
    return this.assignment() !== null;
  };

  onDoctorClick(event: MouseEvent, doctor: { doctor_id: string; doctor_name: string }): void {
    event.stopPropagation();
    this.doctorClicked.emit(doctor);
  }

  onDayClick(): void {
    if (!this.zoomable() || !this.date()) return;
    this.daySelected.emit(this.date());
  }

  onDayRightClick(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.date()) return;
    this.dayContextMenu.emit({
      date: this.date(),
      dayType: this.effectiveDayType(),
      x: event.clientX,
      y: event.clientY,
    });
  }

  onDrop(event: CdkDragDrop<any>): void {
    const currentAssignment = this.assignment();
    if (!currentAssignment) return;

    const droppedDoctor = event.item.data as Doctor;
    if (!droppedDoctor) return;

    this.doctorDropped.emit({
      date: currentAssignment.date,
      newDoctor: droppedDoctor,
      acDoctors: currentAssignment.acDoctors,
      apDoctors: currentAssignment.apDoctors,
    });
  }
}
