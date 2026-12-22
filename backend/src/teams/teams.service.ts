import { BadRequestException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { fromIsoDate, toIsoDate } from '../common/date.utils';
import { RotaEntity } from '../rota/entities/rota.entity';
import { deleteRotaWithChildren } from '../rota/rota-deletion';
import {
  DAY_CATEGORIES,
  DAY_CATEGORY_LABELS,
  DEFAULT_SHIFT_CONFIG,
  ShiftConfig,
  normaliseShiftConfig,
} from '../scheduling/shift-config';
import { normaliseVacations, VacationRange } from '../scheduling/vacations';
import { TeamDoctorDto } from './dto/team-doctors.dto';
import { TeamDoctor, TeamEntity } from './team.entity';

/** Equipo que existe siempre: recoge los cuadrantes anteriores a los equipos. */
export const DEFAULT_TEAM_NAME = 'Equipo principal';

export interface TeamResponse {
  id: number;
  name: string;
  doctors: Required<TeamDoctor>[];
  shift_config: ShiftConfig;
}

@Injectable()
export class TeamsService implements OnApplicationBootstrap {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(TeamEntity)
    private readonly teamRepository: Repository<TeamEntity>,
  ) {}

  /** Siempre hay al menos un equipo: si no hay ninguno, se crea el principal al arrancar. */
  async onApplicationBootstrap(): Promise<void> {
    if ((await this.teamRepository.count()) === 0) {
      await this.teamRepository.save(this.teamRepository.create({ name: DEFAULT_TEAM_NAME, doctors: [], shiftConfig: structuredClone(DEFAULT_SHIFT_CONFIG) }));
    }
  }

  /** Equipos por orden de creación. */
  async list(): Promise<TeamResponse[]> {
    const teams = await this.teamRepository.find({ order: { id: 'ASC' } });
    return teams.map((team) => this.toResponse(team));
  }

  async create(name: string): Promise<TeamResponse> {
    await this.assertNameAvailable(name);
    const team = await this.teamRepository.save(this.teamRepository.create({ name, doctors: [], shiftConfig: structuredClone(DEFAULT_SHIFT_CONFIG) }));
    return this.toResponse(team);
  }

  async rename(teamId: number, name: string): Promise<TeamResponse> {
    const team = await this.findOrFail(teamId);
    if (team.name !== name) {
      await this.assertNameAvailable(name);
      team.name = name;
      await this.teamRepository.save(team);
    }
    return this.toResponse(team);
  }

  /**
   * Sustituye la lista de médicos del equipo. Los cuadrantes ya generados conservan el grupo
   * con que se generaron hasta que se regeneren.
   */
  async setDoctors(teamId: number, doctors: TeamDoctorDto[]): Promise<TeamResponse> {
    const team = await this.findOrFail(teamId);
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const doctor of doctors) {
      (seen.has(doctor.id) ? repeated : seen).add(doctor.id);
    }
    if (repeated.size > 0) {
      throw new BadRequestException(
        `Hay profesionales con el identificador repetido: ${[...repeated].join(', ')}.`,
      );
    }
    for (const { name, vacations } of doctors) {
      this.assertVacationsValid(name, vacations ?? []);
    }
    team.doctors = doctors.map(({ id, name, department, rota_type, vacations }) => ({
      id,
      name,
      department,
      rota_type,
      vacations: normaliseVacations(vacations ?? []),
    }));
    await this.teamRepository.save(team);
    return this.toResponse(team);
  }

  /**
   * Sustituye la configuración de horarios del equipo. Sólo se aplica a los cuadrantes de
   * 2027 en adelante que se generen o editen después; los ya generados conservan sus horas.
   */
  async setShiftConfig(teamId: number, config: ShiftConfig): Promise<TeamResponse> {
    const team = await this.findOrFail(teamId);
    for (const category of DAY_CATEGORIES) {
      // 'HH:00' compara bien como texto.
      const invalid = config[category].refuerzos.findIndex(({ start, end }) => end <= start);
      if (invalid >= 0) {
        throw new BadRequestException(
          `El refuerzo ${invalid + 1} de «${DAY_CATEGORY_LABELS[category]}» debe terminar después de empezar, el mismo día.`,
        );
      }
    }
    if (DAY_CATEGORIES.every((category) => Object.values(config[category]).every((shifts) => shifts.length === 0))) {
      throw new BadRequestException('El equipo debe tener al menos un turno.');
    }
    // El ValidationPipe global (whitelist) ya ha quitado cualquier clave ajena a la configuración.
    team.shiftConfig = config;
    await this.teamRepository.save(team);
    return this.toResponse(team);
  }

  async shiftConfigOf(teamId: number): Promise<ShiftConfig> {
    return normaliseShiftConfig((await this.findOrFail(teamId)).shiftConfig);
  }

  async doctorsOf(teamId: number): Promise<TeamDoctor[]> {
    return (await this.findOrFail(teamId)).doctors ?? [];
  }

  /** Borra el equipo con todos sus cuadrantes. Siempre tiene que quedar uno. */
  async delete(teamId: number): Promise<void> {
    await this.findOrFail(teamId);
    if ((await this.teamRepository.count()) <= 1) {
      throw new BadRequestException('No se puede borrar el único equipo.');
    }
    await this.dataSource.transaction(async (manager) => {
      const rotas = await manager.find(RotaEntity, { where: { teamId } });
      for (const rota of rotas) {
        await deleteRotaWithChildren(manager, rota.id);
      }
      await manager.delete(TeamEntity, { id: teamId });
    });
  }

  /** Id del equipo indicado o, si se omite, del equipo principal (el más antiguo). */
  async resolveTeamId(teamId?: number): Promise<number> {
    if (teamId !== undefined) {
      return (await this.findOrFail(teamId)).id;
    }
    const [oldest] = await this.teamRepository.find({ order: { id: 'ASC' }, take: 1 });
    return oldest.id;
  }

  private async findOrFail(teamId: number): Promise<TeamEntity> {
    const team = await this.teamRepository.findOne({ where: { id: teamId } });
    if (!team) {
      throw new NotFoundException(`No se ha encontrado el equipo ${teamId}.`);
    }
    return team;
  }

  private assertVacationsValid(name: string, vacations: readonly VacationRange[]): void {
    for (const { start, end } of vacations) {
      for (const date of [start, end]) {
        // Una fecha con formato correcto pero inexistente (2027-02-30) no sobrevive al viaje de ida y vuelta.
        if (!isRealIsoDate(date)) {
          throw new BadRequestException(`Las vacaciones de ${name} tienen una fecha que no existe: ${date}.`);
        }
      }
      if (end < start) {
        throw new BadRequestException(`Las vacaciones de ${name} terminan antes de empezar: ${start} – ${end}.`);
      }
    }
  }

  private async assertNameAvailable(name: string): Promise<void> {
    if (await this.teamRepository.exists({ where: { name } })) {
      throw new BadRequestException(`Ya existe un equipo llamado «${name}».`);
    }
  }

  private toResponse(team: TeamEntity): TeamResponse {
    const doctors = (team.doctors ?? []).map((doctor) => ({
      ...doctor,
      vacations: normaliseVacations(doctor.vacations ?? []),
    }));
    return { id: team.id, name: team.name, doctors, shift_config: normaliseShiftConfig(team.shiftConfig) };
  }
}

function isRealIsoDate(value: string): boolean {
  const date = fromIsoDate(value);
  return !Number.isNaN(date.getTime()) && toIsoDate(date) === value;
}
