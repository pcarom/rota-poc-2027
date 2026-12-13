import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { moveItemInArray } from '@angular/cdk/drag-drop';
import { Doctor, RotaType, VacationRange } from '../models/doctor.model';
import { Team } from '../models/team.model';
import { TeamsService } from './teams.service';
import { isInPeriod } from '../utils/period';
import { daysBetween, daysToRanges, vacationDays, vacationDaysInPeriod } from '../utils/vacations';

/** Lista inicial con la que empieza un equipo sin médicos (también el «Equipo principal»). */
const SEED_DOCTORS_URL = 'assets/doctors.json';

@Injectable({ providedIn: 'root' })
export class DoctorPoolService {
  private readonly http = inject(HttpClient);
  private readonly teamsService = inject(TeamsService);

  /** Médicos del equipo cargado, en el orden guardado de la lista del equipo */
  readonly doctors = signal<Doctor[]>([]);

  /** Equipo cuyos médicos están cargados */
  private teamId: number | null = null;

  readonly acDoctors = computed(() =>
    this.doctors().filter((d) => d.rota_type === 'AC')
  );

  readonly apDoctors = computed(() =>
    this.doctors().filter((d) => d.rota_type === 'AP')
  );

  /**
   * Carga los médicos del equipo. Un equipo sin médicos empieza con la lista inicial
   * (`assets/doctors.json`), que se guarda como lista del equipo.
   */
  loadTeam(team: Team): void {
    this.teamId = team.id;
    if (team.doctors.length > 0) {
      this.setDoctors(team.doctors);
      return;
    }
    this.setDoctors([]);
    this.http.get<Doctor[]>(SEED_DOCTORS_URL).subscribe({
      next: (docs) => {
        if (this.teamId !== team.id) return;
        this.setDoctors(docs);
        this.teamsService.setDoctors(team.id, docs).subscribe({
          error: (err) => console.error('No se ha podido guardar la lista inicial del equipo', err),
        });
      },
      error: (err) => console.error('No se ha podido cargar la lista inicial de médicos', err),
    });
  }

  /** Sustituye la lista de médicos del equipo cargado (p. ej. la de un fichero subido). */
  replaceDoctors(doctors: Doctor[]): Observable<Team> {
    return this.teamsService.setDoctors(this.requireTeamId(), doctors).pipe(
      tap((team) => this.setDoctors(team.doctors)),
    );
  }

  /** Añade un médico a la lista del equipo cargado y lo guarda. */
  addDoctor(doctor: Doctor): Observable<Team> {
    const list = [...this.doctors(), doctor];
    return this.teamsService.setDoctors(this.requireTeamId(), list).pipe(
      tap(() => this.doctors.set(list)),
    );
  }

  /**
   * Mueve un profesional dentro de su grupo (índices del orden mostrado) y guarda el nuevo orden
   * en la lista del equipo. El cambio se aplica al momento; si el guardado falla, el llamador
   * debe recargar el equipo.
   */
  moveDoctor(rotaType: RotaType, previousIndex: number, currentIndex: number): Observable<Team> {
    const group = this.getDoctorsByType(rotaType);
    moveItemInArray(group, previousIndex, currentIndex);
    let next = 0;
    // El grupo ocupa sus mismos huecos en la lista del equipo; el otro grupo no se mueve.
    const list = this.doctors().map((d) => (d.rota_type === rotaType ? group[next++] : d));
    this.doctors.set(list);
    return this.teamsService.setDoctors(this.requireTeamId(), list);
  }

  /**
   * Guarda las vacaciones del profesional en el periodo que empieza en `year` (febrero a enero).
   * Los días fuera del periodo se conservan; los periodos que cruzan su límite se recortan al lado que queda fuera.
   */
  setVacations(doctorId: string, rangesInPeriod: VacationRange[], year: number): Observable<Team> {
    const target = this.doctors().find((d) => d.id === doctorId);
    if (!target) {
      throw new Error(`No existe el profesional ${doctorId}`);
    }
    const days = vacationDaysInPeriod(rangesInPeriod, year);
    for (const day of vacationDays(target.vacations ?? [])) {
      if (!isInPeriod(day, year)) days.add(day);
    }
    return this.saveVacations(new Map([[doctorId, daysToRanges(days)]]));
  }

  /**
   * Vacaciones desde el menú de un día: los profesionales marcados quedan de vacaciones de `date`
   * a `until` (o sólo `date`); a los demás que lo estaban se les quitan esos días.
   */
  setDayVacations(date: string, until: string | null, doctorIds: string[]): Observable<Team> {
    const span = [...daysBetween(date, until ?? date)];
    const marked = new Set(doctorIds);
    const updated = new Map<string, VacationRange[]>();
    for (const doctor of this.doctors()) {
      const days = vacationDays(doctor.vacations ?? []);
      const isMarked = marked.has(doctor.id);
      if (!isMarked && !days.has(date)) continue;
      span.forEach((day) => (isMarked ? days.add(day) : days.delete(day)));
      updated.set(doctor.id, daysToRanges(days));
    }
    return this.saveVacations(updated);
  }

  getDoctorsByType(rotaType: RotaType): Doctor[] {
    return this.doctors().filter((d) => d.rota_type === rotaType);
  }

  /** Guarda la lista del equipo con las vacaciones indicadas (por id). */
  private saveVacations(updated: Map<string, VacationRange[]>): Observable<Team> {
    const list = this.doctors().map((d) => ({ ...d, vacations: updated.get(d.id) ?? d.vacations ?? [] }));
    return this.teamsService.setDoctors(this.requireTeamId(), list).pipe(
      tap(() =>
        this.doctors.update((current) =>
          current.map((d) => (updated.has(d.id) ? { ...d, vacations: updated.get(d.id)! } : d)),
        ),
      ),
    );
  }

  private setDoctors(docs: Doctor[]): void {
    this.doctors.set(docs);
  }

  private requireTeamId(): number {
    if (this.teamId === null) {
      throw new Error('No hay ningún equipo cargado');
    }
    return this.teamId;
  }
}
