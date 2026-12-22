import { DEFAULT_SHIFT_CONFIG, ShiftConfig } from '../models/team.model';

/** Copia modificable de los valores por defecto, para construir equipos en los tests. */
export function defaultShiftConfig(): ShiftConfig {
  return structuredClone(DEFAULT_SHIFT_CONFIG);
}
