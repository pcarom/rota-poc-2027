import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { DAY_CATEGORIES, DEFAULT_SHIFT_CONFIG, ShiftConfig } from '../../src/scheduling/shift-config';
import { AC_POOL_4, AP_POOL_17, HOLIDAY_API_RESPONSE, YEAR_2026 } from '../helpers/fixtures';
import { createTestApp } from '../helpers/test-app';

const DEFAULT_TEAM_NAME = 'Equipo principal';

const TEAM_DOCTORS = [
  { id: 'doc-001', name: 'Dr. García', department: 'Medicina General', rota_type: 'AC' },
  { id: 'doc-021', name: 'Dr. Navarro', department: 'Urgencias', rota_type: 'AP' },
];

const TEAM_DOCTORS_RESPONSE = TEAM_DOCTORS.map((doctor) => ({ ...doctor, vacations: [] }));

type TeamBody = { id: number; name: string; doctors: unknown[]; shift_config: ShiftConfig };

describe('Equipos', () => {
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

  async function listTeams() {
    const response = await app.inject({ method: 'GET', url: '/api/v1/teams' });
    expect(response.statusCode).toBe(200);
    return response.json() as TeamBody[];
  }

  async function createTeam(name: string) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name } });
    expect(response.statusCode).toBe(201);
    return response.json() as TeamBody;
  }

  async function generate(teamId?: number) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/rota/generate',
      payload: { year: YEAR_2026, ac_pool: AC_POOL_4, ap_pool: AP_POOL_17, team_id: teamId },
    });
  }

  it('siempre hay al menos un equipo: el equipo principal, sin profesionales', async () => {
    const teams = await listTeams();
    expect(teams).toEqual([
      { id: expect.any(Number), name: DEFAULT_TEAM_NAME, doctors: [], shift_config: DEFAULT_SHIFT_CONFIG },
    ]);
  });

  it('crea, renombra y lista equipos por orden de creación', async () => {
    const created = await createTeam('Urgencias Norte');
    expect(created).toEqual({
      id: expect.any(Number),
      name: 'Urgencias Norte',
      doctors: [],
      shift_config: DEFAULT_SHIFT_CONFIG,
    });

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/teams/${created.id}`,
      payload: { name: 'Urgencias Sur' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe('Urgencias Sur');

    expect((await listTeams()).map((team) => team.name)).toEqual([DEFAULT_TEAM_NAME, 'Urgencias Sur']);
  });

  it('rechaza nombres vacíos o repetidos con mensajes en español', async () => {
    const empty = await app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name: '   ' } });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().message).toEqual(['el nombre del equipo no puede estar vacío']);

    const missing = await app.inject({ method: 'POST', url: '/api/v1/teams', payload: {} });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().message).toEqual(['el nombre del equipo no puede estar vacío']);

    const notText = await app.inject({ method: 'POST', url: '/api/v1/teams', payload: { name: ['a'] } });
    expect(notText.statusCode).toBe(400);
    expect(notText.json().message).toContain('el nombre del equipo debe ser una cadena de texto');

    const duplicated = await app.inject({
      method: 'POST',
      url: '/api/v1/teams',
      payload: { name: ` ${DEFAULT_TEAM_NAME} ` },
    });
    expect(duplicated.statusCode).toBe(400);
    expect(duplicated.json().message).toBe(`Ya existe un equipo llamado «${DEFAULT_TEAM_NAME}».`);
  });

  it('sustituye la lista de profesionales de un equipo', async () => {
    const [team] = await listTeams();
    const response = await app.inject({
      method: 'PUT',
      url: `/api/v1/teams/${team.id}/doctors`,
      payload: { doctors: TEAM_DOCTORS },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      id: team.id,
      name: DEFAULT_TEAM_NAME,
      doctors: TEAM_DOCTORS_RESPONSE,
      shift_config: DEFAULT_SHIFT_CONFIG,
    });
    expect((await listTeams())[0].doctors).toEqual(TEAM_DOCTORS_RESPONSE);
  });

  describe('vacaciones de los profesionales', () => {
    const putDoctors = async (doctors: unknown) => {
      const [team] = await listTeams();
      return app.inject({ method: 'PUT', url: `/api/v1/teams/${team.id}/doctors`, payload: { doctors } });
    };
    const withVacations = (vacations: unknown) => [{ ...TEAM_DOCTORS[0], vacations }, TEAM_DOCTORS[1]];

    it('guarda las vacaciones y las devuelve al guardar y al listar; sin vacaciones devuelve []', async () => {
      const vacations = [
        { start: '2027-03-01', end: '2027-03-05' },
        { start: '2027-08-02', end: '2027-08-16' },
      ];
      const response = await putDoctors(withVacations(vacations));
      expect(response.statusCode).toBe(200);
      expect(response.json().doctors).toEqual([
        { ...TEAM_DOCTORS[0], vacations },
        { ...TEAM_DOCTORS[1], vacations: [] },
      ]);
      expect((await listTeams())[0].doctors).toEqual([
        { ...TEAM_DOCTORS[0], vacations },
        { ...TEAM_DOCTORS[1], vacations: [] },
      ]);
    });

    it('ordena y fusiona los periodos solapados o contiguos', async () => {
      const response = await putDoctors(
        withVacations([
          { start: '2027-08-10', end: '2027-08-20' },
          { start: '2027-08-01', end: '2027-08-12' },
          { start: '2027-08-21', end: '2027-08-22' },
          { start: '2027-12-30', end: '2028-01-03' },
        ]),
      );
      expect(response.statusCode).toBe(200);
      expect(response.json().doctors[0].vacations).toEqual([
        { start: '2027-08-01', end: '2027-08-22' },
        { start: '2027-12-30', end: '2028-01-03' },
      ]);
    });

    it('un profesional guardado sin vacaciones las devuelve como []', async () => {
      const response = await putDoctors(TEAM_DOCTORS);
      expect(response.json().doctors.every((doctor: { vacations: unknown }) => Array.isArray(doctor.vacations))).toBe(true);
    });

    it('rechaza fechas con formato incorrecto con el mensaje del DTO en español', async () => {
      const badStart = await putDoctors(withVacations([{ start: '01-03-2027', end: '2027-03-05' }]));
      expect(badStart.statusCode).toBe(400);
      expect(badStart.json().message).toContain(
        'doctors.0.vacations.0.la fecha de inicio de las vacaciones debe tener el formato AAAA-MM-DD',
      );

      const badEnd = await putDoctors(withVacations([{ start: '2027-03-01', end: 'mañana' }]));
      expect(badEnd.statusCode).toBe(400);
      expect(badEnd.json().message).toContain(
        'doctors.0.vacations.0.la fecha de fin de las vacaciones debe tener el formato AAAA-MM-DD',
      );

      for (const shape of [[5], 'x']) {
        const response = await putDoctors(withVacations(shape));
        expect(response.statusCode).toBe(400);
        const text = JSON.stringify(response.json().message);
        expect(text).not.toMatch(/must be|either/);
      }
      const notObject = await putDoctors(withVacations([5]));
      expect(notObject.json().message).toContain('doctors.0.vacations.cada periodo de vacaciones debe tener fecha de inicio y de fin');

      const notList = await putDoctors(withVacations('agosto'));
      expect(notList.statusCode).toBe(400);
      expect(notList.json().message).toContain('doctors.0.las vacaciones del profesional deben ser una lista');
    });

    it('rechaza una fecha que no existe en el calendario', async () => {
      const response = await putDoctors(withVacations([{ start: '2027-02-30', end: '2027-03-05' }]));
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe('Las vacaciones de Dr. García tienen una fecha que no existe: 2027-02-30.');

      const badEnd = await putDoctors(withVacations([{ start: '2027-02-01', end: '2027-13-01' }]));
      expect(badEnd.statusCode).toBe(400);
      expect(badEnd.json().message).toBe('Las vacaciones de Dr. García tienen una fecha que no existe: 2027-13-01.');
    });

    it('rechaza un periodo que termina antes de empezar', async () => {
      const response = await putDoctors(withVacations([{ start: '2027-08-16', end: '2027-08-02' }]));
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe(
        'Las vacaciones de Dr. García terminan antes de empezar: 2027-08-16 – 2027-08-02.',
      );
    });

    it('un periodo de un solo día (inicio igual al fin) es válido', async () => {
      const response = await putDoctors(withVacations([{ start: '2027-08-02', end: '2027-08-02' }]));
      expect(response.statusCode).toBe(200);
    });
  });

  it('valida la lista de profesionales con mensajes en español', async () => {
    const [team] = await listTeams();
    const put = (doctors: unknown) =>
      app.inject({ method: 'PUT', url: `/api/v1/teams/${team.id}/doctors`, payload: { doctors } });

    const notList = await put('no');
    expect(notList.statusCode).toBe(400);
    expect(notList.json().message).toContain('la lista de profesionales debe ser una lista');

    const empty = await put([]);
    expect(empty.statusCode).toBe(400);
    expect(empty.json().message).toContain('la lista de profesionales no puede estar vacía');

    const badGroup = await put([{ ...TEAM_DOCTORS[0], rota_type: 'XX' }]);
    expect(badGroup.statusCode).toBe(400);
    expect(badGroup.json().message).toContain('doctors.0.el grupo del profesional debe ser AC o AP');

    const duplicated = await put([TEAM_DOCTORS[0], { ...TEAM_DOCTORS[1], id: TEAM_DOCTORS[0].id }]);
    expect(duplicated.statusCode).toBe(400);
    expect(duplicated.json().message).toBe('Hay profesionales con el identificador repetido: doc-001.');
  });

  it('devuelve 404 en español para un equipo inexistente', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/teams/999/doctors',
      payload: { doctors: TEAM_DOCTORS },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().message).toBe('No se ha encontrado el equipo 999.');

    const generation = await generate(999);
    expect(generation.statusCode).toBe(404);
    expect(generation.json().message).toBe('No se ha encontrado el equipo 999.');

    const invalid = await app.inject({ method: 'GET', url: '/api/v1/rota/2026?team_id=abc' });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().message).toBe('el equipo debe ser un número entero');
  });

  it('cada equipo tiene sus propios cuadrantes del periodo', async () => {
    const [main] = await listTeams();
    const other = await createTeam('Urgencias Norte');

    const mainGeneration = await generate(main.id);
    expect(mainGeneration.statusCode).toBe(201);
    expect(mainGeneration.json().map((rota: { team_id: number }) => rota.team_id)).toEqual([main.id, main.id]);

    const otherGeneration = await generate(other.id);
    expect(otherGeneration.statusCode).toBe(201);

    // Sin team_id se usa el equipo principal (el más antiguo).
    const defaultRotas = await app.inject({ method: 'GET', url: '/api/v1/rota/2026' });
    expect(defaultRotas.json().map((rota: { team_id: number }) => rota.team_id)).toEqual([main.id, main.id]);

    const deletion = await app.inject({ method: 'DELETE', url: `/api/v1/rota/2026?team_id=${other.id}` });
    expect(deletion.statusCode).toBe(204);

    const otherRotas = await app.inject({ method: 'GET', url: `/api/v1/rota/2026?team_id=${other.id}` });
    expect(otherRotas.statusCode).toBe(404);
    const mainRotas = await app.inject({ method: 'GET', url: `/api/v1/rota/2026/AC?team_id=${main.id}` });
    expect(mainRotas.statusCode).toBe(200);
    expect(mainRotas.json().team_id).toBe(main.id);
  });

  it('las ediciones de un día sólo afectan al cuadrante del equipo indicado', async () => {
    const [main] = await listTeams();
    const other = await createTeam('Urgencias Norte');
    await generate(main.id);
    await generate(other.id);

    const getAc = async (teamId: number) =>
      (await app.inject({ method: 'GET', url: `/api/v1/rota/2026/AC?team_id=${teamId}` })).json();
    const mainBefore = await getAc(main.id);
    const otherAc = await getAc(other.id);
    const day = otherAc.schedule[10];
    const guardia = day.doctors.find((doctor: { role: string }) => doctor.role === 'guardia');
    const replacement = AC_POOL_4.find((doctor) => !day.doctors.some((d: { doctor_id: string }) => d.doctor_id === doctor.id))!;

    const response = await app.inject({
      method: 'PATCH',
      url: `/api/v1/rota/2026/AC/replace?team_id=${other.id}`,
      payload: { date: day.date, old_doctor_id: guardia.doctor_id, new_doctor_id: replacement.id },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().team_id).toBe(other.id);

    const otherAfter = await getAc(other.id);
    expect(otherAfter.schedule[10].doctors.map((d: { doctor_id: string }) => d.doctor_id)).toContain(replacement.id);
    // El cuadrante del otro equipo no cambia.
    expect((await getAc(main.id)).schedule).toEqual(mainBefore.schedule);
  });

  it('al borrar un equipo se borran sus cuadrantes, pero no se puede borrar el último', async () => {
    const [main] = await listTeams();
    const other = await createTeam('Urgencias Norte');
    await generate(other.id);

    const deletion = await app.inject({ method: 'DELETE', url: `/api/v1/teams/${other.id}` });
    expect(deletion.statusCode).toBe(204);
    expect((await listTeams()).map((team) => team.id)).toEqual([main.id]);

    const lastDeletion = await app.inject({ method: 'DELETE', url: `/api/v1/teams/${main.id}` });
    expect(lastDeletion.statusCode).toBe(400);
    expect(lastDeletion.json().message).toBe('No se puede borrar el único equipo.');

    // Un equipo nuevo con el mismo nombre no hereda los cuadrantes del borrado.
    const recreated = await createTeam('Urgencias Norte');
    const rotas = await app.inject({ method: 'GET', url: `/api/v1/rota/2026?team_id=${recreated.id}` });
    expect(rotas.statusCode).toBe(404);
  });

  describe('configuración de horarios', () => {
    const customConfig = (): ShiftConfig => {
      const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
      config.saturday.refuerzos = [{ start: '09:00', end: '15:00' }];
      return config;
    };
    const putConfig = (teamId: number | string, payload: unknown) =>
      app.inject({ method: 'PUT', url: `/api/v1/teams/${teamId}/shift-config`, payload: payload as object });
    const withoutCategory = (category: string) => {
      const { [category as keyof ShiftConfig]: _removed, ...rest } = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
      return rest;
    };
    // Ningún mensaje puede llegar en inglés: los de class-validator por defecto contienen estas palabras.
    const expectSpanishMessages = (message: string | string[]) => {
      const messages = Array.isArray(message) ? message : [message];
      expect(messages.length).toBeGreaterThan(0);
      for (const text of messages) {
        expect(text).not.toMatch(/\b(must|should|be an?|property|integer)\b/);
      }
    };

    it('un equipo nuevo parte de los valores por defecto', async () => {
      const [main] = await listTeams();
      expect(main.shift_config).toEqual(DEFAULT_SHIFT_CONFIG);
    });

    it('PUT válido persiste la configuración y la devuelve', async () => {
      const [main] = await listTeams();
      const response = await putConfig(main.id, customConfig());
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        id: main.id,
        name: DEFAULT_TEAM_NAME,
        doctors: [],
        shift_config: customConfig(),
      });
      expect((await listTeams())[0].shift_config).toEqual(customConfig());
    });

    it('no guarda claves ajenas a la configuración', async () => {
      const [main] = await listTeams();
      const config = customConfig();
      const payload = {
        ...config,
        extra: 1,
        saturday: { ...config.saturday, extra: 1, refuerzos: [{ ...config.saturday.refuerzos[0], extra: 1 }] },
      };
      const response = await putConfig(main.id, payload);
      expect(response.statusCode).toBe(200);
      expect((await listTeams())[0].shift_config).toEqual(customConfig());
    });

    it('la configuración es de cada equipo', async () => {
      const [main] = await listTeams();
      const other = await createTeam('Alicante Sur');
      await putConfig(main.id, customConfig());
      expect((await listTeams()).find((team) => team.id === other.id)!.shift_config).toEqual(DEFAULT_SHIFT_CONFIG);
    });

    it('rechaza una hora que no es en punto', async () => {
      const [main] = await listTeams();
      const config = customConfig();
      config.saturday.refuerzos[0].start = '09:30';
      const response = await putConfig(main.id, config);
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toEqual([expect.stringContaining('La hora de inicio debe ser una hora en punto con formato HH:00.')]);
      expectSpanishMessages(response.json().message);
    });

    it('admite de 0 a 3 turnos de cada papel, con horarios distintos', async () => {
      const [main] = await listTeams();
      const config = customConfig();
      config.friday = {
        ac: [{ start: '08:00', end: '14:00' }, { start: '14:00', end: '20:00' }, { start: '20:00', end: '08:00' }],
        ap: [],
        refuerzos: [{ start: '10:00', end: '14:00' }, { start: '15:00', end: '22:00' }],
      };
      const response = await putConfig(main.id, config);
      expect(response.statusCode).toBe(200);
      expect((await listTeams())[0].shift_config).toEqual(config);
    });

    it.each([
      ['ac', 'Viernes: como máximo 3 guardias AC por día.'],
      ['ap', 'Viernes: como máximo 3 guardias AP por día.'],
      ['refuerzos', 'Viernes: como máximo 3 refuerzos por día.'],
    ] as const)('rechaza más de 3 turnos por papel (%s)', async (role, message) => {
      const [main] = await listTeams();
      const config = customConfig();
      config.friday[role] = Array.from({ length: 4 }, () => ({ start: '10:00', end: '14:00' }));
      const response = await putConfig(main.id, config);
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toEqual([message]);
    });

    it('rechaza un equipo sin ningún turno, pero admite que un grupo no tenga guardias', async () => {
      const [main] = await listTeams();
      const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
      for (const category of DAY_CATEGORIES) {
        config[category] = { ac: [], ap: [], refuerzos: [] };
      }
      const response = await putConfig(main.id, config);
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe('El equipo debe tener al menos un turno.');

      config.sunday.ap = [{ start: '09:00', end: '09:00' }];
      expect((await putConfig(main.id, config)).statusCode).toBe(200);
    });

    it.each([
      ['una lista que no es una lista', { ac: 'x' }],
      ['una lista ausente', { refuerzos: undefined }],
      ['un número de refuerzos (forma antigua)', { refuerzos: 1 }],
      ['un objeto en lugar de una lista', { ap: { start: '10:00', end: '14:00' } }],
      ['elementos que no son objetos', { ac: [1, 'x', true] }],
      ['un elemento nulo', { ac: [null] }],
      ['un elemento que es una lista', { ap: [[]] }],
      ['un elemento vacío', { refuerzos: [{}] }],
    ])('rechaza con mensajes en español %s', async (_name, change) => {
      const [main] = await listTeams();
      const config = customConfig();
      const response = await putConfig(main.id, { ...config, friday: { ...config.friday, ...change } });
      expect(response.statusCode).toBe(400);
      expectSpanishMessages(response.json().message);
      expect((await listTeams())[0].shift_config).toEqual(DEFAULT_SHIFT_CONFIG);
    });

    it.each([['nula', null], ['de texto', 'x'], ['una lista', []]])('rechaza una categoría %s', async (_name, value) => {
      const [main] = await listTeams();
      const response = await putConfig(main.id, { ...customConfig(), friday: value });
      expect(response.statusCode).toBe(400);
      expectSpanishMessages(response.json().message);
    });

    it('rechaza una configuración a la que le falta una categoría', async () => {
      const [main] = await listTeams();
      const response = await putConfig(main.id, withoutCategory('sunday'));
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toEqual(['Falta la configuración de Domingo.']);
      expectSpanishMessages(response.json().message);
    });

    it('rechaza un cuerpo vacío con mensajes en español', async () => {
      const [main] = await listTeams();
      const response = await putConfig(main.id, {});
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toHaveLength(7);
      expectSpanishMessages(response.json().message);
    });

    it('rechaza un refuerzo que cruza la medianoche', async () => {
      const [main] = await listTeams();
      const config = customConfig();
      config.saturday.refuerzos.push({ start: '20:00', end: '02:00' });
      const response = await putConfig(main.id, config);
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe('El refuerzo 2 de «Sábado» debe terminar después de empezar, el mismo día.');
      expect((await listTeams())[0].shift_config).toEqual(DEFAULT_SHIFT_CONFIG);
    });

    it('equipo inexistente: 404; identificador no numérico: 400', async () => {
      const missing = await putConfig(9999, customConfig());
      expect(missing.statusCode).toBe(404);
      expect(missing.json().message).toBe('No se ha encontrado el equipo 9999.');
      expect((await putConfig('abc', customConfig())).statusCode).toBe(400);
    });

    it('al generar 2027 se usa la configuración del equipo: refuerzo de sábado de 6h y uno por sábado no festivo', async () => {
      const [main] = await listTeams();
      await putConfig(main.id, customConfig());
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/generate',
        payload: { year: 2027, ac_pool: AC_POOL_4, ap_pool: AP_POOL_17, team_id: main.id },
      });
      expect(response.statusCode).toBe(201);
      const [ac, ap] = response.json();

      type Day = { date: string; doctors: { role: string; duration_hours: number; shift_start: string; shift_end: string }[] };
      const acDays = new Map<string, Day>(ac.schedule.map((day: Day) => [day.date, day]));
      let saturdays = 0;
      for (const day of ap.schedule as Day[]) {
        const date = new Date(`${day.date}T00:00:00.000Z`);
        // Los sábados festivos y los festivos especiales (25-12-2027 y 01-01-2028, del mismo
        // periodo) usan la categoría festivo.
        if (date.getUTCDay() !== 6 || ['2027-05-01', '2027-12-25', '2028-01-01'].includes(day.date)) {
          continue;
        }
        saturdays += 1;
        const refuerzos = [...day.doctors, ...acDays.get(day.date)!.doctors].filter((doctor) => doctor.role === 'refuerzo');
        expect(refuerzos).toHaveLength(1);
        expect(refuerzos[0]).toMatchObject({ duration_hours: 6, shift_start: '09:00', shift_end: '15:00' });
      }
      expect(saturdays).toBeGreaterThan(40);
    });

    it('un refuerzo añadido a mano usa el horario configurado del equipo', async () => {
      const [main] = await listTeams();
      await putConfig(main.id, customConfig());
      const generated = await app.inject({
        method: 'POST',
        url: '/api/v1/rota/generate',
        payload: { year: 2027, ac_pool: AC_POOL_4, ap_pool: AP_POOL_17, team_id: main.id },
      });
      const busy = generated
        .json()[1]
        .schedule.find((entry: { date: string }) => entry.date === '2027-02-13')
        .doctors.map((doctor: { doctor_id: string }) => doctor.doctor_id);
      const extra = AP_POOL_17.find((doctor) => !busy.includes(doctor.id))!;
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/rota/2027/AP/add?team_id=${main.id}`,
        payload: { date: '2027-02-13', doctor_id: extra.id },
      });
      expect(response.statusCode).toBe(200);
      const day = response.json().schedule.find((entry: { date: string }) => entry.date === '2027-02-13');
      const added = day.doctors.find(
        (doctor: { doctor_id: string; role: string }) => doctor.doctor_id === extra.id && doctor.role === 'refuerzo',
      );
      expect(added).toMatchObject({ duration_hours: 6, shift_start: '09:00', shift_end: '15:00' });
    });
  });
});
