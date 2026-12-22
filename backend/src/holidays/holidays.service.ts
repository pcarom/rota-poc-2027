import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { addDays, fromIsoDate, toIsoDate } from '../common/date.utils';
import { periodBounds } from '../common/period';
import { isSanidadSpecialHoliday, sanidadSpecialHolidays } from '../common/sanidad-holidays';
import { HolidayEntity } from '../rota/entities/holiday.entity';
import { DayInfo, DayType } from '../scheduling/scheduling.types';

export interface HolidayApiItem {
  date: string;
  localName?: string;
  name?: string;
  global?: boolean;
  counties?: string[] | null;
}

export interface HolidayRecord {
  year: number;
  city: string;
  date: string;
  name: string;
  source?: 'api' | 'manual';
  special?: boolean;
}

export interface HolidayRepositoryPort {
  findCached(year: number, city: string): Promise<HolidayRecord[]>;
  upsertMany(items: HolidayRecord[]): Promise<void>;
}

export const CITY_TO_REGION: Record<string, string> = {
  madrid: 'ES-MD',
  barcelona: 'ES-CT',
  valencia: 'ES-VC',
  alicante: 'ES-VC',
  sevilla: 'ES-AN',
  seville: 'ES-AN',
  malaga: 'ES-AN',
  bilbao: 'ES-PV',
  'san sebastian': 'ES-PV',
  zaragoza: 'ES-AR',
  murcia: 'ES-MC',
  palma: 'ES-IB',
  'las palmas': 'ES-CN',
  'santa cruz de tenerife': 'ES-CN',
  valladolid: 'ES-CL',
  vigo: 'ES-GA',
  'santiago de compostela': 'ES-GA',
  oviedo: 'ES-AS',
  santander: 'ES-CB',
  pamplona: 'ES-NC',
  logrono: 'ES-RI',
  toledo: 'ES-CM',
  caceres: 'ES-EX',
  badajoz: 'ES-EX',
  girona: 'ES-CT',
  tarragona: 'ES-CT',
  castellon: 'ES-VC',
  cordoba: 'ES-AN',
  granada: 'ES-AN',
  cadiz: 'ES-AN',
  huelva: 'ES-AN',
  jaen: 'ES-AN',
  almeria: 'ES-AN',
  ceuta: 'ES-CE',
  melilla: 'ES-ML',
};

function hasHolidayDate(holidays: Set<Date>, target: Date): boolean {
  const targetKey = toIsoDate(target);
  for (const holiday of holidays) {
    if (toIsoDate(holiday) === targetKey) {
      return true;
    }
  }

  return false;
}

function isHolidayForCity(holiday: HolidayApiItem, regionCode?: string): boolean {
  if (holiday.global) {
    return true;
  }

  if (holiday.counties == null) {
    return true;
  }

  return Boolean(regionCode && holiday.counties.includes(regionCode));
}

// Los festivos especiales de sanidad son festivo aunque no figuren en `holidays`.
function isPublicHoliday(date: Date, holidays: Set<Date>): boolean {
  return isSanidadSpecialHoliday(toIsoDate(date)) || hasHolidayDate(holidays, date);
}

/**
 * Tipo de día. Para saber si es el segundo de dos festivos consecutivos mira el día anterior,
 * así que `holidays` debe incluirlo si es festivo aunque quede fuera del periodo (31 de enero).
 */
export function classifyDay(date: Date, holidays: Set<Date>): DayInfo {
  const weekday = date.getUTCDay();
  const publicHoliday = isPublicHoliday(date, holidays);
  const dayType: DayType = publicHoliday || weekday === 0 ? 'holiday' : weekday === 6 ? 'saturday' : 'weekday';
  if (dayType !== 'holiday') {
    return { date, dayType, publicHoliday };
  }

  const previousDate = fromIsoDate(addDays(toIsoDate(date), -1));
  return {
    date,
    dayType,
    publicHoliday,
    specialHoliday: isSanidadSpecialHoliday(toIsoDate(date)),
    consecutiveHoliday: previousDate.getUTCDay() === 0 || isPublicHoliday(previousDate, holidays),
  };
}

