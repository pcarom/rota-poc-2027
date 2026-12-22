import { toIsoDate } from '../../src/common/date.utils';
import { DEFAULT_SHIFT_CONFIG, ShiftConfig } from '../../src/scheduling/shift-config';
import { dayShifts } from '../../src/scheduling/shifts';
import {
  CITY,
  HOLIDAY_API_RESPONSE,
  HOLIDAY_API_RESPONSE_WITH_REGIONS,
} from '../helpers/fixtures';

import {
  classifyDay,
  classifyPeriod,
  fetchHolidays,
  getHolidays,
  getPeriodHolidays,
} from '../../src/holidays/holidays.service';

describe('Holiday service', () => {
  // Clasificación del día junto con el horario de su guardia, que sale de la configuración.
  const dayWithGuardia = (date: Date, holidays: Set<Date>, config: ShiftConfig) => {
    const day = classifyDay(date, holidays);
    return { ...day, ...dayShifts(day, config).ac[0] };
  };

  it('classifies holidays, Saturdays, Sundays, and weekdays correctly', () => {
    const saturdayHoliday = new Date('2026-01-03');
    const sunday = new Date('2026-01-04');
    const weekday = new Date('2026-01-05');

    expect(dayWithGuardia(saturdayHoliday, new Set([saturdayHoliday]), DEFAULT_SHIFT_CONFIG)).toMatchObject({
      dayType: 'holiday',
      durationHours: 23,
      shiftStart: '09:00',
      shiftEnd: '08:00+1',
    });
    expect(dayWithGuardia(sunday, new Set(), DEFAULT_SHIFT_CONFIG)).toMatchObject({
      dayType: 'holiday',
      durationHours: 23,
    });
    expect(dayWithGuardia(weekday, new Set(), DEFAULT_SHIFT_CONFIG)).toMatchObject({
      dayType: 'weekday',
      durationHours: 17,
      shiftStart: '15:00',
      shiftEnd: '08:00+1',
    });
  });

  it('trata los festivos especiales de sanidad como festivos aunque no estén en el calendario', () => {
    for (const iso of ['2026-01-01', '2026-01-06', '2026-12-24', '2026-12-25', '2026-12-31']) {
      expect(dayWithGuardia(new Date(iso), new Set(), DEFAULT_SHIFT_CONFIG)).toMatchObject({
        dayType: 'holiday',
        publicHoliday: true,
        specialHoliday: true,
        durationHours: 23,
        shiftStart: '09:00',
      });
    }
    expect(dayWithGuardia(new Date('2026-12-26'), new Set(), DEFAULT_SHIFT_CONFIG).specialHoliday).toBeFalsy();
  });

  it('desde el periodo 2027-2028 la guardia sale de la configuración del equipo y un sábado festivo cuenta como festivo', () => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.friday.ac = [{ start: '14:00', end: '10:00' }];
    const saturdayHoliday = new Date('2027-05-01');

    expect(dayWithGuardia(new Date('2027-02-05'), new Set(), config)).toMatchObject({
      dayType: 'weekday',
      durationHours: 20,
      shiftStart: '14:00',
      shiftEnd: '10:00+1',
    });
    expect(dayWithGuardia(saturdayHoliday, new Set([saturdayHoliday]), config)).toMatchObject({
      dayType: 'holiday',
      durationHours: 23,
    });
    expect(dayWithGuardia(new Date('2027-02-06'), new Set(), config)).toMatchObject({ dayType: 'saturday', durationHours: 24 });
  });

  it('los horarios van por periodo: enero de 2027 (periodo 2026-2027) usa los antiguos; febrero de 2027, la configuración', () => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.friday.ac = [{ start: '14:00', end: '10:00' }];

    // Viernes 29 de enero y viernes 5 de febrero de 2027.
    expect(dayWithGuardia(new Date('2027-01-29'), new Set(), config)).toMatchObject({
      dayType: 'weekday',
      durationHours: 17,
      shiftStart: '15:00',
      shiftEnd: '08:00+1',
    });
    expect(dayWithGuardia(new Date('2027-02-05'), new Set(), config)).toMatchObject({ durationHours: 20 });
    // Sábado 30 de enero de 2027: 18h antiguas, no las 24h de la configuración por defecto.
    expect(dayWithGuardia(new Date('2027-01-30'), new Set(), DEFAULT_SHIFT_CONFIG)).toMatchObject({
      dayType: 'saturday',
      durationHours: 18,
    });
  });

  it('classifyPeriod(2026) recorre del 1 de febrero de 2026 al 31 de enero de 2027: 365 días', () => {
    const days = classifyPeriod(2026, new Set([new Date('2026-05-01')]));

    expect(days).toHaveLength(365);
    expect(toIsoDate(days[0].date)).toBe('2026-02-01');
    expect(toIsoDate(days[days.length - 1].date)).toBe('2027-01-31');
    const guardiaHours = (index: number) => dayShifts(days[index], DEFAULT_SHIFT_CONFIG).ac[0].durationHours;
    expect([days[0].dayType, guardiaHours(0)]).toEqual(['holiday', 23]); // domingo
    expect([days[1].dayType, guardiaHours(1)]).toEqual(['weekday', 17]);
    expect([days[6].dayType, guardiaHours(6)]).toEqual(['saturday', 18]);
  });

  it('classifyPeriod(2027) va del 2027-02-01 al 2028-01-31 (365 días); classifyPeriod(2028) incluye el 29 de febrero (366)', () => {
    const days = classifyPeriod(2027, new Set());
    expect(toIsoDate(days[0].date)).toBe('2027-02-01');
    expect(toIsoDate(days[days.length - 1].date)).toBe('2028-01-31');
    expect(days).toHaveLength(365);

    const leap = classifyPeriod(2028, new Set());
    expect(leap).toHaveLength(366);
    expect(leap.map((day) => toIsoDate(day.date))).toContain('2028-02-29');
  });

  it('el periodo contiene los cinco festivos especiales: 24, 25 y 31 de diciembre de Y, 1 y 6 de enero de Y+1', () => {
    const specials = classifyPeriod(2027, new Set())
      .filter((day) => day.specialHoliday)
      .map((day) => toIsoDate(day.date));

    expect(specials).toEqual(['2027-12-24', '2027-12-25', '2027-12-31', '2028-01-01', '2028-01-06']);
  });

  it('consecutiveHoliday: el día es festivo y el anterior también, contando los domingos y los festivos especiales', () => {
    const consecutive = (iso: string, holidays: string[] = []) =>
      Boolean(classifyDay(new Date(iso), new Set(holidays.map((holiday) => new Date(holiday)))).consecutiveHoliday);

    expect(consecutive('2027-10-13', ['2027-10-12', '2027-10-13'])).toBe(true);
    expect(consecutive('2027-10-12', ['2027-10-12', '2027-10-13'])).toBe(false);
    expect(consecutive('2027-10-13', ['2027-10-12'])).toBe(false); // laborable tras festivo
    expect(consecutive('2027-11-01', ['2027-11-01'])).toBe(true); // lunes tras domingo
    expect(consecutive('2027-05-02', ['2027-05-01'])).toBe(true); // domingo tras sábado festivo
    expect(consecutive('2027-05-09')).toBe(false); // domingo tras sábado normal
    expect(consecutive('2026-12-26', ['2026-12-26'])).toBe(true); // tras Navidad, sin que figure en la lista
  });

  it('keeps national and city-region holidays only', async () => {
    const mockDb = createHolidayDbMock();
    const fetcher = jest.fn().mockResolvedValue(HOLIDAY_API_RESPONSE_WITH_REGIONS);

    const holidays = await fetchHolidays(2026, CITY, mockDb.repository, fetcher);
    expect(holidays.map((holiday) => holiday.name)).toEqual(
      expect.arrayContaining(['Ano Nuevo', 'Dia de la Comunidad de Madrid']),
    );
    expect(holidays.map((holiday) => holiday.name)).not.toEqual(expect.arrayContaining(['San Jose', 'Sant Jordi']));
  });

  it('añade siempre los festivos especiales de sanidad y marca los que ya trae la API', async () => {
    const mockDb = createHolidayDbMock();
    const fetcher = jest.fn().mockResolvedValue(HOLIDAY_API_RESPONSE);

    const holidays = await fetchHolidays(2026, CITY, mockDb.repository, fetcher);
    const specials = holidays.filter((holiday) => holiday.special).map((holiday) => holiday.date);

    expect(specials).toEqual(['2026-01-01', '2026-01-06', '2026-12-24', '2026-12-25', '2026-12-31']);
    expect(holidays.find((holiday) => holiday.date === '2026-12-24')?.name).toBe('Nochebuena');
    expect(holidays.find((holiday) => holiday.date === '2026-12-25')?.name).toBe('Navidad');
    expect(holidays.find((holiday) => holiday.date === '2026-05-01')?.special).toBe(false);
    expect(holidays.map((holiday) => holiday.date)).toEqual([...holidays.map((h) => h.date)].sort());
  });

  it('completa una caché anterior sin festivos especiales', async () => {
    const mockDb = createHolidayDbMock();
    await mockDb.repository.upsertMany([
      { year: 2026, city: CITY, date: '2026-01-01', name: 'Ano Nuevo' },
      { year: 2026, city: CITY, date: '2026-05-01', name: 'Dia del Trabajador' },
    ]);
    const fetcher = jest.fn();

    const holidays = await getHolidays(2026, CITY, mockDb.repository, fetcher);

    expect(fetcher).not.toHaveBeenCalled();
    expect(holidays.filter((holiday: { special?: boolean }) => holiday.special).map((h: { date: string }) => h.date).sort()).toEqual([
      '2026-01-01', '2026-01-06', '2026-12-24', '2026-12-25', '2026-12-31',
    ]);
    expect(holidays.find((holiday: { date: string }) => holiday.date === '2026-01-01')?.name).toBe('Ano Nuevo');
  });

  describe('getPeriodHolidays', () => {
    const apiFor = (year: number) => [
      { date: `${year}-01-06`, localName: 'Reyes', global: true, counties: null },
      { date: `${year}-03-19`, localName: 'San José', global: true, counties: null },
      { date: `${year}-10-12`, localName: 'Fiesta Nacional', global: true, counties: null },
    ];

    it('junta los festivos de Y desde el 1 de febrero y los de Y+1 hasta el 31 de enero', async () => {
      const mockDb = createHolidayDbMock();
      const fetcher = jest.fn(async (year: number) => apiFor(year));

      const holidays = await getPeriodHolidays(2027, CITY, mockDb.repository, fetcher);

      expect(fetcher.mock.calls.map(([year]) => year).sort()).toEqual([2027, 2028]);
      expect(holidays.map((holiday) => holiday.date)).toEqual([
        '2027-03-19',
        '2027-10-12',
        '2027-12-24',
        '2027-12-25',
        '2027-12-31',
        '2028-01-01',
        '2028-01-06',
      ]);
    });

    it('ignora lo que no cae en el mes que le toca a cada año natural', async () => {
      const mockDb = createHolidayDbMock();
      // Una API que devolviera fechas de otro año no mete festivos fuera de su parte del periodo.
      const fetcher = jest.fn(async () => apiFor(2027));

      const holidays = await getPeriodHolidays(2027, CITY, mockDb.repository, fetcher);

      expect(holidays.map((holiday) => holiday.date)).toEqual([
        '2027-03-19',
        '2027-10-12',
        '2027-12-24',
        '2027-12-25',
        '2027-12-31',
        '2028-01-01',
        '2028-01-06',
      ]);
    });
  });

  it('reads cached holidays before hitting the external API again', async () => {
    const mockDb = createHolidayDbMock();
    const fetcher = jest.fn().mockResolvedValue(HOLIDAY_API_RESPONSE);

    const first = await getHolidays(2026, CITY, mockDb.repository, fetcher);
    const second = await getHolidays(2026, CITY, mockDb.repository, fetcher);

    expect(first).toHaveLength(second.length);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('surfaces holiday API failures so controllers can map them to 502', async () => {
    const mockDb = createHolidayDbMock();
    const fetcher = jest.fn().mockRejectedValue(new Error('Server Error'));

    await expect(fetchHolidays(2026, CITY, mockDb.repository, fetcher)).rejects.toThrow('Server Error');
  });

  describe('createCustomHoliday', () => {
    it('creates a manual holiday and returns updated holiday list', async () => {
      const { HolidaysService } = await import('../../src/holidays/holidays.service');
      const mockRepo = createHolidayRepositoryMock();
      const service = new HolidaysService(mockRepo as any);

      const result = await service.createCustomHoliday(2026, CITY, '2026-03-16', 'Festivo Manual');

      expect(result).toEqual(expect.arrayContaining([
        expect.objectContaining({ date: '2026-03-16', name: 'Festivo Manual', source: 'manual' }),
      ]));
    });

    it('rejects creating a holiday that already exists', async () => {
      const { HolidaysService } = await import('../../src/holidays/holidays.service');
      const mockRepo = createHolidayRepositoryMock([{ year: 2026, city: CITY, date: '2026-03-15', name: 'Existing', source: 'api' }]);
      const service = new HolidaysService(mockRepo as any);

      await expect(service.createCustomHoliday(2026, CITY, '2026-03-15', 'Festivo Manual')).rejects.toThrow('Ya existe');
    });

    it('rejects creating a manual holiday on Sunday', async () => {
      const { HolidaysService } = await import('../../src/holidays/holidays.service');
      const mockRepo = createHolidayRepositoryMock();
      const service = new HolidaysService(mockRepo as any);

      await expect(service.createCustomHoliday(2026, CITY, '2026-03-15', 'Festivo Manual')).rejects.toThrow('domingo');
    });
  });

  describe('deleteCustomHoliday', () => {
    it('deletes a manual holiday and returns updated holiday list', async () => {
      const { HolidaysService } = await import('../../src/holidays/holidays.service');
      const mockRepo = createHolidayRepositoryMock([
        { year: 2026, city: CITY, date: '2026-03-15', name: 'Festivo Manual', source: 'manual' },
      ]);
      const service = new HolidaysService(mockRepo as any);

      const result = await service.deleteCustomHoliday(2026, CITY, '2026-03-15');

      expect(result).toHaveLength(0);
      expect(mockRepo.remove).toHaveBeenCalled();
    });

    it('rejects deleting a non-existent holiday', async () => {
      const { HolidaysService } = await import('../../src/holidays/holidays.service');
      const mockRepo = createHolidayRepositoryMock();
      const service = new HolidaysService(mockRepo as any);

      await expect(service.deleteCustomHoliday(2026, CITY, '2026-03-15')).rejects.toThrow('No se ha encontrado');
    });

    it('rechaza eliminar un festivo especial de sanidad aunque se marcara a mano', async () => {
      const { HolidaysService } = await import('../../src/holidays/holidays.service');
      const mockRepo = createHolidayRepositoryMock([
        { year: 2026, city: CITY, date: '2026-12-24', name: 'Nochebuena', source: 'manual', special: true },
      ]);
      const service = new HolidaysService(mockRepo as any);

      await expect(service.deleteCustomHoliday(2026, CITY, '2026-12-24')).rejects.toThrow(
        'Los festivos especiales de sanidad no se pueden eliminar',
      );
    });

    it('rejects deleting an API holiday', async () => {
      const { HolidaysService } = await import('../../src/holidays/holidays.service');
      const mockRepo = createHolidayRepositoryMock([
        { year: 2026, city: CITY, date: '2026-01-01', name: 'Ano Nuevo', source: 'api' },
      ]);
      const service = new HolidaysService(mockRepo as any);

      await expect(service.deleteCustomHoliday(2026, CITY, '2026-01-01')).rejects.toThrow('Solo se pueden eliminar');
    });
  });
});

