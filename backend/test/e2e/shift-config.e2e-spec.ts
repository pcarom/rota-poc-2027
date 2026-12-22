import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Workbook } from 'exceljs';
import { DataSource } from 'typeorm';

import { DEFAULT_SHIFT_CONFIG, LegacyShiftConfig, ShiftConfig } from '../../src/scheduling/shift-config';
import { AC_POOL_4, AP_POOL_17, HOLIDAY_API_RESPONSE } from '../helpers/fixtures';
import { createTestApp } from '../helpers/test-app';

type Ref = {
  doctor_id: string;
  doctor_name: string;
  role: string;
  duration_hours: number;
  shift_start: string;
  shift_end: string;
};
type Day = { date: string; day_type: string; doctors: Ref[] };
type Rota = { doctors_per_day: number; schedule: Day[]; warnings: string[] };

describe('Varios turnos por papel y día (HTTP)', () => {
  let app: NestFastifyApplication;
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  let teamId: number;

  beforeEach(async () => {
    process.env.DB_TYPE = 'sqljs';
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => HOLIDAY_API_RESPONSE,
      text: async () => JSON.stringify(HOLIDAY_API_RESPONSE),
    } as Response);
    app = await createTestApp();
    teamId = (await app.inject({ method: 'GET', url: '/api/v1/teams' })).json()[0].id;
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    await app.close();
  });

  const EVENING = { start: '15:00', end: '22:00' };
  const MORNING = { start: '10:00', end: '14:00' };
  // Lunes a jueves: dos guardias AC de 6h y 12h, una AP y dos refuerzos distintos.
  // Viernes: sin guardia AC ni refuerzos.
  const customConfig = (): ShiftConfig => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.weekday.ac = [{ start: '08:00', end: '14:00' }, { start: '20:00', end: '08:00' }];
    config.weekday.refuerzos = [MORNING, EVENING];
    config.friday.ac = [];
    config.friday.refuerzos = [];
    return config;
  };
  async function generate(config = customConfig()): Promise<[Rota, Rota]> {
    const put = await app.inject({ method: 'PUT', url: `/api/v1/teams/${teamId}/shift-config`, payload: config });
    expect(put.statusCode).toBe(200);
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/generate',
      payload: { year: 2027, ac_pool: AC_POOL_4, ap_pool: AP_POOL_17 },
    });
    expect(response.statusCode).toBe(201);
    return response.json();
  }
  const dayOf = (rota: Rota, date: string) => rota.schedule.find((day) => day.date === date);
  const withRole = (day: Day | undefined, role: string) => (day?.doctors ?? []).filter((ref) => ref.role === role);
  const free = <T extends { id: string }>(pool: T[], day: Day | undefined, except: string[] = []) =>
    pool.find((doctor) => !except.includes(doctor.id) && !(day?.doctors ?? []).some((ref) => ref.doctor_id === doctor.id))!;
  const add = (rotaType: string, date: string, doctorId: string) =>
    app.inject({ method: 'POST', url: `/api/v1/rota/2027/${rotaType}/add`, payload: { date, doctor_id: doctorId } });
  // Primer día de lunes a jueves cuyos dos refuerzos son de AP.
  const weekdayWithApRefuerzos = (ap: Rota) =>
    ap.schedule.find((day) => day.day_type === 'weekday' && withRole(day, 'refuerzo').length === 2)!;

  it('cada profesional lleva su propio horario y doctors_per_day es el máximo de guardias del grupo en un día', async () => {
    const [ac, ap] = await generate();
    expect([ac.doctors_per_day, ap.doctors_per_day]).toEqual([2, 1]);

    const guardias = withRole(dayOf(ac, '2027-02-02'), 'guardia');
    expect(guardias.map((ref) => [ref.shift_start, ref.shift_end, ref.duration_hours]).sort()).toEqual([
      ['08:00', '14:00', 6],
      ['20:00', '08:00+1', 12],
    ]);
    // El viernes 5 no hay guardia AC ni refuerzos; la guardia AP sigue.
    expect(dayOf(ac, '2027-02-05')).toBeUndefined();
    expect(dayOf(ap, '2027-02-05')!.doctors.map((ref) => ref.role)).toEqual(['guardia']);
  });

  it('añadir toma la primera plaza de refuerzo sin cubrir, contando los refuerzos de los dos grupos', async () => {
    const [ac, ap] = await generate();
    const day = weekdayWithApRefuerzos(ap);
    const morning = withRole(day, 'refuerzo').find((ref) => ref.shift_start === '10:00')!;
    const evening = withRole(day, 'refuerzo').find((ref) => ref.shift_start === '15:00')!;
    const acDay = dayOf(ac, day.date);
    const acDoctor = free(AC_POOL_4, acDay);

    // Con las dos plazas cubiertas, la primera configurada.
    const full = await add('AC', day.date, acDoctor.id);
    expect(full.statusCode).toBe(200);
    expect(withRole(dayOf(full.json(), day.date), 'refuerzo')).toEqual([
      expect.objectContaining({ doctor_id: acDoctor.id, shift_start: '10:00', shift_end: '14:00', duration_hours: 4 }),
    ]);

    // Sin nadie en la de tarde (se borra su fila), la siguiente alta la ocupa.
    await app.get(DataSource).query(
      `DELETE FROM rota_assignments WHERE date = '${day.date}' AND doctor_id = '${evening.doctor_id}'`,
    );
    const extra = free(AP_POOL_17, day, [morning.doctor_id, evening.doctor_id]);
    const partial = await add('AP', day.date, extra.id);
    expect(partial.statusCode).toBe(200);
    expect(withRole(dayOf(partial.json(), day.date), 'refuerzo')).toContainEqual(
      expect.objectContaining({ doctor_id: extra.id, shift_start: '15:00', shift_end: '22:00', duration_hours: 7 }),
    );
  });

  it('en un día sin guardias ni refuerzos configurados se puede añadir, con el refuerzo por defecto', async () => {
    await generate();
    const response = await add('AC', '2027-02-05', AC_POOL_4[0].id);
    expect(response.statusCode).toBe(200);
    expect(dayOf(response.json(), '2027-02-05')).toMatchObject({
      day_type: 'weekday',
      doctors: [{ doctor_id: AC_POOL_4[0].id, role: 'refuerzo', shift_start: '15:00', shift_end: '22:00', duration_hours: 7 }],
    });
  });

  it('con la guardia configurada y sin cubrir, añadir sigue respondiendo 404', async () => {
    const [, ap] = await generate();
    const [guardia] = withRole(dayOf(ap, '2027-02-05'), 'guardia');
    await app.get(DataSource).query(
      `DELETE FROM rota_assignments WHERE date = '2027-02-05' AND doctor_id = '${guardia.doctor_id}'`,
    );
    const response = await add('AP', '2027-02-05', AP_POOL_17[0].id);
    expect(response.statusCode).toBe(404);
    expect(response.json().message).toBe('No hay ninguna guardia el 2027-02-05 a la que añadir un profesional.');
  });

  it('sustituir un refuerzo del otro grupo conserva su horario, aunque la configuración haya cambiado y sin pedir festivos', async () => {
    const [ac, ap] = await generate();
    const day = weekdayWithApRefuerzos(ap);
    const evening = withRole(day, 'refuerzo').find((ref) => ref.shift_start === '15:00')!;
    const acDoctor = free(AC_POOL_4, dayOf(ac, day.date));
    await app.inject({ method: 'PUT', url: `/api/v1/teams/${teamId}/shift-config`, payload: DEFAULT_SHIFT_CONFIG });
    fetchSpy.mockRejectedValue(new Error('sin red'));

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/v1/rota/2027/AC/replace',
      payload: { date: day.date, old_doctor_id: evening.doctor_id, new_doctor_id: acDoctor.id, old_rota_type: 'AP' },
    });
    expect(response.statusCode).toBe(200);
    expect(withRole(dayOf(response.json(), day.date), 'refuerzo')).toEqual([
      expect.objectContaining({ doctor_id: acDoctor.id, shift_start: '15:00', shift_end: '22:00', duration_hours: 7 }),
    ]);
  });

  it('el Excel muestra los horarios y las horas de todas las guardias y refuerzos del día', async () => {
    const [ac, ap] = await generate();
    const day = weekdayWithApRefuerzos(ap);
    const guardias = withRole(dayOf(ac, day.date), 'guardia');
    const refuerzos = withRole(day, 'refuerzo');

    const response = await app.inject({ method: 'GET', url: '/api/v1/rota/2027/export' });
    const workbook = new Workbook();
    await workbook.xlsx.load(response.rawPayload as unknown as Parameters<Workbook['xlsx']['load']>[0]);
    const sheet = workbook.getWorksheet('Cuadrante')!;
    const row = [...Array(sheet.rowCount)]
      .map((_, index) => sheet.getRow(index + 1))
      .find((candidate) => (candidate.getCell(1).value as Date)?.valueOf() === Date.parse(`${day.date}T00:00:00Z`))!;
    const joined = (refs: Ref[]) => refs.map((ref) => `${ref.shift_start}–${ref.shift_end}`).join(', ');

    expect(row.getCell(4).value).toBe(guardias.map((ref) => ref.doctor_name).join(', '));
    expect(row.getCell(5).value).toBe(joined(guardias));
    expect(row.getCell(6).value).toBe(guardias.map((ref) => ref.duration_hours).join(', '));
    expect(row.getCell(9).value).toBe(17); // una sola guardia AP: el número, sin unir
    expect(row.getCell(11).value).toBe(joined(refuerzos));
    expect(row.getCell(12).value).toBe(refuerzos.map((ref) => ref.duration_hours).join(', '));
  });

  it('un equipo guardado con la forma antigua se devuelve y genera con la nueva', async () => {
    const guardia = { start: '09:00', end: '08:00' };
    const day = { guardia, refuerzo: { start: '10:00', end: '22:00' }, refuerzos: 1 };
    const legacy: LegacyShiftConfig = {
      weekday: day,
      friday: day,
      saturday: { ...day, refuerzo: { start: '09:00', end: '15:00' }, refuerzos: 2 },
      sunday: day,
      holiday: day,
      special_holiday: { ...day, refuerzos: 2 },
    };
    await app.get(DataSource).query('UPDATE teams SET shift_config = ? WHERE id = ?', [JSON.stringify(legacy), teamId]);

    const [team] = (await app.inject({ method: 'GET', url: '/api/v1/teams' })).json();
    expect(team.shift_config.saturday).toEqual({
      ac: [guardia],
      ap: [guardia],
      refuerzos: [{ start: '09:00', end: '15:00' }, { start: '09:00', end: '15:00' }],
    });
    expect(team.shift_config.consecutive_holiday.refuerzos).toHaveLength(2);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/generate',
      payload: { year: 2027, ac_pool: AC_POOL_4, ap_pool: AP_POOL_17 },
    });
    expect(response.statusCode).toBe(201);
    const [ac, ap] = response.json();
    const saturday = [...dayOf(ac, '2027-02-06')!.doctors, ...dayOf(ap, '2027-02-06')!.doctors];
    expect(saturday.filter((ref) => ref.role === 'refuerzo').map((ref) => ref.duration_hours)).toEqual([6, 6]);
  });
});
