import { ShiftConfig, ShiftDay, dayCategory, shiftFromRange } from './shift-config';

// A partir de este año los horarios los configura cada equipo (`ShiftConfig`).
// Antes de este año rige el horario histórico fijo, sin configuración.
export const SHIFTS_2027_FROM_YEAR = 2027;

export interface ShiftDetails {
  durationHours: number;
  shiftStart: string;
  shiftEnd: string;
}

/** true si la fecha cae en el régimen de horarios vigente desde SHIFTS_2027_FROM_YEAR. */
export function usesShifts2027(date: Date): boolean {
  return date.getUTCFullYear() >= SHIFTS_2027_FROM_YEAR;
}

const GUARDIA_17H: Readonly<ShiftDetails> = { durationHours: 17, shiftStart: '15:00', shiftEnd: '08:00+1' };
const GUARDIA_18H: Readonly<ShiftDetails> = { durationHours: 18, shiftStart: '15:00', shiftEnd: '09:00+1' };
const GUARDIA_23H: Readonly<ShiftDetails> = { durationHours: 23, shiftStart: '09:00', shiftEnd: '08:00+1' };
const REFUERZO_7H: Readonly<ShiftDetails> = { durationHours: 7, shiftStart: '15:00', shiftEnd: '22:00' };
const REFUERZO_12H: Readonly<ShiftDetails> = { durationHours: 12, shiftStart: '10:00', shiftEnd: '22:00' };

/**
 * Horario de la guardia del día, común a AC y AP en todos los años (la guardia AP nunca
 * tuvo horario propio). Antes de 2027 es el horario histórico y se ignora `config`;
 * desde 2027 sale de la configuración del equipo para la categoría del día.
 */
export function guardiaShiftDetails(day: ShiftDay, config: ShiftConfig): ShiftDetails {
  if (!usesShifts2027(day.date)) {
    if (day.dayType === 'holiday') {
      return GUARDIA_23H;
    }
    if (day.dayType === 'saturday') {
      return GUARDIA_18H;
    }
    return GUARDIA_17H;
  }

  return shiftFromRange(config[dayCategory(day)].guardia);
}

/**
 * Horario del refuerzo, lo haga un médico AP o uno AC. Antes de 2027: 7h de lunes a
 * sábado y 12h en festivo, sin configuración; desde 2027 sale de la configuración del
 * equipo para la categoría del día.
 */
export function refuerzoShiftDetails(day: ShiftDay, config: ShiftConfig): ShiftDetails {
  if (!usesShifts2027(day.date)) {
    return day.dayType === 'holiday' ? REFUERZO_12H : REFUERZO_7H;
  }

  return shiftFromRange(config[dayCategory(day)].refuerzo);
}
