import { Type } from 'class-transformer';
import { IsDefined, IsIn, IsString, Matches, ValidateNested } from 'class-validator';

import { DAY_CATEGORY_LABELS, DayShiftConfig, ShiftConfig, ShiftRange } from '../../scheduling/shift-config';

const HOUR_FORMAT = /^([01]\d|2[0-3]):00$/;

export class ShiftRangeDto implements ShiftRange {
  @IsString({ message: 'La hora de inicio debe ser una hora en punto con formato HH:00.' })
  @Matches(HOUR_FORMAT, { message: 'La hora de inicio debe ser una hora en punto con formato HH:00.' })
  start!: string;

  @IsString({ message: 'La hora de fin debe ser una hora en punto con formato HH:00.' })
  @Matches(HOUR_FORMAT, { message: 'La hora de fin debe ser una hora en punto con formato HH:00.' })
  end!: string;
}

export class DayShiftConfigDto implements DayShiftConfig {
  @IsDefined({ message: 'Falta el horario de la guardia.' })
  @ValidateNested({ message: 'El horario de la guardia debe ser un objeto con inicio y fin.' })
  @Type(() => ShiftRangeDto)
  guardia!: ShiftRangeDto;

  @IsDefined({ message: 'Falta el horario del refuerzo.' })
  @ValidateNested({ message: 'El horario del refuerzo debe ser un objeto con inicio y fin.' })
  @Type(() => ShiftRangeDto)
  refuerzo!: ShiftRangeDto;

  @IsIn([1, 2], { message: 'El número de refuerzos debe ser 1 o 2.' })
  refuerzos!: number;
}

function categoryConfig() {
  return (target: object, property: string): void => {
    const label = DAY_CATEGORY_LABELS[property as keyof ShiftConfig];
    IsDefined({ message: `Falta la configuración de ${label}.` })(target, property);
    ValidateNested({ message: `La configuración de ${label} debe ser un objeto.` })(target, property);
    Type(() => DayShiftConfigDto)(target, property);
  };
}

/** Configuración completa de horarios de un equipo: sustituye a la anterior. */
export class TeamShiftConfigDto implements ShiftConfig {
  @categoryConfig() weekday!: DayShiftConfigDto;
  @categoryConfig() friday!: DayShiftConfigDto;
  @categoryConfig() saturday!: DayShiftConfigDto;
  @categoryConfig() sunday!: DayShiftConfigDto;
  @categoryConfig() holiday!: DayShiftConfigDto;
  @categoryConfig() special_holiday!: DayShiftConfigDto;
}
