import { MigrationInterface, QueryRunner } from 'typeorm';

import { addColumnIfMissing, dropColumnIfExists } from '../migration-helpers';

// Valores por defecto copiados a propósito, sin importar `DEFAULT_SHIFT_CONFIG`: la migración
// congela lo que se aplicó a los equipos existentes aunque los valores por defecto cambien luego.
const DEFAULT_SHIFT_CONFIG_JSON = JSON.stringify({"weekday":{"guardia":{"start":"15:00","end":"08:00"},"refuerzo":{"start":"15:00","end":"22:00"},"refuerzos":1},"friday":{"guardia":{"start":"15:00","end":"09:00"},"refuerzo":{"start":"15:00","end":"22:00"},"refuerzos":1},"saturday":{"guardia":{"start":"09:00","end":"09:00"},"refuerzo":{"start":"10:00","end":"22:00"},"refuerzos":1},"sunday":{"guardia":{"start":"09:00","end":"08:00"},"refuerzo":{"start":"10:00","end":"22:00"},"refuerzos":1},"holiday":{"guardia":{"start":"09:00","end":"08:00"},"refuerzo":{"start":"10:00","end":"22:00"},"refuerzos":1},"special_holiday":{"guardia":{"start":"09:00","end":"08:00"},"refuerzo":{"start":"10:00","end":"22:00"},"refuerzos":2}});

export class TeamShiftConfig0101796000000010 implements MigrationInterface {
  name = 'TeamShiftConfig0101796000000010';

  // Cada equipo configura sus horarios y su dotación de refuerzos desde 2027. Los equipos
  // existentes arrancan con el régimen de 2027 que ya estaba en vigor, para que regenerar
  // no cambie nada hasta que alguien lo edite.
  public async up(queryRunner: QueryRunner): Promise<void> {
    await addColumnIfMissing(queryRunner, 'teams', 'shift_config', 'JSON NULL');
    await queryRunner.query(`UPDATE teams SET shift_config = ? WHERE shift_config IS NULL`, [DEFAULT_SHIFT_CONFIG_JSON]);
    await queryRunner.query(`ALTER TABLE teams MODIFY shift_config JSON NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await dropColumnIfExists(queryRunner, 'teams', 'shift_config');
  }
}
