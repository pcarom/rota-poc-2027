import { Doctor } from './doctor.model';

/** Categoría de día con horario propio (precedencia: festivo especial > festivo > sábado > domingo > viernes > lunes a jueves). */
export type DayCategory = 'weekday' | 'friday' | 'saturday' | 'sunday' | 'holiday' | 'special_holiday';

/** Orden de presentación de las categorías en la interfaz. */
export const DAY_CATEGORIES: readonly DayCategory[] = [
  'weekday',
  'friday',
  'saturday',
  'sunday',
  'holiday',
  'special_holiday',
];

export const DAY_CATEGORY_LABELS: Record<DayCategory, string> = {
  weekday: 'Lunes a jueves',
  friday: 'Viernes',
  saturday: 'Sábado',
  sunday: 'Domingo',
  holiday: 'Festivo',
  special_holiday: 'Festivo especial',
};

/** Horas en punto, «HH:00». */
export interface ShiftRange {
  start: string;
  end: string;
}

export interface DayShiftConfig {
  guardia: ShiftRange;
  refuerzo: ShiftRange;
  /** 1 o 2 */
  refuerzos: number;
}

export type ShiftConfig = Record<DayCategory, DayShiftConfig>;

/** Equipo: un nombre, su lista de médicos, su configuración de horarios y sus propios cuadrantes AC y AP por año. */
export interface Team {
  id: number;
  name: string;
  doctors: Doctor[];
  shift_config: ShiftConfig;
}
