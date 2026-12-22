import type { ASSIGNMENT_METHOD } from '../scheduling/single-wheel';

export enum RotaType {
  AC = 'AC',
  AP = 'AP',
}

export type DayType = 'weekday' | 'saturday' | 'holiday';

export interface DoctorIn {
  id: string;
  name: string;
  department: string;
}

// `guardia_ac`: guardia AC cubierta por un AP (ver `ShiftRole` en scheduling.types).
export type ShiftRole = 'guardia' | 'refuerzo' | 'guardia_ac';

export interface DoctorRef {
  doctor_id: string;
  doctor_name: string;
  role: ShiftRole;
  // Horas e inicio/fin reales de esta asignación (mismo formato que los del día:
  // formatClockTime/formatShiftEnd, p. ej. "15:00", "08:00+1").
  duration_hours: number;
  shift_start: string;
  shift_end: string;
}

export interface DayInfo {
  date: string;
  day_type: DayType;
  duration_hours: number;
  shift_start: string;
  shift_end: string;
}

export interface DayAssignment {
  date: string;
  day_type: DayType;
  // Horario de la primera guardia del día (o del primer refuerzo si no hay guardias); con
  // varias, el de cada una va en `doctors`.
  shift_start: string;
  shift_end: string;
  duration_hours: number;
  doctors: DoctorRef[];
}

export interface DoctorStats {
  doctor_id: string;
  doctor_name: string;
  // guardia_hours + refuerzo_hours === total_hours siempre.
  guardia_hours: number;
  refuerzo_hours: number;
  total_hours: number;
  target_hours: number;
  hours_vs_target: number;
  monthly_hours: Record<string, number>;
  shifts_weekday: number;
  shifts_saturday: number;
  shifts_sunday_holiday: number;
  shifts_refuerzo: number;
}

export interface StatsResponse {
  doctors: DoctorStats[];
}

export interface RotaSchedule {
  year: number;
  rota_type: RotaType;
  doctors_per_day: number;
  schedule: DayAssignment[];
  stats: StatsResponse;
  warnings: string[];
}

export interface RotaResponse {
  team_id: number;
  year: number;
  city: string;
  rota_type: RotaType;
  doctors_per_day: number;
  // 'wheels' y 'balanced': métodos retirados que pueden conservar los cuadrantes antiguos.
  strategy: typeof ASSIGNMENT_METHOD | 'wheels' | 'balanced';
  generated_at: Date;
  /** Ids de los médicos del grupo en el orden con que se generó el cuadrante */
  doctor_order: string[];
  schedule: DayAssignment[];
  stats: StatsResponse;
  warnings: string[];
}

export interface HolidayItem {
  date: string;
  name: string;
  special?: boolean;
}

export interface HolidaysResponse {
  year: number;
  city: string;
  holidays: HolidayItem[];
}
