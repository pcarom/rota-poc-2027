import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { AppConfigService } from '../config/app-config.service';
import { formatClockTime, fromIsoDate } from '../common/date.utils';
import { isInPeriod, periodLabel } from '../common/period';
import { HolidayRecord, HolidaysService, classifyDay, classifyPeriod } from '../holidays/holidays.service';
import { InfeasiblePoolError, generateRotas } from '../scheduling/assignment.service';
import { ASSIGNMENT_METHOD } from '../scheduling/single-wheel';
import { ShiftConfig } from '../scheduling/shift-config';
import { ShiftDetails, dayShifts, refuerzoShiftToAdd } from '../scheduling/shifts';
import { PreviousPeriod, PreviousPeriodRota } from '../scheduling/continuation';
import { DayInfo, DoctorInput, RotaSchedule, ShiftRole } from '../scheduling/scheduling.types';
import { vacationDaysForPeriod } from '../scheduling/vacations';
import { AddDoctorDto } from './dto/add-doctor.dto';
import { GenerateRotaDto } from './dto/generate-rota.dto';
import { ReplaceDoctorDto } from './dto/replace-doctor.dto';
import { RotaAssignmentEntity, compareAssignments } from './entities/rota-assignment.entity';
import { RotaDoctorEntity } from './entities/rota-doctor.entity';
import { RotaEntity } from './entities/rota.entity';
import { deleteRotaWithChildren } from './rota-deletion';
import { RotaResponseMapper } from './rota-response.mapper';
import { TeamsService } from '../teams/teams.service';

@Injectable()
export class RotaService {
  constructor(
    private readonly appConfigService: AppConfigService,
    private readonly holidaysService: HolidaysService,
    private readonly responseMapper: RotaResponseMapper,
    private readonly teamsService: TeamsService,
    private readonly dataSource: DataSource,
    @InjectRepository(RotaEntity)
    private readonly rotaRepository: Repository<RotaEntity>,
    @InjectRepository(RotaDoctorEntity)
    private readonly rotaDoctorRepository: Repository<RotaDoctorEntity>,
    @InjectRepository(RotaAssignmentEntity)
    private readonly rotaAssignmentRepository: Repository<RotaAssignmentEntity>,
  ) {}

  /** Festivos del año natural `year`. */
  private async holidayDates(year: number): Promise<Set<Date>> {
    return toDateSet(await this.holidaysService.getHolidays(year, this.appConfigService.city));
  }

  /**
   * Días del periodo de `year` clasificados con sus festivos y con los del año natural `year`:
   * el 31 de enero anterior decide si el 1 de febrero es un segundo festivo consecutivo.
   */
  private async classifiedPeriod(year: number): Promise<DayInfo[]> {
    const periodHolidays = toDateSet(await this.holidaysService.getPeriodHolidays(year, this.appConfigService.city));
    return classifyPeriod(year, new Set([...periodHolidays, ...(await this.holidayDates(year))]));
  }

  async generate(request: GenerateRotaDto) {
    const sharedIds = request.ac_pool
      .map((doctor) => doctor.id)
      .filter((doctorId) => request.ap_pool.some((doctor) => doctor.id === doctorId));
    if (sharedIds.length > 0) {
      throw new BadRequestException(
        `Un profesional sólo puede pertenecer a un grupo: ${sharedIds.join(', ')} está en AC y en AP.`,
      );
    }

    const teamId = await this.teamsService.resolveTeamId(request.team_id);
    const shiftConfig = await this.teamsService.shiftConfigOf(teamId);
    const vacations = vacationDaysForPeriod(await this.teamsService.doctorsOf(teamId), request.year);
    const previousRotas = await this.loadPreviousPeriodRotas(teamId, request.year - 1);

    try {
      const dayClassifications = await this.classifiedPeriod(request.year);
      const previousPeriod: PreviousPeriod | undefined =
        previousRotas.ac || previousRotas.ap
          ? {
              days: await this.classifiedPeriod(request.year - 1),
              ...previousRotas,
            }
          : undefined;
      const rotas = generateRotas(
        request.year,
        request.ac_pool,
        request.ap_pool,
        dayClassifications,
        shiftConfig,
        previousPeriod,
        vacations,
      );

      const persisted = await this.dataSource.transaction(async (manager) => [
        await this.persistRota(manager, teamId, request.year, rotas.ac, request.ac_pool),
        await this.persistRota(manager, teamId, request.year, rotas.ap, request.ap_pool),
      ]);

      return [
        { ...this.responseMapper.toResponse(persisted[0]), warnings: rotas.ac.warnings },
        { ...this.responseMapper.toResponse(persisted[1]), warnings: rotas.ap.warnings },
      ];
    } catch (error) {
      if (error instanceof InfeasiblePoolError) {
        throw new BadRequestException(error.message);
      }
      if (error instanceof BadRequestException) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new BadGatewayException(
        `No se han podido obtener los festivos del periodo ${periodLabel(request.year)}: ${message}`,
      );
    }
  }

