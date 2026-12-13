import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';

import { RotaType } from '../../scheduling/scheduling.types';

const ISO_DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

/** Periodo de vacaciones, ambos extremos incluidos. Que las fechas existan y su orden se validan en `TeamsService`. */
export class VacationRangeDto {
  @Matches(ISO_DATE_FORMAT, { message: 'la fecha de inicio de las vacaciones debe tener el formato AAAA-MM-DD' })
  start!: string;

  @Matches(ISO_DATE_FORMAT, { message: 'la fecha de fin de las vacaciones debe tener el formato AAAA-MM-DD' })
  end!: string;
}

export class TeamDoctorDto {
  @IsString({ message: 'el identificador del profesional debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'el identificador del profesional no puede estar vacío' })
  id!: string;

  @IsString({ message: 'el nombre del profesional debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'el nombre del profesional no puede estar vacío' })
  name!: string;

  @IsString({ message: 'el departamento del profesional debe ser una cadena de texto' })
  department!: string;

  @IsIn(['AC', 'AP'], { message: 'el grupo del profesional debe ser AC o AP' })
  rota_type!: RotaType;

  @IsOptional()
  @IsArray({ message: 'las vacaciones del profesional deben ser una lista' })
  @ValidateNested({ each: true, message: 'cada periodo de vacaciones debe tener fecha de inicio y de fin' })
  @Type(() => VacationRangeDto)
  vacations?: VacationRangeDto[];
}

/** Lista completa de médicos de un equipo: sustituye a la anterior. */
export class TeamDoctorsDto {
  @IsArray({ message: 'la lista de profesionales debe ser una lista' })
  @ArrayNotEmpty({ message: 'la lista de profesionales no puede estar vacía' })
  @ValidateNested({ each: true, message: 'cada profesional de la lista debe ser un objeto válido' })
  @Type(() => TeamDoctorDto)
  doctors!: TeamDoctorDto[];
}
