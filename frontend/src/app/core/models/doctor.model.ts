export type RotaType = 'AC' | 'AP';

/** Periodo de vacaciones: fechas ISO (AAAA-MM-DD), ambas incluidas. */
export interface VacationRange {
  start: string;
  end: string;
}

export interface Doctor {
  id: string;
  name: string;
  department: string;
  rota_type: RotaType;
  /** Ausente equivale a sin vacaciones */
  vacations?: VacationRange[];
}
