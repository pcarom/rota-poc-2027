import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

import { RotaType } from '../scheduling/scheduling.types';
import { LegacyShiftConfig, ShiftConfig } from '../scheduling/shift-config';
import { VacationRange } from '../scheduling/vacations';

const isSqlJs = (process.env.DB_TYPE ?? '') === 'sqljs';

/** Médico de la lista de un equipo: el grupo (AC o AP) forma parte del médico. */
export interface TeamDoctor {
  id: string;
  name: string;
  department: string;
  rota_type: RotaType;
  /** Ausente en los equipos guardados antes de existir las vacaciones: equivale a `[]`. */
  vacations?: VacationRange[];
}

/** Equipo: un nombre, su lista de médicos y sus propios cuadrantes AC y AP por año. */
@Entity({ name: 'teams' })
@Unique('uq_teams_name', ['name'])
export class TeamEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: isSqlJs ? 'simple-json' : 'json' })
  doctors!: TeamDoctor[];

  /** Puede tener aún la forma anterior: se lee siempre con `normaliseShiftConfig`. */
  @Column({ name: 'shift_config', type: isSqlJs ? 'simple-json' : 'json' })
  shiftConfig!: ShiftConfig | LegacyShiftConfig;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: isSqlJs ? undefined : 3 })
  createdAt!: Date;
}