function createHolidayDbMock() {
  const records: Array<{ year: number; city: string; date: string; name: string; special?: boolean }> = [];

  return {
    repository: {
      findCached: jest.fn(async (year: number, city: string) =>
        records.filter((record) => record.year === year && record.city === city),
      ),
      upsertMany: jest.fn(async (items: Array<{ year: number; city: string; date: string; name: string; special?: boolean }>) => {
        for (const item of items) {
          const existingIndex = records.findIndex(
            (record) => record.year === item.year && record.city === item.city && record.date === item.date,
          );
          if (existingIndex >= 0) {
            records[existingIndex] = item;
            continue;
          }
          records.push(item);
        }
      }),
    },
  };
}

function createHolidayRepositoryMock(initialRecords: Array<any> = []) {
  const records = [...initialRecords];
  return {
    find: jest.fn(async (opts: any) => {
      const year = opts.where?.year;
      const city = opts.where?.city;
      return records.filter((r) => r.year === year && r.city === city);
    }),
    findOne: jest.fn(async (opts: any) => {
      const year = opts.where?.year;
      const city = opts.where?.city;
      const date = opts.where?.date;
      return records.find((r) => r.year === year && r.city === city && r.date === date) || null;
    }),
    create: jest.fn((data: any) => ({ ...data })),
    save: jest.fn(async (entity: any) => {
      records.push(entity);
      return entity;
    }),
    remove: jest.fn(async (entity: any) => {
      const index = records.findIndex((r) => r.year === entity.year && r.city === entity.city && r.date === entity.date);
      if (index >= 0) records.splice(index, 1);
      return entity;
    }),
  };
}