/** Días del periodo de `year`: del 1 de febrero de `year` al 31 de enero de `year + 1`. */
export function classifyPeriod(year: number, holidays: Set<Date>): DayInfo[] {
  const days: DayInfo[] = [];
  const bounds = periodBounds(year);
  const current = fromIsoDate(bounds.start);
  const end = fromIsoDate(bounds.end);

  while (current <= end) {
    days.push(classifyDay(new Date(current), holidays));
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return days;
}

export async function fetchHolidays(
  year: number,
  city: string,
  repository: HolidayRepositoryPort,
  fetcher: (year: number) => Promise<HolidayApiItem[]>,
) {
  const rawHolidays = await fetcher(year);
  const regionCode = CITY_TO_REGION[city.toLowerCase()];
  const seenDates = new Set<string>();
  const items: HolidayRecord[] = [];

  for (const holiday of rawHolidays) {
    if (!isHolidayForCity(holiday, regionCode)) {
      continue;
    }

    const holidayDate = holiday.date;
    if (seenDates.has(holidayDate)) {
      continue;
    }
    seenDates.add(holidayDate);

    items.push({
      year,
      city,
      date: holidayDate,
      name: holiday.localName || holiday.name || '',
      special: isSanidadSpecialHoliday(holidayDate),
    });
  }

  for (const special of sanidadSpecialHolidays(year)) {
    if (!seenDates.has(special.date)) {
      items.push({ year, city, date: special.date, name: special.name, special: true });
    }
  }
  items.sort((left, right) => left.date.localeCompare(right.date));

  await repository.upsertMany(items);
  return items;
}

/**
 * Festivos especiales que faltan o no están marcados en `records`. Una caché
 * anterior a esta regla no los tiene; un festivo manual en esa fecha pasa a especial.
 */
function missingSpecialHolidays(year: number, city: string, records: HolidayRecord[]): HolidayRecord[] {
  const byDate = new Map(records.map((record) => [record.date, record]));
  return sanidadSpecialHolidays(year)
    .filter((special) => !byDate.get(special.date)?.special)
    .map((special) => ({
      year,
      city,
      date: special.date,
      name: byDate.get(special.date)?.name ?? special.name,
      special: true,
    }));
}

export async function getHolidays(
  year: number,
  city: string,
  repository: HolidayRepositoryPort,
  fetcher: (year: number) => Promise<HolidayApiItem[]>,
) {
  const cached = await repository.findCached(year, city);
  if (cached.length > 0) {
    const missing = missingSpecialHolidays(year, city, cached);
    if (missing.length === 0) {
      return cached;
    }
    await repository.upsertMany(missing);
    return repository.findCached(year, city);
  }

  return fetchHolidays(year, city, repository, fetcher);
}

/**
 * Festivos del periodo de `year`: los del año natural `year` desde el 1 de febrero y los de
 * `year + 1` hasta el 31 de enero, cada uno de su caché (o de la API si no la hay).
 */
export async function getPeriodHolidays(
  year: number,
  city: string,
  repository: HolidayRepositoryPort,
  fetcher: (year: number) => Promise<HolidayApiItem[]>,
) {
  const { start, end } = periodBounds(year);
  const firstYear = await getHolidays(year, city, repository, fetcher);
  const nextYear = await getHolidays(year + 1, city, repository, fetcher);
  // Cada año natural sólo aporta su parte del periodo, con fechas de ese mismo año.
  return [
    ...firstYear.filter((holiday) => holiday.date >= start && holiday.date <= `${year}-12-31`),
    ...nextYear.filter((holiday) => holiday.date >= `${year + 1}-01-01` && holiday.date <= end),
  ];
}

@Injectable()
export class HolidaysService {
  constructor(
    @InjectRepository(HolidayEntity)
    private readonly holidaysRepository: Repository<HolidayEntity>,
  ) {}

  async fetchHolidays(year: number, city: string) {
    return fetchHolidays(year, city, this.repositoryPort, (targetYear) =>
      this.fetchHolidayApi(targetYear),
    );
  }

  async getHolidays(year: number, city: string) {
    return getHolidays(year, city, this.repositoryPort, (targetYear) =>
      this.fetchHolidayApi(targetYear),
    );
  }

  async getPeriodHolidays(year: number, city: string) {
    return getPeriodHolidays(year, city, this.repositoryPort, (targetYear) =>
      this.fetchHolidayApi(targetYear),
    );
  }

  async createCustomHoliday(year: number, city: string, date: string, name: string) {
    const existing = await this.holidaysRepository.findOne({
      where: { year, city, date },
    });
    if (existing) {
      throw new Error(`Ya existe un festivo para el ${date}`);
    }

    const dayOfWeek = new Date(date + 'T00:00:00').getDay();
    if (dayOfWeek === 0) {
      throw new Error('El domingo siempre es festivo y no se puede marcar manualmente');
    }

    const entity = this.holidaysRepository.create({
      year,
      city,
      date,
      name,
      source: 'manual',
    });
    await this.holidaysRepository.save(entity);
    return this.holidaysRepository.find({
      where: { year, city },
      order: { date: 'ASC' },
    });
  }

  async deleteCustomHoliday(year: number, city: string, date: string) {
    const existing = await this.holidaysRepository.findOne({
      where: { year, city, date },
    });
    if (!existing) {
      throw new Error(`No se ha encontrado ningún festivo para el ${date}`);
    }
    if (existing.special) {
      throw new Error('Los festivos especiales de sanidad no se pueden eliminar');
    }
    if (existing.source !== 'manual') {
      throw new Error('Solo se pueden eliminar los festivos creados manualmente');
    }

    await this.holidaysRepository.remove(existing);
    return this.holidaysRepository.find({
      where: { year, city },
      order: { date: 'ASC' },
    });
  }

  private readonly repositoryPort: HolidayRepositoryPort = {
    findCached: async (year, city) =>
      this.holidaysRepository.find({
        where: { year, city },
        order: { date: 'ASC' },
      }),
    upsertMany: async (items) => {
      if (items.length === 0) {
        return;
      }

      // Insert único e idempotente: dos peticiones concurrentes con la caché vacía
      // llegan aquí a la vez, y el INSERT IGNORE evita que la segunda viole
      // la constraint única (year, city, date). Al no pisar la fila existente, un
      // festivo 'manual' sobrevive a un refresco desde la API.
      await this.holidaysRepository
        .createQueryBuilder()
        .insert()
        .into(HolidayEntity)
        .values(
          items.map((item) => ({ ...item, source: 'api' as const, special: item.special ?? false })),
        )
        .orIgnore()
        // En MySQL TypeORM relee las filas insertadas por id tras el INSERT; las ignoradas no
        // tienen id y esa relectura falla ("entity id is not set"). No se usan los valores devueltos.
        .updateEntity(false)
        .execute();

      // Una fila que ya existía (p. ej. un festivo manual) no se pisa, pero si su fecha es
      // un festivo especial de sanidad se marca como tal.
      const specialItems = items.filter((item) => item.special);
      if (specialItems.length > 0) {
        await this.holidaysRepository.update(
          {
            year: specialItems[0].year,
            city: specialItems[0].city,
            date: In(specialItems.map((item) => item.date)),
          },
          { special: true },
        );
      }
    },
  };

  private async fetchHolidayApi(year: number): Promise<HolidayApiItem[]> {
    const baseUrl = process.env.HOLIDAY_API_URL ?? 'https://date.nager.at/api/v3';
    const response = await fetch(`${baseUrl}/PublicHolidays/${year}/ES`);
    if (!response.ok) {
      throw new Error(await response.text());
    }

    return (await response.json()) as HolidayApiItem[];
  }
}
