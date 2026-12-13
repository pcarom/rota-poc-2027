import { TypeOrmModuleOptions } from '@nestjs/typeorm';

import { HolidayEntity } from '../rota/entities/holiday.entity';
import { RotaAssignmentEntity } from '../rota/entities/rota-assignment.entity';
import { RotaDoctorEntity } from '../rota/entities/rota-doctor.entity';
import { RotaEntity } from '../rota/entities/rota.entity';
import { TeamEntity } from '../teams/team.entity';
import { InitialSchema0011763395001001 } from './migrations/1763395001001-001-initial-schema';
import { SeparateAcApPools0021763395002002 } from './migrations/1763395002002-002-separate-ac-ap-pools';
import { AcReducedHoursRefuerzo0031763395003003 } from './migrations/1763395003003-003-ac-reduced-hours-refuerzo';
import { HolidaySource0041781177697 } from './migrations/1781177697-004-holiday-source';
import { RemoveAcReducedHoursRefuerzo0051789554577287 } from './migrations/1789554577287-005-remove-ac-reduced-hours-refuerzo';
import { RotaStrategy0061792000000006 } from './migrations/1792000000006-006-rota-strategy';
import { RolesAndSpecialHolidays0071793000000007 } from './migrations/1793000000007-007-roles-and-special-holidays';
import { Teams0081794000000008 } from './migrations/1794000000008-008-teams';
import { RetireBalancedStrategy0091795000000009 } from './migrations/1795000000009-009-retire-balanced-strategy';
import { TeamShiftConfig0101796000000010 } from './migrations/1796000000010-010-team-shift-config';

const entities = [HolidayEntity, RotaEntity, RotaDoctorEntity, RotaAssignmentEntity, TeamEntity];
const migrations = [
  InitialSchema0011763395001001,
  SeparateAcApPools0021763395002002,
  AcReducedHoursRefuerzo0031763395003003,
  HolidaySource0041781177697,
  RemoveAcReducedHoursRefuerzo0051789554577287,
  RotaStrategy0061792000000006,
  RolesAndSpecialHolidays0071793000000007,
  Teams0081794000000008,
  RetireBalancedStrategy0091795000000009,
  TeamShiftConfig0101796000000010,
];

export function createTypeOrmOptions(): TypeOrmModuleOptions {
  const dbType = process.env.DB_TYPE ?? 'mysql';

  if (dbType === 'sqljs') {
    return {
      type: 'sqljs',
      autoSave: false,
      synchronize: true,
      dropSchema: true,
      entities,
      migrations,
    };
  }

  return {
    type: 'mysql',
    url: process.env.DATABASE_URL ?? 'mysql://rota_user:rota_pass@localhost:3306/rota',
    timezone: 'Z',
    dateStrings: ['DATE'],
    synchronize: false,
    entities,
    migrations,
    migrationsTableName: 'migrations',
  };
}