  /** Cuadrantes AC y AP del periodo `year` del equipo, tal como quedaron guardados (ediciones incluidas). */
  private async loadPreviousPeriodRotas(
    teamId: number,
    year: number,
  ): Promise<{ ac?: PreviousPeriodRota; ap?: PreviousPeriodRota }> {
    const rotas = await this.rotaRepository.find({
      where: { teamId, year },
      relations: { assignments: true },
    });
    const toPrevious = (rotaType: string): PreviousPeriodRota | undefined => {
      const rota = rotas.find((candidate) => candidate.rotaType === rotaType);
      return rota
        ? {
            poolOrder: rota.pool as DoctorInput[],
            assignments: [...rota.assignments]
              .sort(compareAssignments)
              .map(({ date, doctorId, role }) => ({ date, doctorId, role: role as ShiftRole })),
          }
        : undefined;
    };

    return { ac: toPrevious('AC'), ap: toPrevious('AP') };
  }

  private async persistRota(
    manager: EntityManager,
    teamId: number,
    year: number,
    rota: RotaSchedule,
    pool: DoctorInput[],
  ): Promise<RotaEntity> {
    const existing = await manager.findOne(RotaEntity, {
      where: { teamId, year, rotaType: rota.rotaType },
    });
    if (existing) {
      await deleteRotaWithChildren(manager, existing.id);
    }

    const savedRota = await manager.save(
      manager.create(RotaEntity, {
        teamId,
        year,
        rotaType: rota.rotaType,
        city: this.appConfigService.city,
        generatedAt: new Date(),
        pool,
        doctorsPerDay: rota.doctorsPerDay,
        strategy: ASSIGNMENT_METHOD,
      }),
    );

    await manager.save(
      RotaDoctorEntity,
      pool.map((doctor) =>
        manager.create(RotaDoctorEntity, {
          rotaId: savedRota.id,
          doctorId: doctor.id,
          name: doctor.name,
          department: doctor.department,
        }),
      ),
    );

    await manager.save(
      RotaAssignmentEntity,
      rota.schedule.flatMap((day) =>
        day.doctors.map((doctor) =>
          manager.create(RotaAssignmentEntity, {
            rotaId: savedRota.id,
            date: day.date.toISOString().slice(0, 10),
            dayType: day.dayType,
            shiftStart: formatClockTime(doctor.shiftStart),
            shiftEnd: formatClockTime(doctor.shiftEnd),
            durationHours: doctor.durationHours,
            doctorId: doctor.doctorId,
            role: doctor.role ?? 'guardia',
          }),
        ),
      ),
    );

    return manager.findOneOrFail(RotaEntity, {
      where: { id: savedRota.id },
      relations: { assignments: true, doctors: true },
    });
  }

  async getByType(year: number, rotaType: string, doctorId?: string, teamId?: number) {
    const rota = await this.rotaRepository.findOne({
      where: { teamId: await this.teamsService.resolveTeamId(teamId), year, rotaType },
      relations: { assignments: true, doctors: true },
    });
    if (!rota) {
      throw new NotFoundException(
        `No se ha encontrado ningún cuadrante ${rotaType} para el periodo ${periodLabel(year)}`,
      );
    }

    return this.responseMapper.toResponse(rota, doctorId);
  }

  async getByYear(year: number, teamId?: number) {
    const rotas = await this.rotaRepository.find({
      where: { teamId: await this.teamsService.resolveTeamId(teamId), year },
      relations: { assignments: true, doctors: true },
      order: { rotaType: 'ASC' },
    });
    if (rotas.length === 0) {
      throw new NotFoundException(`No se ha encontrado ningún cuadrante para el periodo ${periodLabel(year)}`);
    }

    return Promise.all(rotas.map((rota) => this.responseMapper.toResponse(rota)));
  }

  /** Borra los cuadrantes AC y AP del periodo del equipo con sus médicos y asignaciones; los festivos se conservan. */
  async deleteByYear(year: number, teamId?: number): Promise<void> {
    const resolvedTeamId = await this.teamsService.resolveTeamId(teamId);
    await this.dataSource.transaction(async (manager) => {
      const rotas = await manager.find(RotaEntity, { where: { teamId: resolvedTeamId, year } });
      if (rotas.length === 0) {
        throw new NotFoundException(`No se ha encontrado ningún cuadrante para el periodo ${periodLabel(year)}`);
      }
      for (const rota of rotas) {
        await deleteRotaWithChildren(manager, rota.id);
      }
    });
  }

