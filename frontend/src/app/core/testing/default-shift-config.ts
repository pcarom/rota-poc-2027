import { ShiftConfig } from '../models/team.model';

const guardia = (start: string, end: string) => ({ start, end });

/** Valores por defecto del backend para 2027, para construir equipos en los tests. */
export function defaultShiftConfig(): ShiftConfig {
  const weekdayRefuerzo = guardia('15:00', '22:00');
  const weekendRefuerzo = guardia('10:00', '22:00');
  return {
    weekday: { guardia: guardia('15:00', '08:00'), refuerzo: { ...weekdayRefuerzo }, refuerzos: 1 },
    friday: { guardia: guardia('15:00', '09:00'), refuerzo: { ...weekdayRefuerzo }, refuerzos: 1 },
    saturday: { guardia: guardia('09:00', '09:00'), refuerzo: { ...weekendRefuerzo }, refuerzos: 1 },
    sunday: { guardia: guardia('09:00', '08:00'), refuerzo: { ...weekendRefuerzo }, refuerzos: 1 },
    holiday: { guardia: guardia('09:00', '08:00'), refuerzo: { ...weekendRefuerzo }, refuerzos: 1 },
    special_holiday: { guardia: guardia('09:00', '08:00'), refuerzo: { ...weekendRefuerzo }, refuerzos: 2 },
  };
}
