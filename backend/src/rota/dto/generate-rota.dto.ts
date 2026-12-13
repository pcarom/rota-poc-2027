import { IsArray, IsInt, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class DoctorInputDto {
  @IsString({ message: 'el identificador del profesional debe ser una cadena de texto' })
  id!: string;

  @IsString({ message: 'el nombre del profesional debe ser una cadena de texto' })
  name!: string;

  @IsString({ message: 'el departamento del profesional debe ser una cadena de texto' })
  department!: string;
}

/** Genera de una vez los cuadrantes AC y AP del periodo que empieza el 1 de febrero de `year`. */
export class GenerateRotaDto {
  @IsInt({ message: 'el año debe ser un número entero' })
  year!: number;

  @IsArray({ message: 'el grupo de profesionales AC debe ser una lista' })
  @ValidateNested({ each: true, message: 'cada profesional del grupo AC debe ser un objeto válido' })
  @Type(() => DoctorInputDto)
  ac_pool!: DoctorInputDto[];

  @IsArray({ message: 'el grupo de profesionales AP debe ser una lista' })
  @ValidateNested({ each: true, message: 'cada profesional del grupo AP debe ser un objeto válido' })
  @Type(() => DoctorInputDto)
  ap_pool!: DoctorInputDto[];

  // Equipo del que son los cuadrantes; si se omite, el equipo principal.
  @IsOptional()
  @IsInt({ message: 'el equipo debe ser un número entero' })
  team_id?: number;
}