  async replaceDoctor(year: number, rotaType: string, request: ReplaceDoctorDto, teamId?: number) {
    this.assertInPeriod(year, request.date);
    const resolvedTeamId = await this.teamsService.resolveTeamId(teamId);
    const oldRotaType = request.old_rota_type ?? rotaType;
    const crossGroup = oldRotaType !== rotaType;
    return this.dataSource.transaction(async (manager) => {
      const rotaRepository = manager.getRepository(RotaEntity);
      const assignmentRepository = manager.getRepository(RotaAssignmentEntity);

      const rota = await this.findRotaForEdit(rotaRepository, resolvedTeamId, year, rotaType);
      this.assertInPool(rota, request.new_doctor_id);
      await this.assertNotOnVacation(resolvedTeamId, request.new_doctor_id, request.date);

      const oldRota = crossGroup
        ? await this.findRotaForEdit(rotaRepository, resolvedTeamId, year, oldRotaType)
        : rota;

      const assignment = await assignmentRepository.findOne({
        where: {
          rotaId: oldRota.id,
          date: request.date,
          doctorId: request.old_doctor_id,
        },
      });
      if (!assignment) {
        throw new NotFoundException(
          `El profesional ${request.old_doctor_id} no está asignado el ${request.date}.`,
        );
      }

      const hasConflict = rota.assignments.some(
        (candidate) =>
          candidate.date === request.date &&
          candidate.doctorId === request.new_doctor_id &&
          candidate.id !== assignment.id,
      );
      if (hasConflict) {
        throw new BadRequestException(
          `El profesional ${request.new_doctor_id} ya tiene una asignación el ${request.date}.`,
        );
      }

      if (!crossGroup) {
        assignment.doctorId = request.new_doctor_id;
        await assignmentRepository.save(assignment);
      } else {
        // Entre grupos sólo se cambia el refuerzo, que es común a AC y AP: la fila sale
        // del cuadrante del médico saliente y entra en el del entrante con el mismo horario.
        if (assignment.role !== 'refuerzo') {
          const guardia =
            assignment.role === 'guardia_ac' ? 'cubre la guardia AC' : `hace la guardia ${oldRotaType}`;
          const oldName =
            (oldRota.pool as DoctorInput[]).find((doctor) => doctor.id === request.old_doctor_id)?.name ??
            request.old_doctor_id;
          throw new BadRequestException(
            `Sólo se puede sustituir un refuerzo de otro grupo; ${oldName} ${guardia} el ${request.date}.`,
          );
        }
        await assignmentRepository.remove(assignment);
        await assignmentRepository.save(
          this.newRefuerzo(assignmentRepository, rota.id, request.date, assignment.dayType, request.new_doctor_id, assignment),
        );
      }

      return this.refreshedResponse(rotaRepository, rota.id);
    });
  }

  async addDoctor(year: number, rotaType: string, request: AddDoctorDto, teamId?: number) {
    this.assertInPeriod(year, request.date);
    const resolvedTeamId = await this.teamsService.resolveTeamId(teamId);
    const shiftConfig = await this.teamsService.shiftConfigOf(resolvedTeamId);
    const day = await this.classifiedDay(request.date);
    return this.dataSource.transaction(async (manager) => {
      const rotaRepository = manager.getRepository(RotaEntity);
      const assignmentRepository = manager.getRepository(RotaAssignmentEntity);

      const rota = await this.findRotaForEdit(rotaRepository, resolvedTeamId, year, rotaType);
      this.assertInPool(rota, request.doctor_id);
      await this.assertNotOnVacation(resolvedTeamId, request.doctor_id, request.date);

      const dayAssignments = rota.assignments.filter((candidate) => candidate.date === request.date);
      const otherAssignments = await this.otherRotaDayAssignments(manager, resolvedTeamId, year, rotaType, request.date);
      const dayType =
        dayAssignments[0]?.dayType ?? this.dayTypeWithoutOwnRows(rotaType, day, shiftConfig, otherAssignments);
      if (dayType === undefined) {
        throw new NotFoundException(
          `No hay ninguna guardia el ${request.date} a la que añadir un profesional.`,
        );
      }
      if (dayAssignments.some((candidate) => candidate.doctorId === request.doctor_id)) {
        throw new BadRequestException(
          `El profesional ${request.doctor_id} ya tiene una asignación el ${request.date}.`,
        );
      }

      // Tanto en AC como en AP se añade un refuerzo: las plazas del día son comunes a los dos.
      const covered = [...dayAssignments, ...otherAssignments]
        .filter((candidate) => candidate.role === 'refuerzo')
        .map(({ shiftStart, shiftEnd }) => ({
          shiftStart: formatClockTime(shiftStart),
          shiftEnd: formatClockTime(shiftEnd),
        }));
      const refuerzoShift = refuerzoShiftToAdd(day, shiftConfig, covered);
      await assignmentRepository.save(
        this.newRefuerzo(assignmentRepository, rota.id, request.date, dayType, request.doctor_id, refuerzoShift),
      );

      return this.refreshedResponse(rotaRepository, rota.id);
    });
  }

