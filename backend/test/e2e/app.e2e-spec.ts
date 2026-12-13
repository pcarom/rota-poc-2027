import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import {
  AC_POOL_4,
  AP_POOL_17,
  CITY,
  HOLIDAY_API_RESPONSE,
  YEAR_2026,
} from '../helpers/fixtures';
import { createTestApp } from '../helpers/test-app';
import { addDays } from '../../src/common/date.utils';

describe('HTTP contract', () => {
  let app: NestFastifyApplication;
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  beforeEach(async () => {
    process.env.DB_TYPE = 'sqljs';
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => HOLIDAY_API_RESPONSE,
      text: async () => JSON.stringify(HOLIDAY_API_RESPONSE),
    } as Response);
    app = await createTestApp();
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    if (app) {
      await app.close();
    }
  });

  it('returns health and config payloads', async () => {
    const healthResponse = await app.inject({
      method: 'GET',
      url: '/health',
    });
    expect(healthResponse.statusCode).toBe(200);
    expect(healthResponse.json()).toEqual({ status: 'ok' });

    const configResponse = await app.inject({
      method: 'GET',
      url: '/api/v1/config',
    });
    expect(configResponse.statusCode).toBe(200);
    expect(configResponse.json()).toEqual({ city: CITY });
  });

  async function generate(payload: Record<string, unknown> = {}) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/rota/generate',
      payload: { year: YEAR_2026, ac_pool: AC_POOL_4, ap_pool: AP_POOL_17, ...payload },
    });
  }

  type ApiDay = {
    date: string;
    day_type: string;
    duration_hours: number;
    shift_start: string;
    shift_end: string;
    doctors: { doctor_id: string; doctor_name: string; role: string }[];
  };
  const byDate = (schedule: ApiDay[]) => new Map(schedule.map((day) => [day.date, day]));
  const withRole = (day: ApiDay | undefined, role: string) =>
    (day?.doctors ?? []).filter((doctor) => doctor.role === role);
  const hoursOf = (
    body: { stats: { doctors: { doctor_id: string; total_hours: number }[] } },
    doctorId: string,
  ) => body.stats.doctors.find((doctor) => doctor.doctor_id === doctorId)!.total_hours;

  it('genera AC y AP con una sola petición', async () => {
    const response = await generate();
    expect(response.statusCode).toBe(201);

    const [ac, ap] = response.json();
    expect(ac).toMatchObject({ year: YEAR_2026, rota_type: 'AC', city: CITY, doctors_per_day: 1 });
    expect(ap).toMatchObject({ year: YEAR_2026, rota_type: 'AP', city: CITY, doctors_per_day: 1 });
    expect(ac.schedule[0].shift_start).toMatch(/^\d{2}:\d{2}$/);
    expect(ac.schedule[0].shift_end).toMatch(/^\d{2}:\d{2}\+1$/);
    expect(ac.schedule).toHaveLength(365);
    expect(ap.schedule).toHaveLength(365);
    // El periodo 2026-2027 va del 1 de febrero de 2026 al 31 de enero de 2027.
    for (const rota of [ac, ap]) {
      expect(rota.schedule[0].date).toBe('2026-02-01');
      expect(rota.schedule[rota.schedule.length - 1].date).toBe('2027-01-31');
    }
    expect(ac.stats.doctors).toHaveLength(4);
    expect(ap.stats.doctors).toHaveLength(AP_POOL_17.length);
    expect(ac.warnings).toEqual([]);
    // El grupo real de 17 AP supera las 425h/año con la guardia AP corregida (antes
    // usaba por error el horario del refuerzo, 7h/12h); el cuadrante se genera igual,
    // con ese aviso (restricción blanda).
    expect(ap.warnings).toHaveLength(1);
    expect(ap.warnings[0]).toMatch(/demasiado pequeño para AP/);

    const allRotas = await app.inject({ method: 'GET', url: '/api/v1/rota/2026' });
    expect(allRotas.json().map((rota: { rota_type: string }) => rota.rota_type)).toEqual(['AC', 'AP']);
  });

  it('las estadísticas de cada profesional desglosan las horas de guardia y de refuerzo', async () => {
    const [ac, ap] = (await generate()).json();

    for (const rota of [ac, ap]) {
      expect(rota.stats.doctors.length).toBeGreaterThan(0);
      for (const doctor of rota.stats.doctors) {
        expect(typeof doctor.guardia_hours).toBe('number');
        expect(typeof doctor.refuerzo_hours).toBe('number');
        expect(doctor.guardia_hours + doctor.refuerzo_hours).toBe(doctor.total_hours);
      }
    }
  });

  it('cada día devuelve una guardia AC, una guardia AP y sus refuerzos con su papel', async () => {
    const [ac, ap] = (await generate()).json();
    const acDays = byDate(ac.schedule);
    const apDays = byDate(ap.schedule);

    for (const date of acDays.keys()) {
      expect(withRole(acDays.get(date), 'guardia')).toHaveLength(1);
      expect(withRole(apDays.get(date), 'guardia')).toHaveLength(1);
      const refuerzos =
        withRole(acDays.get(date), 'refuerzo').length + withRole(apDays.get(date), 'refuerzo').length;
      expect(refuerzos).toBeGreaterThanOrEqual(1);
      expect(refuerzos).toBeLessThanOrEqual(2);
    }

    // Festivos especiales del periodo (aunque la API simulada no traiga el 24 ni el 31) y el
    // domingo 16-08, segundo festivo tras el sábado 15-08: dos refuerzos.
    for (const date of ['2026-08-16', '2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2027-01-06']) {
      const refuerzos =
        withRole(acDays.get(date), 'refuerzo').length + withRole(apDays.get(date), 'refuerzo').length;
      expect(refuerzos).toBe(2);
      expect(acDays.get(date)?.day_type).toBe('holiday');
    }
    expect(withRole(apDays.get('2026-08-15'), 'refuerzo')).toHaveLength(1);

    // La guardia AP (como la AC): 23h, 09:00 a 08:00+1.
    const holiday = apDays.get('2026-08-16')!;
    expect(holiday.duration_hours).toBe(23);
    expect(holiday.shift_start).toBe('09:00');
    expect(holiday.shift_end).toBe('08:00+1');
  });

  it('el refuerzo de un AC conserva el horario de la guardia AC del día y suma horas AP', async () => {
    const [ac] = (await generate()).json();
    const day = (ac.schedule as ApiDay[]).find((entry) => withRole(entry, 'refuerzo').length > 0)!;
    expect(day).toBeDefined();
    // El horario del día sigue siendo el de la guardia AC.
    expect(day.shift_start).toBe(day.day_type === 'holiday' ? '09:00' : '15:00');

    const refuerzoDoctor = withRole(day, 'refuerzo')[0].doctor_id;
    const stats = ac.stats.doctors.find((doctor: { doctor_id: string }) => doctor.doctor_id === refuerzoDoctor);
    expect(stats.shifts_refuerzo).toBeGreaterThan(0);

    // Las lecturas posteriores devuelven lo mismo.
    const stored = await app.inject({ method: 'GET', url: '/api/v1/rota/2026/AC' });
    expect(stored.json().stats.doctors).toEqual(ac.stats.doctors);
    expect(byDate(stored.json().schedule).get(day.date)).toEqual(day);
  });

  it('returns 400 for an infeasible pool', async () => {
    const response = await generate({ ac_pool: [{ id: 'doc-001', name: 'Dr. Garcia', department: 'Med' }] });
    expect(response.statusCode).toBe(400);
    expect(typeof response.json().message).toBe('string');
    expect(response.json().message).toMatch(/grupo/i);
  });

  it('rechaza un profesional que está en los dos grupos', async () => {
    const response = await generate({ ap_pool: [...AP_POOL_17, AC_POOL_4[0]] });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toBe(
      'Un profesional sólo puede pertenecer a un grupo: doc-001 está en AC y en AP.',
    );
  });

  it('devuelve doctor_order con los mismos profesionales de cada grupo y lo conserva al consultar', async () => {
    const response = await generate();
    expect(response.statusCode).toBe(201);
    const [ac, ap] = response.json() as { doctor_order: string[] }[];

    expect([...ac.doctor_order].sort()).toEqual(AC_POOL_4.map((d) => d.id).sort());
    expect([...ap.doctor_order].sort()).toEqual(AP_POOL_17.map((d) => d.id).sort());

    const stored = await app.inject({ method: 'GET', url: `/api/v1/rota/${YEAR_2026}/AC` });
    expect(stored.json().doctor_order).toEqual(ac.doctor_order);
  });

  it('valida el cuerpo con mensajes en español', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/generate',
      payload: { year: 'x', ac_pool: 'no', ap_pool: 'no' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toEqual([
      'el año debe ser un número entero',
      'el grupo de profesionales AC debe ser una lista',
      'cada profesional del grupo AC debe ser un objeto válido',
      'el grupo de profesionales AP debe ser una lista',
      'cada profesional del grupo AP debe ser un objeto válido',
    ]);
  });

  it('genera el cuadrante con avisos y horas faltantes cuando el pool AC es demasiado grande', async () => {
    const oversizedPool = Array.from({ length: 8 }, (_, index) => ({
      id: `doc-overflow-${index}`,
      name: `Doctor ${index}`,
      department: 'Medicina General',
    }));

    const response = await generate({ ac_pool: oversizedPool });
    expect(response.statusCode).toBe(201);

    const [ac] = response.json();
    expect(ac.schedule).toHaveLength(365);
    expect(ac.warnings[0]).toMatch(/demasiado grande para AC/);
    expect(ac.warnings[0]).toMatch(/faltan \d+h en total/);
    expect(ac.warnings[1]).toMatch(/quedan por debajo de 135h en el mes/);
    for (const doctor of ac.stats.doctors) {
      expect(doctor.hours_vs_target).toBeLessThan(0);
    }

    // El cuadrante queda guardado y las horas faltantes siguen en las estadísticas.
    const stored = await app.inject({ method: 'GET', url: '/api/v1/rota/2026/AC' });
    expect(stored.statusCode).toBe(200);
    expect(stored.json().stats.doctors[0].hours_vs_target).toBeLessThan(0);
  });

  it('supports GET rota queries and doctor filtering', async () => {
    expect((await generate()).statusCode).toBe(201);

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/rota/2026/AC?doctor_id=doc-001',
    });
    expect(response.statusCode).toBe(200);

    expect(response.json().year).toBe(YEAR_2026);
    expect(response.json().rota_type).toBe('AC');
    expect(response.json().schedule.length).toBeGreaterThan(0);
    for (const day of response.json().schedule) {
      expect(day.doctors.map((doctor: { doctor_id: string }) => doctor.doctor_id)).toContain('doc-001');
    }
  });

  it('borra los cuadrantes AC y AP del periodo y conserva los festivos manuales', async () => {
    expect((await generate()).statusCode).toBe(201);
    const manual = await app.inject({
      method: 'POST',
      url: '/api/v1/holidays/2026',
      payload: { date: '2026-03-16', name: 'Festivo Manual' },
    });
    expect(manual.statusCode).toBe(201);

    const response = await app.inject({ method: 'DELETE', url: '/api/v1/rota/2026' });
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');

    for (const url of ['/api/v1/rota/2026', '/api/v1/rota/2026/AC', '/api/v1/rota/2026/AP']) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    }
    const holidays = await app.inject({ method: 'GET', url: '/api/v1/holidays/2026' });
    expect(holidays.json().holidays.map((holiday: { date: string }) => holiday.date)).toContain('2026-03-16');

    // Se puede volver a generar tras el borrado.
    expect((await generate()).statusCode).toBe(201);
  });

  it('devuelve 404 en español al borrar un periodo sin cuadrantes', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/api/v1/rota/2035' });
    expect(response.statusCode).toBe(404);
    expect(response.json().message).toBe('No se ha encontrado ningún cuadrante para el periodo 2035-2036');
  });

  it('sustituir conserva el papel de la asignación', async () => {
    const [ac, ap] = (await generate()).json();

    const acDay = ac.schedule[0];
    const assignedDoctorId = withRole(acDay, 'guardia')[0].doctor_id;
    const replacementDoctor = AC_POOL_4.find(
      (doctor) => !acDay.doctors.some((ref: { doctor_id: string }) => ref.doctor_id === doctor.id),
    )!;

    const replacement = await app.inject({
      method: 'PATCH',
      url: '/api/v1/rota/2026/AC/replace',
      payload: { date: acDay.date, old_doctor_id: assignedDoctorId, new_doctor_id: replacementDoctor.id },
    });
    expect(replacement.statusCode).toBe(200);
    const replacedDay = byDate(replacement.json().schedule).get(acDay.date)!;
    expect(withRole(replacedDay, 'guardia').map((doctor) => doctor.doctor_id)).toEqual([replacementDoctor.id]);

    // En AP, sustituir un refuerzo deja intacta la guardia AP.
    const apDay = (ap.schedule as ApiDay[]).find((day) => day.date === '2026-08-16')!;
    const [guardia] = withRole(apDay, 'guardia');
    const [refuerzo] = withRole(apDay, 'refuerzo');
    const candidate = AP_POOL_17.find(
      (doctor) => !apDay.doctors.some((ref) => ref.doctor_id === doctor.id),
    )!;
    const apReplacement = await app.inject({
      method: 'PATCH',
      url: '/api/v1/rota/2026/AP/replace',
      payload: { date: apDay.date, old_doctor_id: refuerzo.doctor_id, new_doctor_id: candidate.id },
    });
    expect(apReplacement.statusCode).toBe(200);
    const updatedAp = byDate(apReplacement.json().schedule).get(apDay.date)!;
    expect(withRole(updatedAp, 'guardia')).toEqual([guardia]);
    expect(withRole(updatedAp, 'refuerzo').map((doctor) => doctor.doctor_id)).toContain(candidate.id);
    expect(updatedAp.doctors.map((doctor) => doctor.doctor_id)).not.toContain(refuerzo.doctor_id);
  });

  it('sustituye un refuerzo del otro grupo: sale de su cuadrante y entra como refuerzo en el del profesional', async () => {
    const [ac, ap] = (await generate()).json();

    // Un día laborable con refuerzo AP en el que el profesional AC elegido no tiene asignación.
    const apDay = (ap.schedule as ApiDay[]).find(
      (day) => day.day_type === 'weekday' && withRole(day, 'refuerzo').length === 1,
    )!;
    const [apRefuerzo] = withRole(apDay, 'refuerzo');
    const acDay = byDate(ac.schedule).get(apDay.date)!;
    const acDoctor = AC_POOL_4.find(
      (doctor) => !acDay.doctors.some((ref: { doctor_id: string }) => ref.doctor_id === doctor.id),
    )!;

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/v1/rota/2026/AC/replace',
      payload: {
        date: apDay.date,
        old_doctor_id: apRefuerzo.doctor_id,
        new_doctor_id: acDoctor.id,
        old_rota_type: 'AP',
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().rota_type).toBe('AC');
    const updatedAc = byDate(response.json().schedule).get(apDay.date)!;
    expect(withRole(updatedAc, 'refuerzo')).toContainEqual(
      expect.objectContaining({ doctor_id: acDoctor.id }),
    );

    const storedAp = (await app.inject({ method: 'GET', url: '/api/v1/rota/2026/AP' })).json();
    const updatedAp = byDate(storedAp.schedule).get(apDay.date)!;
    expect(updatedAp.doctors.map((doctor: { doctor_id: string }) => doctor.doctor_id)).not.toContain(
      apRefuerzo.doctor_id,
    );
    expect(withRole(updatedAp, 'guardia')).toEqual(withRole(apDay, 'guardia'));

    // La guardia del otro grupo no se puede sustituir.
    const [apGuardia] = withRole(apDay, 'guardia');
    const otherAcDoctor = AC_POOL_4.find(
      (doctor) => doctor.id !== acDoctor.id && !acDay.doctors.some((ref: { doctor_id: string }) => ref.doctor_id === doctor.id),
    )!;
    const guardiaAttempt = await app.inject({
      method: 'PATCH',
      url: '/api/v1/rota/2026/AC/replace',
      payload: {
        date: apDay.date,
        old_doctor_id: apGuardia.doctor_id,
        new_doctor_id: otherAcDoctor.id,
        old_rota_type: 'AP',
      },
    });
    expect(guardiaAttempt.statusCode).toBe(400);
    expect(guardiaAttempt.json().message).toMatch(/sólo se puede sustituir un refuerzo/i);

    const invalidType = await app.inject({
      method: 'PATCH',
      url: '/api/v1/rota/2026/AC/replace',
      payload: { date: apDay.date, old_doctor_id: 'x', new_doctor_id: 'y', old_rota_type: 'ZZ' },
    });
    expect(invalidType.statusCode).toBe(400);
    expect(invalidType.json().message).toEqual(['el grupo del profesional saliente debe ser AC o AP']);
  });

  it('supports adding a doctor to an existing day', async () => {
    const [ac, ap] = (await generate()).json();

    const targetDay = (ac.schedule as ApiDay[]).find((day) => day.doctors.length === 1)!;
    const assignedDoctorId = targetDay.doctors[0].doctor_id;
    const extraDoctor = AC_POOL_4.find((doctor) => doctor.id !== assignedDoctorId);
    expect(extraDoctor).toBeDefined();

    const hoursBefore = hoursOf(ac, extraDoctor!.id);

    const addition = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/2026/AC/add',
      payload: { date: targetDay.date, doctor_id: extraDoctor!.id },
    });
    expect(addition.statusCode).toBe(200);

    // En AC también se añade un refuerzo, con el horario AP del día (7h L-S, 12h festivo).
    const updatedDay = byDate(addition.json().schedule).get(targetDay.date)!;
    expect(updatedDay.doctors).toHaveLength(2);
    expect(updatedDay.doctors[0].doctor_id).toBe(assignedDoctorId);
    expect(updatedDay.doctors[1]).toMatchObject({ doctor_id: extraDoctor!.id, role: 'refuerzo' });
    expect(hoursOf(addition.json(), extraDoctor!.id)).toBe(hoursBefore + (targetDay.day_type === 'holiday' ? 12 : 7));

    // En AP se añade un refuerzo.
    const apDay = ap.schedule[10] as ApiDay;
    const apExtra = AP_POOL_17.find((doctor) => !apDay.doctors.some((ref) => ref.doctor_id === doctor.id))!;
    const apAddition = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/2026/AP/add',
      payload: { date: apDay.date, doctor_id: apExtra.id },
    });
    expect(apAddition.statusCode).toBe(200);
    expect(byDate(apAddition.json().schedule).get(apDay.date)!.doctors).toContainEqual(
      expect.objectContaining({ doctor_id: apExtra.id, role: 'refuerzo' }),
    );

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/2026/AC/add',
      payload: { date: targetDay.date, doctor_id: extraDoctor!.id },
    });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.json().message).toMatch(/ya tiene una asignación/i);

    const outsider = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/2026/AC/add',
      payload: { date: targetDay.date, doctor_id: 'doc-fuera-del-grupo' },
    });
    expect(outsider.statusCode).toBe(400);
    expect(outsider.json().message).toMatch(/no pertenece al grupo/i);

    const missingRota = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/2035/AC/add',
      payload: { date: '2035-02-01', doctor_id: extraDoctor!.id },
    });
    expect(missingRota.statusCode).toBe(404);

    const invalidBody = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/2026/AC/add',
      payload: { date: 'x' },
    });
    expect(invalidBody.statusCode).toBe(400);
    expect(invalidBody.json().message).toEqual([
      'la fecha debe ser una fecha válida con formato AAAA-MM-DD',
      'el identificador del profesional debe ser una cadena de texto',
    ]);
  });

  it('responde 502 en español, no 500, si no puede obtener los festivos para el horario del refuerzo', async () => {
    fetchSpy.mockRejectedValue(new Error('sin red'));

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/rota/2035/AC/add',
      payload: { date: '2035-02-02', doctor_id: 'doc-1' },
    });

    expect(response.statusCode).toBe(502);
    expect(response.json().message).toBe('No se han podido obtener los festivos de 2035: sin red');
  });

  it('el 1 de enero va tras el 31 de diciembre festivo especial del mismo periodo: dos refuerzos', async () => {
    const [ac, ap] = (await generate()).json();
    const refuerzos =
      withRole(byDate(ac.schedule).get('2027-01-01'), 'refuerzo').length +
      withRole(byDate(ap.schedule).get('2027-01-01'), 'refuerzo').length;
    expect(refuerzos).toBe(2);
  });

  describe('festivos del periodo', () => {
    const requestedYears = () =>
      fetchSpy.mock.calls.map(([url]) => String(url).match(/PublicHolidays\/(\d{4})\//)?.[1]);

    it('la generación carga los festivos de los dos años naturales del periodo', async () => {
      expect((await generate()).statusCode).toBe(201);
      expect(requestedYears()).toEqual(expect.arrayContaining(['2026', '2027']));

      // Ya está en caché: consultarlo no vuelve a llamar a la API externa.
      const fetchesBefore = fetchSpy.mock.calls.length;
      const nextYear = await app.inject({ method: 'GET', url: '/api/v1/holidays/2027' });
      expect(nextYear.statusCode).toBe(200);
      expect(nextYear.json().holidays.map((holiday: { date: string }) => holiday.date)).toContain('2027-01-06');
      expect(fetchSpy.mock.calls.length).toBe(fetchesBefore);
    });

    it('responde 502 en español citando el periodo si no puede obtener sus festivos al generar', async () => {
      fetchSpy.mockRejectedValue(new Error('sin red'));

      const response = await generate();

      expect(response.statusCode).toBe(502);
      expect(response.json().message).toBe('No se han podido obtener los festivos del periodo 2026-2027: sin red');
    });

    it('GET /rota/:year asegura los festivos de Y e Y+1 aunque no haya cuadrante', async () => {
      const response = await app.inject({ method: 'GET', url: '/api/v1/rota/2030' });
      expect(response.statusCode).toBe(404);
      expect(response.json().message).toBe('No se ha encontrado ningún cuadrante para el periodo 2030-2031');
      expect(requestedYears()).toEqual(expect.arrayContaining(['2030', '2031']));

      const byType = await app.inject({ method: 'GET', url: '/api/v1/rota/2032/AC' });
      expect(byType.statusCode).toBe(404);
      expect(byType.json().message).toBe('No se ha encontrado ningún cuadrante AC para el periodo 2032-2033');
      expect(requestedYears()).toEqual(expect.arrayContaining(['2032', '2033']));
    });
  });

  describe('fechas de añadir y sustituir', () => {
    it('rechaza con 400 una fecha fuera del periodo del cuadrante', async () => {
      const [ac] = (await generate()).json();
      const [guardia] = withRole(ac.schedule[0], 'guardia');
      const other = AC_POOL_4.find((doctor) => doctor.id !== guardia.doctor_id)!;

      for (const date of ['2026-01-31', '2027-02-01']) {
        const message = `La fecha ${date} está fuera del periodo del cuadrante (2026-2027).`;
        const addition = await app.inject({
          method: 'POST',
          url: '/api/v1/rota/2026/AC/add',
          payload: { date, doctor_id: other.id },
        });
        expect(addition.statusCode).toBe(400);
        expect(addition.json().message).toBe(message);

        const replacement = await app.inject({
          method: 'PATCH',
          url: '/api/v1/rota/2026/AC/replace',
          payload: { date, old_doctor_id: guardia.doctor_id, new_doctor_id: other.id },
        });
        expect(replacement.statusCode).toBe(400);
        expect(replacement.json().message).toBe(message);
      }
    });

    it('acepta una fecha de enero de Y+1 y usa los festivos de Y+1 para el horario del refuerzo', async () => {
      const [, ap] = (await generate()).json();
      // Martes 12 de enero de 2027, marcado como festivo (del año natural 2027) tras generar.
      const date = '2027-01-12';
      const marked = await app.inject({
        method: 'POST',
        url: '/api/v1/holidays/2027',
        payload: { date, name: 'Festivo Manual' },
      });
      expect(marked.statusCode).toBe(201);

      const apDay = byDate(ap.schedule).get(date)!;
      const extra = AP_POOL_17.find((doctor) => !apDay.doctors.some((ref) => ref.doctor_id === doctor.id))!;
      const addition = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/2026/AP/add',
        payload: { date, doctor_id: extra.id },
      });
      expect(addition.statusCode).toBe(200);
      expect(byDate(addition.json().schedule).get(date)!.doctors).toContainEqual(
        expect.objectContaining({ doctor_id: extra.id, role: 'refuerzo', duration_hours: 12, shift_start: '10:00' }),
      );

      const [guardia] = withRole(apDay, 'guardia');
      const substitute = AP_POOL_17.find(
        (doctor) => doctor.id !== extra.id && !apDay.doctors.some((ref) => ref.doctor_id === doctor.id),
      )!;
      const replacement = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rota/2026/AP/replace',
        payload: { date, old_doctor_id: guardia.doctor_id, new_doctor_id: substitute.id },
      });
      expect(replacement.statusCode).toBe(200);
      expect(withRole(byDate(replacement.json().schedule).get(date), 'guardia').map((ref) => ref.doctor_id)).toEqual([
        substitute.id,
      ]);
    });
  });

  it('la guardia AP es de 17h laborable y 18h sábado, igual que la AC', async () => {
    const [, ap] = (await generate()).json();

    const weekday = (ap.schedule as ApiDay[]).find((day) => day.day_type === 'weekday')!;
    expect(weekday.duration_hours).toBe(17);
    expect(weekday.shift_start).toBe('15:00');
    expect(weekday.shift_end).toBe('08:00+1');

    const saturday = (ap.schedule as ApiDay[]).find((day) => day.day_type === 'saturday')!;
    expect(saturday.duration_hours).toBe(18);
    expect(saturday.shift_start).toBe('15:00');
    expect(saturday.shift_end).toBe('09:00+1');
  });

  describe('horarios desde el periodo 2027-2028: guardia única AC/AP y refuerzos propios', () => {
    it('un sábado del periodo 2027-2028 tiene guardias AC y AP de 24h y un refuerzo', async () => {
      const [ac, ap] = (await generate({ year: 2027 })).json();
      // 2027-02-06 es sábado.
      const acDay = byDate(ac.schedule).get('2027-02-06')!;
      const apDay = byDate(ap.schedule).get('2027-02-06')!;

      expect(acDay).toMatchObject({ duration_hours: 24, shift_start: '09:00', shift_end: '09:00+1' });
      expect(apDay).toMatchObject({ duration_hours: 24, shift_start: '09:00', shift_end: '09:00+1' });

      const refuerzos = withRole(acDay, 'refuerzo').length + withRole(apDay, 'refuerzo').length;
      expect(refuerzos).toBe(1);
    });

    it('un refuerzo añadido a mano en AP suma 7h un viernes y 12h un sábado', async () => {
      const [, ap] = (await generate({ year: 2027 })).json();
      const apDays = byDate(ap.schedule);

      // 2027-02-05 es viernes (guardia AP de 18h desde 2027; el refuerzo sigue en 7h).
      const friday = apDays.get('2027-02-05')!;
      const fridayExtra = AP_POOL_17.find(
        (doctor) => !friday.doctors.some((ref) => ref.doctor_id === doctor.id),
      )!;
      const fridayHoursBefore = hoursOf(ap, fridayExtra.id);
      const fridayAddition = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/2027/AP/add',
        payload: { date: friday.date, doctor_id: fridayExtra.id },
      });
      expect(fridayAddition.statusCode).toBe(200);
      expect(hoursOf(fridayAddition.json(), fridayExtra.id)).toBe(fridayHoursBefore + 7);

      // 2027-02-06 es sábado (guardia AP de 24h desde 2027; el refuerzo sigue en 12h).
      // Profesional distinto del de arriba, para que su «antes» no arrastre el refuerzo del viernes.
      const saturday = apDays.get('2027-02-06')!;
      const saturdayExtra = AP_POOL_17.find(
        (doctor) => doctor.id !== fridayExtra.id && !saturday.doctors.some((ref) => ref.doctor_id === doctor.id),
      )!;
      const saturdayHoursBefore = hoursOf(ap, saturdayExtra.id);
      const saturdayAddition = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/2027/AP/add',
        payload: { date: saturday.date, doctor_id: saturdayExtra.id },
      });
      expect(saturdayAddition.statusCode).toBe(200);
      expect(hoursOf(saturdayAddition.json(), saturdayExtra.id)).toBe(saturdayHoursBefore + 12);
    });
  });

  describe('continuidad con el periodo anterior', () => {
    it('el periodo siguiente recibe el mismo grupo en el mismo orden y sigue las ruedas desde el 31 de enero', async () => {
      const [firstAc, firstAp] = (await generate({ year: YEAR_2026 - 1 })).json();
      const [ac, ap] = (await generate()).json();

      expect(ac.doctor_order).toEqual(firstAc.doctor_order);
      expect(ap.doctor_order).toEqual(firstAp.doctor_order);

      const lastGuardia = withRole(byDate(firstAc.schedule).get(`${YEAR_2026}-01-31`), 'guardia')[0].doctor_id;
      const order: string[] = firstAc.doctor_order;
      const expected = order[(order.indexOf(lastGuardia) + 1) % order.length];
      expect(withRole(byDate(ac.schedule).get('2026-02-01'), 'guardia').map((doctor) => doctor.doctor_id)).toEqual([
        expected,
      ]);

      for (const [previous, current] of [[firstAc, ac], [firstAp, ap]]) {
        const worked = (byDate(previous.schedule).get(`${YEAR_2026}-01-31`)?.doctors ?? []).map(
          (doctor) => doctor.doctor_id,
        );
        // Quien trabajó el 31 de enero (último día del periodo anterior) descansa el 1 de febrero.
        expect(worked.length).toBeGreaterThan(0);
        const working = (byDate(current.schedule).get('2026-02-01')?.doctors ?? []).map((doctor) => doctor.doctor_id);
        expect(working.filter((doctorId) => worked.includes(doctorId))).toEqual([]);
      }
    });

    it('si cambia el grupo, se asigna en el orden recibido aunque los que siguen vengan de otro orden', async () => {
      await generate({ year: YEAR_2026 - 1 });
      const newcomer = { id: 'doc-099', name: 'Dr. Nuevo', department: 'Medicina General' };
      const [ac] = (await generate({ ac_pool: [newcomer, ...AC_POOL_4.slice(1)] })).json();

      expect(ac.doctor_order).toEqual(['doc-099', ...AC_POOL_4.slice(1).map((doctor) => doctor.id)]);
    });
  });

  describe('método de asignación', () => {
    it('genera con single-wheel y lo devuelve en la respuesta y en las lecturas posteriores', async () => {
      const generation = await generate();
      expect(generation.statusCode).toBe(201);
      expect(generation.json().map((rota: { strategy: string }) => rota.strategy)).toEqual([
        'single-wheel',
        'single-wheel',
      ]);

      const byType = await app.inject({ method: 'GET', url: `/api/v1/rota/${YEAR_2026}/AC` });
      expect(byType.json().strategy).toBe('single-wheel');

      const byYear = await app.inject({ method: 'GET', url: `/api/v1/rota/${YEAR_2026}` });
      expect(byYear.json().map((rota: { strategy: string }) => rota.strategy)).toEqual([
        'single-wheel',
        'single-wheel',
      ]);
    });

    it.each(['wheels', 'balanced', 'x', null])(
      'ignora un strategy enviado (%s) y genera con single-wheel',
      async (strategy) => {
        const generation = await generate({ strategy });
        expect(generation.statusCode).toBe(201);
        expect(generation.json().map((rota: { strategy: string }) => rota.strategy)).toEqual([
          'single-wheel',
          'single-wheel',
        ]);

        const byType = await app.inject({ method: 'GET', url: `/api/v1/rota/${YEAR_2026}/AP` });
        expect(byType.json().strategy).toBe('single-wheel');
      },
    );

    it.each(['wheels', 'balanced'])(
      'un cuadrante antiguo guardado con %s se sigue leyendo con ese método',
      async (retired) => {
        await generate();
        await app
          .get(DataSource)
          .query(`UPDATE rotas SET strategy = '${retired}' WHERE rota_type = 'AC'`);

        const byType = await app.inject({ method: 'GET', url: `/api/v1/rota/${YEAR_2026}/AC` });
        expect(byType.statusCode).toBe(200);
        expect(byType.json().strategy).toBe(retired);

        const byYear = await app.inject({ method: 'GET', url: `/api/v1/rota/${YEAR_2026}` });
        expect(byYear.json().map((rota: { strategy: string }) => rota.strategy)).toEqual([retired, 'single-wheel']);
      },
    );
  });

  describe('vacaciones de los profesionales', () => {
    const [acAway] = AC_POOL_4;
    const [apAway] = AP_POOL_17;
    const datesFrom = (startIso: string, count: number) =>
      Array.from({ length: count }, (_, i) => addDays(startIso, i));
    const acAwayDates = datesFrom('2026-08-03', 7);
    const apAwayDates = datesFrom('2026-03-02', 7);

    async function saveTeamWithVacations() {
      const [team] = (await app.inject({ method: 'GET', url: '/api/v1/teams' })).json();
      const doctors = [
        ...AC_POOL_4.map((doctor) => ({
          ...doctor,
          rota_type: 'AC',
          vacations: doctor.id === acAway.id ? [{ start: acAwayDates[0], end: acAwayDates[6] }] : [],
        })),
        ...AP_POOL_17.map((doctor) => ({
          ...doctor,
          rota_type: 'AP',
          vacations: doctor.id === apAway.id ? [{ start: apAwayDates[0], end: apAwayDates[6] }] : [],
        })),
      ];
      const response = await app.inject({ method: 'PUT', url: `/api/v1/teams/${team.id}/doctors`, payload: { doctors } });
      expect(response.statusCode).toBe(200);
    }

    it('al generar, nadie tiene guardias ni refuerzos en sus días de vacaciones', async () => {
      await saveTeamWithVacations();
      const response = await generate();
      expect(response.statusCode).toBe(201);
      const [ac, ap] = response.json();

      const datesOf = (schedule: ApiDay[], doctorId: string) =>
        schedule.filter((day) => day.doctors.some((ref) => ref.doctor_id === doctorId)).map((day) => day.date);
      expect(datesOf([...ac.schedule, ...ap.schedule], acAway.id).filter((date) => acAwayDates.includes(date))).toEqual([]);
      expect(datesOf([...ac.schedule, ...ap.schedule], apAway.id).filter((date) => apAwayDates.includes(date))).toEqual([]);
      // Cada día sigue teniendo su guardia AC: la hace un AC o, si le tocaba al que está de
      // vacaciones, la cubre un AP desde el cuadrante AP.
      const covered = acAwayDates.filter((date) => withRole(byDate(ap.schedule).get(date), 'guardia_ac').length > 0);
      expect(covered.length).toBeGreaterThan(0);
      for (const date of acAwayDates) {
        const acGuardias = withRole(byDate(ac.schedule).get(date), 'guardia').length;
        expect(acGuardias + withRole(byDate(ap.schedule).get(date), 'guardia_ac').length).toBe(1);
      }
    });

    it('la guardia AC cubierta por AP: cuenta en las estadísticas del AP, admite un refuerzo AC y se sustituye por otro AP, no por un AC', async () => {
      await saveTeamWithVacations();
      const [ac, ap] = (await generate()).json();
      const date = acAwayDates.find((candidate) => withRole(byDate(ap.schedule).get(candidate), 'guardia_ac').length > 0)!;
      const apDay = byDate(ap.schedule).get(date)!;
      const [cover] = withRole(apDay, 'guardia_ac');

      expect(withRole(byDate(ac.schedule).get(date), 'guardia')).toEqual([]);
      expect(cover).toMatchObject({ duration_hours: apDay.duration_hours, shift_start: apDay.shift_start, shift_end: apDay.shift_end });
      const coverHours = (ap.schedule as ApiDay[])
        .flatMap((day) => day.doctors.filter((ref) => ref.doctor_id === cover.doctor_id && ref.role !== 'refuerzo'))
        .reduce((sum, ref) => sum + (ref as unknown as { duration_hours: number }).duration_hours, 0);
      const coverStats = ap.stats.doctors.find((doctor: { doctor_id: string }) => doctor.doctor_id === cover.doctor_id);
      expect(coverStats.guardia_hours).toBe(coverHours);

      // El cuadrante AC no tiene guardia ese día, pero sí se le puede añadir un refuerzo AC.
      const acExtra = AC_POOL_4.find(
        (doctor) => doctor.id !== acAway.id && !withRole(byDate(ac.schedule).get(date), 'refuerzo').some((ref) => ref.doctor_id === doctor.id),
      )!;
      const addition = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/2026/AC/add',
        payload: { date, doctor_id: acExtra.id },
      });
      expect(addition.statusCode).toBe(200);
      expect(byDate(addition.json().schedule).get(date)!.doctors).toContainEqual(
        expect.objectContaining({ doctor_id: acExtra.id, role: 'refuerzo', duration_hours: 7 }),
      );

      // Sustituir la cobertura por otro AP conserva el papel.
      const otherAp = AP_POOL_17.find(
        (doctor) => doctor.id !== apAway.id && !apDay.doctors.some((ref) => ref.doctor_id === doctor.id),
      )!;
      const replacement = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rota/2026/AP/replace',
        payload: { date, old_doctor_id: cover.doctor_id, new_doctor_id: otherAp.id },
      });
      expect(replacement.statusCode).toBe(200);
      expect(withRole(byDate(replacement.json().schedule).get(date), 'guardia_ac').map((ref) => ref.doctor_id)).toEqual([
        otherAp.id,
      ]);

      // Por un AC no: entre grupos sólo se sustituyen refuerzos.
      const otherAc = AC_POOL_4.find(
        (doctor) =>
          doctor.id !== acAway.id &&
          !byDate(addition.json().schedule).get(date)!.doctors.some((ref) => ref.doctor_id === doctor.id),
      )!;
      const crossGroup = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rota/2026/AC/replace',
        payload: { date, old_doctor_id: otherAp.id, new_doctor_id: otherAc.id, old_rota_type: 'AP' },
      });
      expect(crossGroup.statusCode).toBe(400);
      expect(crossGroup.json().message).toBe(
        `Sólo se puede sustituir un refuerzo de otro grupo; ${otherAp.name} cubre la guardia AC el ${date}.`,
      );
    });

    it('no deja añadir ni sustituir por un profesional en un día de sus vacaciones', async () => {
      await saveTeamWithVacations();
      const [ac, ap] = (await generate()).json();
      // Un día de sus vacaciones en que la guardia AC la hace otro AC (no un hueco cubierto por AP)
      // y AP tiene un refuerzo.
      const date = acAwayDates.find(
        (candidate) =>
          withRole(byDate(ac.schedule).get(candidate), 'guardia').length > 0 &&
          withRole(byDate(ap.schedule).get(candidate), 'refuerzo').length > 0,
      )!;
      const message = `El profesional ${acAway.name} está de vacaciones el ${date}.`;

      const addition = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/2026/AC/add',
        payload: { date, doctor_id: acAway.id },
      });
      expect(addition.statusCode).toBe(400);
      expect(addition.json().message).toBe(message);

      const [acGuardia] = withRole(byDate(ac.schedule).get(date), 'guardia');
      const replacement = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rota/2026/AC/replace',
        payload: { date, old_doctor_id: acGuardia.doctor_id, new_doctor_id: acAway.id },
      });
      expect(replacement.statusCode).toBe(400);
      expect(replacement.json().message).toBe(message);

      const [apRefuerzo] = withRole(byDate(ap.schedule).get(date), 'refuerzo');
      const crossGroup = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rota/2026/AC/replace',
        payload: { date, old_doctor_id: apRefuerzo.doctor_id, new_doctor_id: acAway.id, old_rota_type: 'AP' },
      });
      expect(crossGroup.statusCode).toBe(400);
      expect(crossGroup.json().message).toBe(message);

      // Fuera de sus vacaciones sí se le puede añadir.
      const dayAfter = (ac.schedule as ApiDay[]).find(
        (day) => day.date > acAwayDates[6] && !day.doctors.some((ref) => ref.doctor_id === acAway.id),
      )!.date;
      const allowed = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/2026/AC/add',
        payload: { date: dayAfter, doctor_id: acAway.id },
      });
      expect(allowed.statusCode).toBe(200);
    });
  });

  it('marca los festivos especiales de sanidad y no deja eliminarlos', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/holidays/2026' });
    const specials = response
      .json()
      .holidays.filter((holiday: { special: boolean }) => holiday.special)
      .map((holiday: { date: string }) => holiday.date);
    expect(specials).toEqual(['2026-01-01', '2026-01-06', '2026-12-24', '2026-12-25', '2026-12-31']);

    const deletion = await app.inject({ method: 'DELETE', url: '/api/v1/holidays/2026/2026-12-24' });
    expect(deletion.statusCode).toBe(400);
    expect(deletion.json().message).toBe('Los festivos especiales de sanidad no se pueden eliminar');
  });

  it('returns holidays for the configured city', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/holidays/2026',
    });
    expect(response.statusCode).toBe(200);

    expect(response.json().year).toBe(YEAR_2026);
    expect(response.json().city).toBe(CITY);
    expect(response.json().holidays).toBeInstanceOf(Array);
    expect(response.json().holidays.length).toBeGreaterThan(0);
  });
});
