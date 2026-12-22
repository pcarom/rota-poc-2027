import { Doctor } from './doctor.model';

/**
 * Categoría de día con turnos propios. Precedencia: festivo especial > segundo festivo consecutivo > festivo > sábado >
 * domingo > viernes > lunes a jueves.
 */
export type DayCategory =
  | 'weekday'
  | 'friday'
  | 'saturday'
  | 'sunday'
  | 'holiday'
  | 'consecutive_holiday'
  | 'special_holiday';

/** Orden de presentación de las categorías en la interfaz. */
export const DAY_CATEGORIES: readonly DayCategory[] = [
  'weekday',
  'friday',
  'saturday',
  'sunday',
  'holiday',
  'consecutive_holiday',
  'special_holiday',
];

export const DAY_CATEGORY_LABELS: Record<DayCategory, string> = {
  weekday: 'Lunes a jueves',
  friday: 'Viernes',
  saturday: 'Sábado',
  sunday: 'Domingo',
  holiday: 'Festivo',
  consecutive_holiday: 'Segundo festivo consecutivo',
  special_holiday: 'Festivo especial',
};

/** Horas en punto, «HH:00». */
export interface ShiftRange {
  start: string;
  end: string;
}

/** De 0 a `MAX_SHIFTS_PER_ROLE` turnos de cada papel. */
export interface DayShiftConfig {
  ac: ShiftRange[];
  ap: ShiftRange[];
  refuerzos: ShiftRange[];
}

export type ShiftConfig = Record<DayCategory, DayShiftConfig>;

export const MAX_SHIFTS_PER_ROLE = 3;

const range = (start: string, end: string): ShiftRange => ({ start, end });

const day = (guardia: [string, string], refuerzo: [string, string], refuerzos = 1): DayShiftConfig => ({
  ac: [range(...guardia)],
  ap: [range(...guardia)],
  refuerzos: Array.from({ length: refuerzos }, () => range(...refuerzo)),
});

/** «Lo habitual»: los mismos valores por defecto que el backend. Clonar antes de modificar. */
export const DEFAULT_SHIFT_CONFIG: ShiftConfig = {
  weekday: day(['15:00', '08:00'], ['15:00', '22:00']),
  friday: day(['15:00', '09:00'], ['15:00', '22:00']),
  saturday: day(['09:00', '09:00'], ['10:00', '22:00']),
  sunday: day(['09:00', '08:00'], ['10:00', '22:00']),
  holiday: day(['09:00', '08:00'], ['10:00', '22:00']),
  consecutive_holiday: day(['09:00', '08:00'], ['10:00', '22:00'], 2),
  special_holiday: day(['09:00', '08:00'], ['10:00', '22:00'], 2),
};

/** Equipo: un nombre, su lista de médicos, su configuración de horarios y sus propios cuadrantes AC y AP por año. */
export interface Team {
  id: number;
  name: string;
  doctors: Doctor[];
  shift_config: ShiftConfig;
}