  /** Asignaciones de ese día en el cuadrante del otro grupo del equipo (ninguna si no existe). */
  private async otherRotaDayAssignments(
    manager: EntityManager,
    teamId: number,
    year: number,
    rotaType: string,
    date: string,
  ): Promise<RotaAssignmentEntity[]> {
    const otherRota = await manager.findOne(RotaEntity, {
      where: { teamId, year, rotaType: rotaType === 'AC' ? 'AP' : 'AC' },
    });
    return otherRota ? manager.find(RotaAssignmentEntity, { where: { rotaId: otherRota.id, date } }) : [];
  }

  /**
   * Tipo de día de una fecha sin filas en el cuadrante del grupo, si aun así admite un
   * refuerzo: la guardia AC está en el cuadrante AP (la cubre un AP) o el grupo no tiene
   * guardias configuradas ese día. `undefined` si la guardia está configurada y sin cubrir.
   */
  private dayTypeWithoutOwnRows(
    rotaType: string,
    day: DayInfo,
    shiftConfig: ShiftConfig,
    otherAssignments: RotaAssignmentEntity[],
  ): string | undefined {
    const cover = otherAssignments.find((candidate) => candidate.role === 'guardia_ac');
    if (rotaType === 'AC' && cover) {
      return cover.dayType;
    }
    const { ac, ap } = dayShifts(day, shiftConfig);
    return (rotaType === 'AC' ? ac : ap).length === 0 ? day.dayType : undefined;
  }

  private async findRotaForEdit(
    rotaRepository: Repository<RotaEntity>,
    teamId: number,
    year: number,
    rotaType: string,
  ) {
    const rota = await rotaRepository.findOne({
      where: { teamId, year, rotaType },
      relations: { assignments: true, doctors: true },
    });
    if (!rota) {
      throw new NotFoundException(
        `No se ha encontrado ningún cuadrante ${rotaType} para el periodo ${periodLabel(year)}`,
      );
    }
    return rota;
  }

  private assertInPeriod(year: number, date: string): void {
    if (!isInPeriod(date, year)) {
      throw new BadRequestException(
        `La fecha ${date} está fuera del periodo del cuadrante (${periodLabel(year)}).`,
      );
    }
  }

  private assertInPool(rota: RotaEntity, doctorId: string): void {
    if (!(rota.pool as DoctorInput[]).some((doctor) => doctor.id === doctorId)) {
      throw new BadRequestException(`El profesional ${doctorId} no pertenece al grupo original.`);
    }
  }

  /** Un médico que ya no está en la lista del equipo no tiene vacaciones que comprobar. */
  private async assertNotOnVacation(teamId: number, doctorId: string, date: string): Promise<void> {
    const doctor = (await this.teamsService.doctorsOf(teamId)).find((candidate) => candidate.id === doctorId);
    if (doctor?.vacations?.some(({ start, end }) => start <= date && date <= end)) {
      throw new BadRequestException(`El profesional ${doctor.name} está de vacaciones el ${date}.`);
    }
  }

  /**
   * Clasificación de una fecha con los festivos de su año natural (el de enero es el año
   * siguiente al de inicio del periodo). El día anterior al 1 de enero es del año natural
   * anterior, pero siempre es festivo especial.
   */
  private async classifiedDay(date: string): Promise<DayInfo> {
    const year = Number(date.slice(0, 4));
    try {
      return classifyDay(fromIsoDate(date), await this.holidayDates(year));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new BadGatewayException(`No se han podido obtener los festivos de ${year}: ${message}`);
    }
  }

  private newRefuerzo(
    assignmentRepository: Repository<RotaAssignmentEntity>,
    rotaId: number,
    date: string,
    dayType: string,
    doctorId: string,
    shift: ShiftDetails,
  ): RotaAssignmentEntity {
    return assignmentRepository.create({
      rotaId,
      date,
      dayType,
      shiftStart: shift.shiftStart,
      shiftEnd: shift.shiftEnd,
      durationHours: shift.durationHours,
      doctorId,
      role: 'refuerzo',
    });
  }

  private async refreshedResponse(rotaRepository: Repository<RotaEntity>, rotaId: number) {
    const refreshed = await rotaRepository.findOneOrFail({
      where: { id: rotaId },
      relations: { assignments: true, doctors: true },
    });
    return this.responseMapper.toResponse(refreshed);
  }
}

function toDateSet(holidays: HolidayRecord[]): Set<Date> {
  return new Set(holidays.map((holiday) => fromIsoDate(holiday.date)));
}
