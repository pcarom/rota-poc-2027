import { Type } from 'class-transformer';
import { IsArray, IsDefined, IsString, Matches, ValidateBy, ValidateNested } from 'class-validator';

import {
  DAY_CATEGORY_LABELS,
  DayShiftConfig,
  MAX_SHIFTS_PER_ROLE,
  ShiftConfig,
  ShiftRange,
} from '../../scheduling/shift-config';

const HOUR_FORMAT = /^([01]\d|2[0-3]):00$/;

const ROLE_PLURALS: Readonly<Record<keyof DayShiftConfig, string>> = {
  ac: 'guardias AC',
  ap: 'guardias AP',
  refuerzos: 'refuerzos',
};

export class ShiftRangeDto implements ShiftRange {
  @IsString({ message: 'La hora de inicio debe ser una hora en punto con formato HH:00.' })
  @Matches(HOUR_FORMAT, { message: 'La hora de inicio debe ser una hora en punto con formato HH:00.' })
  start!: string;

  @IsString({ message: 'La hora de fin debe ser una hora en punto con formato HH:00.' })
  @Matches(HOUR_FORMAT, { message: 'La hora de fin debe ser una hora en punto con formato HH:00.' })
  end!: string;
}

/** Lista de turnos de un papel. */
function shiftList() {
  return (target: object, property: string): void => {
    const plural = ROLE_PLURALS[property as keyof DayShiftConfig];
    const elementMessage = `Cada turno de la lista de ${plural} debe ser un objeto con inicio y fin.`;
    IsArray({ message: `Los turnos de ${plural} deben ser una lista.` })(target, property);
    ValidateNested({ each: true, message: elementMessage })(target, property);
    ValidateBy(
      {
        // `ValidateNested` deja pasar los elementos nulos y las listas vacías.
        name: 'areObjects',
        validator: {
          validate: (value) =>
            !Array.isArray(value) || value.every((element) => element !== null && !Array.isArray(element)),
        },
      },
      { message: elementMessage },
    )(target, property);
    Type(() => ShiftRangeDto)(target, property);
  };
}

export class DayShiftConfigDto implements DayShiftConfig {
  @shiftList() ac!: ShiftRangeDto[];
  @shiftList() ap!: ShiftRangeDto[];
  @shiftList() refuerzos!: ShiftRangeDto[];
}

/**
 * Configuración de un tipo de día. El máximo de turnos se comprueba aquí y no en la lista:
 * así el mensaje cita el tipo de día y llega a la interfaz sin la ruta de la propiedad delante.
 */
function categoryConfig() {
  return (target: object, property: string): void => {
    const label = DAY_CATEGORY_LABELS[property as keyof ShiftConfig];
    const objectMessage = `La configuración de ${label} debe ser un objeto.`;
    IsDefined({ message: `Falta la configuración de ${label}.` })(target, property);
    ValidateNested({ message: objectMessage })(target, property);
    ValidateBy(
      // `ValidateNested` acepta una lista; un valor ausente ya lo rechaza `IsDefined`.
      { name: 'isNotList', validator: { validate: (value) => !Array.isArray(value) } },
      { message: objectMessage },
    )(target, property);
    for (const [role, plural] of Object.entries(ROLE_PLURALS)) {
      ValidateBy(
        {
          name: `max_${role}`,
          validator: { validate: (value) => !(value?.[role]?.length > MAX_SHIFTS_PER_ROLE) },
        },
        { message: `${label}: como máximo ${MAX_SHIFTS_PER_ROLE} ${plural} por día.` },
      )(target, property);
    }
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
  @categoryConfig() consecutive_holiday!: DayShiftConfigDto;
  @categoryConfig() special_holiday!: DayShiftConfigDto;
}
