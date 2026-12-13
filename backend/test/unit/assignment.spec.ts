import { DEFAULT_SHIFT_CONFIG, ShiftConfig } from '../../src/scheduling/shift-config';
import {
  AC_POOL_4,
  AP_POOL_17,
  AP_POOL_5,
  AP_POOL_8,
  HOLIDAYS_2026,
  YEAR_2026,
  toHolidaySet,
} from '../helpers/fixtures';

import {
  computeDoctorsPerDay,
  generateRota,
  generateRotas,
  refuerzosForDay,
} from '../../src/scheduling/assignment.service';
import { addDays, toIsoDate } from '../../src/common/date.utils';
import { classifyDay, classifyPeriod } from '../../src/holidays/holidays.service';
import { PreviousPeriod, PreviousPeriodRota } from '../../src/scheduling/continuation';
import { DayAssignment, DoctorInput, RotaSchedule } from '../../src/scheduling/scheduling.types';

describe('Assignment domain', () => {
  const dayClassifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);
  const totalYearlyHours = dayClassifications.reduce((sum, day) => sum + day.durationHours, 0);

  it('computes doctors per day for AC and AP pools', () => {
    expect(computeDoctorsPerDay('AC', AC_POOL_4.length, totalYearlyHours)).toBe(1);
    expect(computeDoctorsPerDay('AC', 5, totalYearlyHours)).toBe(2);
    expect(computeDoctorsPerDay('AP', 10, totalYearlyHours)).toBe(1);
  });

  it('keeps AC and AP generation independent', () => {
    const acRota = generateRota(YEAR_2026, 'AC', AC_POOL_4, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const apRota = generateRota(YEAR_2026, 'AP', AP_POOL_8, dayClassifications, DEFAULT_SHIFT_CONFIG);

    expect(acRota.rotaType).toBe('AC');
    expect(apRota.rotaType).toBe('AP');
    expect(acRota.schedule).toHaveLength(365);
    expect(apRota.schedule).toHaveLength(365);
  });

  it('enforces the hard minimum hours and rest-day rule', () => {
    const rota = generateRota(YEAR_2026, 'AC', AC_POOL_4, dayClassifications, DEFAULT_SHIFT_CONFIG);

    for (const doctor of rota.stats.doctors) {
      expect(doctor.totalHours).toBeGreaterThanOrEqual(1620);
    }

    const scheduleByDate = new Map(rota.schedule.map((day) => [day.date.toISOString().slice(0, 10), day]));
    for (const day of rota.schedule) {
      const nextDate = new Date(day.date);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      const nextKey = nextDate.toISOString().slice(0, 10);
      const nextDay = scheduleByDate.get(nextKey);
      if (!nextDay) {
        continue;
      }

      const todayDoctors = new Set(day.doctors.map((doctor) => doctor.doctorId));
      const tomorrowDoctors = new Set(nextDay.doctors.map((doctor) => doctor.doctorId));
      const overlap = [...todayDoctors].filter((id) => tomorrowDoctors.has(id));
      expect(overlap).toHaveLength(0);
    }
  });

  it('applies AC shift durations and times per day type', () => {
    const rota = generateRota(YEAR_2026, 'AC', AC_POOL_4, dayClassifications, DEFAULT_SHIFT_CONFIG);

    expect(
      rota.schedule.every((day) => {
        if (day.dayType === 'holiday') {
          return day.durationHours === 23 && day.shiftStart === '09:00' && day.shiftEnd === '08:00+1';
        }
        if (day.dayType === 'saturday') {
          return day.durationHours === 18 && day.shiftStart === '15:00' && day.shiftEnd === '09:00+1';
        }
        return day.durationHours === 17 && day.shiftStart === '15:00' && day.shiftEnd === '08:00+1';
      }),
    ).toBe(true);
  });
});

describe('AP rota — guardia AP y refuerzos del día', () => {
  const isoDate = (day: { date: Date }) => day.date.toISOString().slice(0, 10);
  const refuerzos = (day: { doctors: { role?: string; durationHours?: number }[] }) =>
    day.doctors.filter((doctor) => doctor.role === 'refuerzo');
  const guardias = (day: { doctors: { role?: string }[] }) =>
    day.doctors.filter((doctor) => doctor.role !== 'refuerzo');
  // Días del periodo 2026-2027 con dos refuerzos: los festivos especiales de sanidad y los
  // festivos cuyo día anterior también es festivo (domingo incluido).
  const DOS_REFUERZOS_PERIODO_2026 = [
    '2026-04-03', // Viernes Santo, tras Jueves Santo
    '2026-08-16', // domingo, tras el sábado festivo de la Asunción
    '2026-10-12', // lunes, tras domingo
    '2026-11-02', // lunes, tras domingo
    '2026-12-07', // lunes, tras domingo
    '2026-12-08', // martes, tercer festivo seguido
    '2026-12-24', // especial
    '2026-12-25', // especial y segundo festivo seguido: siguen siendo dos
    '2026-12-31', // especial
    '2027-01-01', // especial, tras el 31 de diciembre del mismo periodo
    '2027-01-06', // especial
  ];

  const dayClassifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);

  // La guardia AP ya no comparte horario con el refuerzo: antes de 2027 coincide con la
  // guardia AC (17h laborable, 18h sábado, 23h festivo); el refuerzo sigue en 7h/12h
  // (comprobado en `pone dos/un refuerzo...` y en `generateRotas 2026 — la guardia AP
  // coincide con la guardia AC`).
  it('asigna la guardia AP de 17h laborable y 18h sábado, igual que la AC', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const weekdays = rota.schedule.filter((day) => day.dayType === 'weekday');
    const saturdays = rota.schedule.filter((day) => day.dayType === 'saturday');

    expect(weekdays.length).toBeGreaterThan(0);
    expect(saturdays.length).toBeGreaterThan(0);
    expect(
      weekdays.every(
        (day) => day.durationHours === 17 && day.shiftStart === '15:00' && day.shiftEnd === '08:00+1',
      ),
    ).toBe(true);
    expect(
      saturdays.every(
        (day) => day.durationHours === 18 && day.shiftStart === '15:00' && day.shiftEnd === '09:00+1',
      ),
    ).toBe(true);
  });

  it('aplica la guardia AP de 23h en todos los festivos (09:00–08:00+1), igual que la AC', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const holidayDays = rota.schedule.filter((day) => day.dayType === 'holiday');

    expect(holidayDays.length).toBeGreaterThan(0);
    for (const day of holidayDays) {
      expect(day.durationHours).toBe(23);
      expect(day.shiftStart).toBe('09:00');
      expect(day.shiftEnd).toBe('08:00+1');
    }
  });

  it('cada día tiene una guardia AP y al menos un refuerzo, con profesionales distintos', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, dayClassifications, DEFAULT_SHIFT_CONFIG);

    for (const day of rota.schedule) {
      expect(guardias(day)).toHaveLength(1);
      expect(refuerzos(day).length).toBeGreaterThanOrEqual(1);
      expect(new Set(day.doctors.map((doctor) => doctor.doctorId)).size).toBe(day.doctors.length);
    }
  });

  it('pone dos refuerzos sólo en los festivos especiales y en los precedidos de otro festivo', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const doubled = rota.schedule.filter((day) => refuerzos(day).length === 2);

    expect(doubled.map(isoDate)).toEqual(DOS_REFUERZOS_PERIODO_2026);
    expect(rota.schedule.every((day) => refuerzos(day).length <= 2)).toBe(true);
  });

  it('pone un único refuerzo en los festivos aislados y en el primero de una serie', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const byDate = new Map(rota.schedule.map((day) => [isoDate(day), day]));

    // Domingo aislado, primer festivo de un par y domingo previo a un lunes festivo.
    for (const date of ['2026-02-08', '2026-04-02', '2026-10-11', '2026-12-06']) {
      expect(byDate.get(date)?.dayType).toBe('holiday');
      expect(refuerzos(byDate.get(date)!)).toHaveLength(1);
    }
  });

  it('los festivos especiales cuentan como festivo aunque la API no los traiga', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, classifyPeriod(YEAR_2026, toHolidaySet([]), DEFAULT_SHIFT_CONFIG), DEFAULT_SHIFT_CONFIG);
    const byDate = new Map(rota.schedule.map((day) => [isoDate(day), day]));

    for (const date of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2027-01-06']) {
      expect(byDate.get(date)?.dayType).toBe('holiday');
      // Guardia AP (como la AC): 23h. El refuerzo, 12h (comprobado más abajo).
      expect(byDate.get(date)?.durationHours).toBe(23);
      const refuerzosDelDia = refuerzos(byDate.get(date)!);
      expect(refuerzosDelDia).toHaveLength(2);
      for (const refuerzo of refuerzosDelDia) {
        expect(refuerzo.durationHours).toBe(12);
      }
    }
  });

  it('cuenta el día anterior al periodo (31 de enero) para el segundo festivo consecutivo', () => {
    // Periodo 2025-2026 (antes de 2027, sin configuración): el viernes 31 de enero de 2025 se
    // marca como festivo y el sábado 1 de febrero también; sólo el día anterior al periodo
    // hace del 1 de febrero un segundo festivo consecutivo.
    const days2025 = classifyPeriod(2025, toHolidaySet([new Date('2025-02-01')]), DEFAULT_SHIFT_CONFIG);
    const dayBeforePeriod = classifyDay(new Date('2025-01-31'), toHolidaySet([new Date('2025-01-31')]), DEFAULT_SHIFT_CONFIG);
    const rota = generateRota(2025, 'AP', AP_POOL_8, days2025, DEFAULT_SHIFT_CONFIG, dayBeforePeriod);
    const byDate = new Map(rota.schedule.map((day) => [isoDate(day), day]));

    expect(refuerzos(byDate.get('2025-02-01')!)).toHaveLength(2);
    expect(refuerzos(byDate.get('2025-02-02')!)).toHaveLength(2); // domingo tras festivo
    expect(refuerzos(byDate.get('2025-02-03')!)).toHaveLength(1);

    const withoutDayBefore = generateRota(2025, 'AP', AP_POOL_8, days2025, DEFAULT_SHIFT_CONFIG);
    expect(refuerzos(withoutDayBefore.schedule[0])).toHaveLength(1);
  });

  it('el 1 de enero, tras el 31 de diciembre festivo especial del mismo periodo, lleva 2 refuerzos aunque la configuración diga 1', () => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.special_holiday.refuerzos = 1;
    const days2027 = classifyPeriod(2027, new Set(), config);
    const rota = generateRota(2027, 'AP', AP_POOL_8, days2027, config);
    const byDate = new Map(rota.schedule.map((day) => [isoDate(day), day]));

    expect(refuerzos(byDate.get('2027-12-31')!)).toHaveLength(1);
    expect(refuerzos(byDate.get('2028-01-01')!)).toHaveLength(2);
  });

  // Antes de corregir el horario de la guardia AP (usaba el de refuerzo, 7h/12h, un error
  // histórico) el grupo real de 17 nunca superaba las 425h/año. Con la guardia AP igual
  // que la AC (17h/18h/23h) ese mismo grupo ya no basta: el cuadrante se genera igual
  // (restricción blanda) pero con el aviso de grupo demasiado pequeño.
  it('con el grupo real de 17, la guardia AP corregida hace que el cuadrante avise de superar las 425h', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);

    const capacity = rota.schedule.reduce(
      (sum, day) =>
        sum +
        day.doctors.reduce((total, doctor) => total + (doctor.durationHours ?? day.durationHours), 0),
      0,
    );
    const excesses = rota.stats.doctors.map((doctor) => Math.max(0, doctor.totalHours - doctor.targetHours));
    const excessHours = excesses.reduce((sum, value) => sum + value, 0);
    expect(excessHours).toBe(capacity - 17 * 425);

    expect(rota.warnings).toHaveLength(1);
    expect(rota.warnings[0]).toMatch(/demasiado pequeño para AP/);
    expect(rota.warnings[0]).toContain(`${capacity}h`);
    expect(rota.warnings[0]).toContain(`al menos ${Math.ceil(capacity / 425)} profesionales`);
    expect(rota.warnings[0]).toContain('17 profesionales quedan por encima del máximo de 425h');
    expect(rota.warnings[0]).toContain(`sobran ${excessHours}h en total`);
    expect(rota.doctorsPerDay).toBe(1);
  });

  it('reparte guardias y refuerzos AP por igual entre los profesionales', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const guardiaCounts = rota.stats.doctors.map(
      (doctor) =>
        doctor.shiftsWeekday + doctor.shiftsSaturday + doctor.shiftsSundayHoliday - doctor.shiftsRefuerzo,
    );
    const refuerzoCounts = rota.stats.doctors.map((doctor) => doctor.shiftsRefuerzo);

    expect(Math.max(...guardiaCounts) - Math.min(...guardiaCounts)).toBeLessThanOrEqual(2);
    expect(Math.max(...refuerzoCounts) - Math.min(...refuerzoCounts)).toBeLessThanOrEqual(2);
  });

  it('genera el cuadrante con un aviso cuando el pool AP es demasiado pequeño para el máximo', () => {
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, dayClassifications, DEFAULT_SHIFT_CONFIG);

    expect(rota.schedule).toHaveLength(365);
    // Suma por profesional (`durationHours` propio del refuerzo, si no el de la guardia del
    // día): con la guardia AP y el refuerzo en horarios distintos, `day.durationHours *
    // day.doctors.length` ya no vale (contaría el refuerzo con las horas de la guardia).
    const capacity = rota.schedule.reduce(
      (sum, day) =>
        sum +
        day.doctors.reduce((total, doctor) => total + (doctor.durationHours ?? day.durationHours), 0),
      0,
    );
    const excesses = rota.stats.doctors.map((doctor) =>
      Math.max(0, doctor.totalHours - doctor.targetHours),
    );
    const excessHours = excesses.reduce((sum, value) => sum + value, 0);
    expect(excessHours).toBe(capacity - 8 * 425);

    expect(rota.warnings).toHaveLength(1);
    expect(rota.warnings[0]).toMatch(/demasiado pequeño para AP/);
    expect(rota.warnings[0]).toContain(`${capacity}h`);
    expect(rota.warnings[0]).toContain(`al menos ${Math.ceil(capacity / 425)} profesionales`);
    expect(rota.warnings[0]).toContain('8 profesionales quedan por encima del máximo de 425h');
    expect(rota.warnings[0]).toContain(`sobran ${excessHours}h en total`);
  });

  it('rechaza un pool AP que no cubre guardia y dos refuerzos con descanso', () => {
    expect(() => generateRota(YEAR_2026, 'AP', AP_POOL_5, dayClassifications, DEFAULT_SHIFT_CONFIG)).toThrow(
      /demasiado pequeño para AP. Se necesitan al menos 6 profesionales/i,
    );
  });
});

describe('refuerzosForDay', () => {
  const dayOf = (iso: string, holidays: string[] = []) =>
    classifyDay(new Date(`${iso}T00:00:00.000Z`), new Set(holidays.map((h) => new Date(`${h}T00:00:00.000Z`))), DEFAULT_SHIFT_CONFIG);

  it('1 refuerzo en laborables, sábados y festivos aislados', () => {
    expect(refuerzosForDay(dayOf('2026-03-10'), dayOf('2026-03-09'), DEFAULT_SHIFT_CONFIG)).toBe(1);
    expect(refuerzosForDay(dayOf('2026-03-14'), dayOf('2026-03-13'), DEFAULT_SHIFT_CONFIG)).toBe(1);
    expect(refuerzosForDay(dayOf('2026-03-15'), dayOf('2026-03-14'), DEFAULT_SHIFT_CONFIG)).toBe(1);
  });

  it('2 refuerzos en el segundo de dos festivos consecutivos', () => {
    expect(refuerzosForDay(dayOf('2026-03-16', ['2026-03-16']), dayOf('2026-03-15'), DEFAULT_SHIFT_CONFIG)).toBe(2);
  });

  it('2 refuerzos en los festivos especiales de sanidad, nunca más', () => {
    for (const iso of ['2026-01-01', '2026-01-06', '2026-12-24', '2026-12-25', '2026-12-31']) {
      const previous = dayOf(new Date(Date.parse(`${iso}T00:00:00.000Z`) - 86400000).toISOString().slice(0, 10));
      expect(refuerzosForDay(dayOf(iso), previous, DEFAULT_SHIFT_CONFIG)).toBe(2);
    }
  });

  it('sin día anterior, el 2 de enero festivo sigue al 1 de enero especial', () => {
    // 2021 (antes de 2027): si fuera 2027 el sábado ya daría 2 por la regla del sábado y
    // la prueba dejaría de ejercitar el cálculo del día anterior por defecto.
    expect(refuerzosForDay(dayOf('2021-01-02', ['2021-01-02']), undefined, DEFAULT_SHIFT_CONFIG)).toBe(2);
  });

  it('2027: la configuración por defecto da 1 refuerzo el sábado, festivo o no', () => {
    expect(refuerzosForDay(dayOf('2027-02-06'), dayOf('2027-02-05'), DEFAULT_SHIFT_CONFIG)).toBe(1);
    expect(refuerzosForDay(dayOf('2027-05-01', ['2027-05-01']), dayOf('2027-04-30'), DEFAULT_SHIFT_CONFIG)).toBe(1);
  });

  it('2027: el número de refuerzos de cada categoría sale de la configuración', () => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.saturday.refuerzos = 2;
    config.weekday.refuerzos = 2;
    config.special_holiday.refuerzos = 1;
    expect(refuerzosForDay(dayOf('2027-02-06'), dayOf('2027-02-05'), config)).toBe(2);
    expect(refuerzosForDay(dayOf('2027-02-02'), dayOf('2027-02-01'), config)).toBe(2);
    expect(refuerzosForDay(dayOf('2027-02-05'), dayOf('2027-02-04'), config)).toBe(1);
    expect(refuerzosForDay(dayOf('2027-12-25'), dayOf('2027-12-24'), config)).toBe(2); // segundo festivo consecutivo
    expect(refuerzosForDay(dayOf('2027-12-24'), dayOf('2027-12-23'), config)).toBe(1);
  });

  it('2027: el segundo de dos festivos consecutivos lleva 2 aunque la configuración diga 1', () => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.holiday.refuerzos = 1;
    expect(refuerzosForDay(dayOf('2027-10-12', ['2027-10-12', '2027-10-13']), dayOf('2027-10-11'), config)).toBe(1);
    expect(refuerzosForDay(dayOf('2027-10-13', ['2027-10-12', '2027-10-13']), dayOf('2027-10-12', ['2027-10-12', '2027-10-13']), config)).toBe(2);
  });

  it('2027: un festivo especial lleva lo que diga la configuración (2 por defecto)', () => {
    expect(refuerzosForDay(dayOf('2027-12-25'), dayOf('2027-12-24'), DEFAULT_SHIFT_CONFIG)).toBe(2);
  });

  it('2027: el domingo tras un sábado normal lleva 1 refuerzo; tras uno festivo, 2', () => {
    expect(refuerzosForDay(dayOf('2027-02-07'), dayOf('2027-02-06'), DEFAULT_SHIFT_CONFIG)).toBe(1);
    expect(refuerzosForDay(dayOf('2027-05-02'), dayOf('2027-05-01', ['2027-05-01']), DEFAULT_SHIFT_CONFIG)).toBe(2);
  });

  it('2026: el sábado normal sigue llevando 1 refuerzo (sin la regla de 2027)', () => {
    expect(refuerzosForDay(dayOf('2026-01-03'), dayOf('2026-01-02'), DEFAULT_SHIFT_CONFIG)).toBe(1);
  });

  it('enero de 2027 es del periodo 2026-2027: no usa la configuración del equipo', () => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.saturday.refuerzos = 2;
    expect(refuerzosForDay(dayOf('2027-01-30'), dayOf('2027-01-29'), config)).toBe(1);
    expect(refuerzosForDay(dayOf('2027-02-06'), dayOf('2027-02-05'), config)).toBe(2);
  });
});

describe('generateRotas — AC y AP en una sola generación', () => {
  const dayClassifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const { ac, ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);
  const acByDate = new Map(ac.schedule.map((day) => [iso(day.date), day]));
  const apByDate = new Map(ap.schedule.map((day) => [iso(day.date), day]));
  const acRefuerzoCount = (date: string) =>
    acByDate.get(date)!.doctors.filter((doctor) => doctor.role === 'refuerzo').length;

  it('cada día hay una guardia AC, una guardia AP y los refuerzos que tocan', () => {
    for (const [index, day] of dayClassifications.entries()) {
      const date = iso(day.date);
      const acDay = acByDate.get(date)!;
      const apDay = apByDate.get(date)!;
      const totalRefuerzos =
        acDay.doctors.filter((doctor) => doctor.role === 'refuerzo').length +
        apDay.doctors.filter((doctor) => doctor.role === 'refuerzo').length;

      expect(acDay.doctors.filter((doctor) => doctor.role === 'guardia')).toHaveLength(1);
      expect(apDay.doctors.filter((doctor) => doctor.role === 'guardia')).toHaveLength(1);
      expect(totalRefuerzos).toBe(refuerzosForDay(day, dayClassifications[index - 1], DEFAULT_SHIFT_CONFIG));
    }
  });

  it('un AC hace refuerzo el día anterior a una de sus guardias, en el mismo mes y con horario AP', () => {
    let total = 0;
    for (const day of ac.schedule) {
      for (const doctor of day.doctors.filter((ref) => ref.role === 'refuerzo')) {
        total += 1;
        const next = acByDate.get(addDays(iso(day.date), 1))!;
        const previous = acByDate.get(addDays(iso(day.date), -1));
        expect(next.doctors).toContainEqual(expect.objectContaining({ doctorId: doctor.doctorId, role: 'guardia' }));
        expect(next.date.getUTCMonth()).toBe(day.date.getUTCMonth());
        expect(previous?.doctors.some((ref) => ref.doctorId === doctor.doctorId) ?? false).toBe(false);
        expect(doctor.durationHours).toBe(day.dayType === 'holiday' ? 12 : 7);
        expect(doctor.shiftEnd).toBe('22:00');
      }
    }
    expect(total).toBeGreaterThan(0);
  });

  it('con los refuerzos, todos los AC llegan a 135h cada mes', () => {
    expect(ac.warnings).toEqual([]);
    for (const doctor of ac.stats.doctors) {
      for (let month = 1; month <= 12; month += 1) {
        expect(doctor.monthlyHours[String(month)]).toBeGreaterThanOrEqual(135);
      }
      expect(doctor.totalHours).toBeGreaterThanOrEqual(1620);
    }
  });

  it('los refuerzos que hace un AC se descuentan de los de AP ese día', () => {
    const date = ac.schedule.find((day) => day.doctors.some((ref) => ref.role === 'refuerzo'))!;
    const key = iso(date.date);
    expect(acRefuerzoCount(key)).toBe(1);
    expect(apByDate.get(key)!.doctors.filter((doctor) => doctor.role === 'refuerzo')).toHaveLength(
      refuerzosForDay(date, undefined, DEFAULT_SHIFT_CONFIG) - 1,
    );
  });

  it('cuenta las horas del refuerzo AC en sus estadísticas', () => {
    const doctor = ac.stats.doctors[0];
    const fromSchedule = ac.schedule.reduce(
      (sum, day) =>
        sum +
        day.doctors
          .filter((ref) => ref.doctorId === doctor.doctorId)
          .reduce((total, ref) => total + (ref.durationHours ?? day.durationHours), 0),
      0,
    );
    expect(doctor.totalHours).toBe(fromSchedule);
    expect(ac.stats.doctors.reduce((sum, item) => sum + item.shiftsRefuerzo, 0)).toBeGreaterThan(0);
  });

  it('respeta el descanso en AP: nadie repite al día siguiente ni hace guardia y refuerzo el mismo día', () => {
    for (const day of ap.schedule) {
      const next = apByDate.get(addDays(iso(day.date), 1));
      const today = new Set(day.doctors.map((doctor) => doctor.doctorId));
      expect(today.size).toBe(day.doctors.length);
      for (const doctor of next?.doctors ?? []) {
        expect(today.has(doctor.doctorId)).toBe(false);
      }
    }
  });

  it('avisa de los meses que un AC no puede completar por falta de hueco', () => {
    const largePool = Array.from({ length: 8 }, (_, index) => ({
      id: `ac-${index}`,
      name: `Dr. AC ${index}`,
      department: 'Medicina General',
    }));
    const rotas = generateRotas(YEAR_2026, largePool, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);

    expect(rotas.ac.warnings).toHaveLength(2);
    expect(rotas.ac.warnings[0]).toMatch(/demasiado grande para AC/);
    expect(rotas.ac.warnings[1]).toMatch(/^No hay hueco para más refuerzos y algunos profesionales AC quedan por debajo de 135h en el mes: /);
    expect(rotas.ac.warnings[1]).toMatch(/Dr\. AC \d \(enero, faltan \d+h\)/);
  });

  it('avisa de los meses sin hueco en el orden del periodo: febrero primero y enero el último', () => {
    const largePool = Array.from({ length: 8 }, (_, index) => ({
      id: `ac-${index}`,
      name: `Dr. AC ${index}`,
      department: 'Medicina General',
    }));
    const rotas = generateRotas(YEAR_2026, largePool, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const months = [...rotas.ac.warnings[1].matchAll(/\((\p{L}+), faltan/gu)].map((match) => match[1]);
    const periodOrder = [
      'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
      'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre', 'enero',
    ];

    expect(months[0]).toBe('febrero');
    expect(months[months.length - 1]).toBe('enero');
    expect([...new Set(months)]).toEqual(periodOrder);
  });
});

describe('generateRotas periodo 2026-2027 — la guardia AP coincide con la guardia AC', () => {
  const dayClassifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);

  it('la guardia AP tiene las mismas horas e inicio/fin que la AC: 17h laborable, 18h sábado, 23h festivo', () => {
    const { ac, ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const acByDate = new Map(ac.schedule.map((day) => [toIsoDate(day.date), day]));
    const apByDate = new Map(ap.schedule.map((day) => [toIsoDate(day.date), day]));

    for (const day of dayClassifications) {
      const date = toIsoDate(day.date);
      const acDay = acByDate.get(date)!;
      const apDay = apByDate.get(date)!;

      // La guardia AP ya no se transforma: comparte horas e inicio/fin con la AC.
      expect(apDay.durationHours).toBe(acDay.durationHours);
      expect(apDay.shiftStart).toBe(acDay.shiftStart);
      expect(apDay.shiftEnd).toBe(acDay.shiftEnd);

      // También en enero de 2027: el periodo 2026-2027 usa los horarios antiguos en todos sus días.
      if (day.dayType === 'holiday') {
        expect(acDay.durationHours).toBe(23);
      } else if (day.dayType === 'saturday') {
        expect(acDay.durationHours).toBe(18);
      } else {
        expect(acDay.durationHours).toBe(17);
      }
    }
  });

  it('los refuerzos de 2026 siguen con 7h laborable/sábado y 12h festivo, 1 por sábado normal', () => {
    const { ac, ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);
    const acByDate = new Map(ac.schedule.map((day) => [toIsoDate(day.date), day]));
    const apByDate = new Map(ap.schedule.map((day) => [toIsoDate(day.date), day]));

    for (const day of [...ac.schedule, ...ap.schedule]) {
      for (const refuerzo of day.doctors.filter((doctor) => doctor.role === 'refuerzo')) {
        const expectedHours = day.dayType === 'holiday' ? 12 : 7;
        expect(refuerzo.durationHours).toBe(expectedHours);
        expect(refuerzo.shiftStart).toBe(expectedHours === 12 ? '10:00' : '15:00');
        expect(refuerzo.shiftEnd).toBe('22:00');
      }
    }

    // Sin la regla de 2027, un sábado normal (no festivo) sigue llevando un único refuerzo.
    for (const day of dayClassifications) {
      if (day.dayType !== 'saturday') {
        continue;
      }
      const date = toIsoDate(day.date);
      const refuerzos =
        acByDate.get(date)!.doctors.filter((doctor) => doctor.role === 'refuerzo').length +
        apByDate.get(date)!.doctors.filter((doctor) => doctor.role === 'refuerzo').length;
      expect(refuerzos).toBe(1);
    }
  });
});

describe('generateRotas periodo 2027-2028 — horarios nuevos', () => {
  const days2027 = classifyPeriod(2027, new Set(), DEFAULT_SHIFT_CONFIG);

  it('los sábados llevan 1 refuerzo de 12h y nunca hay más de 2; la guardia AP comparte horario con la AC', () => {
    const { ac, ap } = generateRotas(2027, AC_POOL_4, AP_POOL_17, days2027, DEFAULT_SHIFT_CONFIG);
    const acByDate = new Map(ac.schedule.map((day) => [toIsoDate(day.date), day]));
    const apByDate = new Map(ap.schedule.map((day) => [toIsoDate(day.date), day]));

    for (const day of days2027) {
      const date = toIsoDate(day.date);
      const acDay = acByDate.get(date)!;
      const apDay = apByDate.get(date)!;
      const refuerzos = [...acDay.doctors, ...apDay.doctors].filter(
        (doctor) => doctor.role === 'refuerzo',
      );

      expect(refuerzos.length).toBeLessThanOrEqual(2);
      if (day.date.getUTCDay() === 6 && !day.publicHoliday) {
        expect(refuerzos).toHaveLength(1);
        expect(refuerzos[0].durationHours).toBe(12);
        expect(refuerzos[0].shiftStart).toBe('10:00');
        expect(refuerzos[0].shiftEnd).toBe('22:00');
      }

      // La guardia AP ya no se transforma y comparte horas e inicio/fin con la AC.
      expect(apDay.durationHours).toBe(acDay.durationHours);
      expect(apDay.shiftStart).toBe(acDay.shiftStart);
      expect(apDay.shiftEnd).toBe(acDay.shiftEnd);
    }

    // 2027-02-05 es viernes y 2027-02-06 es sábado; el 2028-01-29 es sábado del mismo periodo.
    expect(acByDate.get('2027-02-05')!.durationHours).toBe(18);
    expect(apByDate.get('2027-02-05')!.durationHours).toBe(18);
    expect(acByDate.get('2027-02-06')!.durationHours).toBe(24);
    expect(apByDate.get('2027-02-06')!.durationHours).toBe(24);
    expect(acByDate.get('2028-01-29')!.durationHours).toBe(24);
  });

  it('con la configuración del equipo, los refuerzos de sábado duran lo configurado y pasan a 2 si así se pide', () => {
    const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
    config.saturday.refuerzo = { start: '09:00', end: '15:00' };
    config.saturday.refuerzos = 2;
    const days = classifyPeriod(2027, new Set(), config);
    const { ac, ap } = generateRotas(2027, AC_POOL_4, AP_POOL_17, days, config);

    let saturdays = 0;
    ap.schedule.forEach((day, index) => {
      if (day.date.getUTCDay() !== 6 || day.specialHoliday) {
        return;
      }
      saturdays += 1;
      const refuerzos = [...day.doctors, ...ac.schedule[index].doctors].filter((doctor) => doctor.role === 'refuerzo');
      expect(refuerzos).toHaveLength(2);
      for (const refuerzo of refuerzos) {
        expect(refuerzo).toMatchObject({ durationHours: 6, shiftStart: '09:00', shiftEnd: '15:00' });
      }
    });
    expect(saturdays).toBeGreaterThan(40);
  });

  it('los refuerzos AC reservados (planAcRefuerzos) llevan el horario de refuerzo 2027 del día', () => {
    const { ac } = generateRotas(2027, AC_POOL_4, AP_POOL_17, days2027, DEFAULT_SHIFT_CONFIG);
    let checked = 0;
    for (const day of ac.schedule) {
      for (const doctor of day.doctors.filter((ref) => ref.role === 'refuerzo')) {
        checked += 1;
        const expectedHours = day.date.getUTCDay() === 6 || day.dayType === 'holiday' ? 12 : 7;
        expect(doctor.durationHours).toBe(expectedHours);
        expect(doctor.shiftStart).toBe(expectedHours === 12 ? '10:00' : '15:00');
        expect(doctor.shiftEnd).toBe('22:00');
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('AC rota — cobertura fija y validación de pool', () => {
  const dayClassifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);

  it('asigna exactamente 1 AC primary por día independientemente del tamaño del pool', () => {
    const largePool = [
      ...AC_POOL_4,
      { id: 'doc-005', name: 'Dr. Romero', department: 'Cardio' },
      { id: 'doc-006', name: 'Dr. Diaz', department: 'Cardio' },
      { id: 'doc-007', name: 'Dr. Iglesias', department: 'Cardio' },
      { id: 'doc-008', name: 'Dr. Marin', department: 'Cardio' },
    ];

    const rota = generateRota(YEAR_2026, 'AC', largePool, dayClassifications, DEFAULT_SHIFT_CONFIG);

    for (const day of rota.schedule) {
      expect(day.doctors).toHaveLength(1);
    }
    expect(rota.warnings).toHaveLength(1);
    expect(rota.warnings[0]).toMatch(/demasiado grande para AC/);
    expect(rota.warnings[0]).toContain('8 profesionales quedan por debajo del mínimo de 1620h');
    for (const doctor of rota.stats.doctors) {
      expect(doctor.hoursVsTarget).toBeLessThan(0);
    }
  });

  it('mantiene 1 AC primary por día con pool factible', () => {
    const rota = generateRota(YEAR_2026, 'AC', AC_POOL_4, dayClassifications, DEFAULT_SHIFT_CONFIG);

    for (const day of rota.schedule) {
      expect(day.doctors).toHaveLength(1);
    }
    expect(rota.doctorsPerDay).toBe(1);
  });
});

describe('Continuidad con el periodo anterior', () => {
  const days2025 = classifyPeriod(2025, new Set(), DEFAULT_SHIFT_CONFIG);
  const days2026 = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);
  // 31 de enero de 2026: el último día del periodo anterior es el día anterior al periodo.
  const dayBefore2026 = days2025[days2025.length - 1];

  // Lo que persistiría el servicio: orden del grupo (el de la petición) y filas por fecha y orden de inserción.
  const toPreviousRota = (rota: RotaSchedule, pool: DoctorInput[]): PreviousPeriodRota => ({
    poolOrder: pool,
    assignments: rota.schedule.flatMap((day) =>
      day.doctors.map((entry) => ({
        date: toIsoDate(day.date),
        doctorId: entry.doctorId,
        role: entry.role ?? 'guardia',
      })),
    ),
  });
  const firstYear = generateRotas(2025, AC_POOL_4, AP_POOL_17, days2025, DEFAULT_SHIFT_CONFIG);
  const previousPeriod: PreviousPeriod = {
    days: days2025,
    ac: toPreviousRota(firstYear.ac, AC_POOL_4),
    ap: toPreviousRota(firstYear.ap, AP_POOL_17),
  };
  const doctorsOn = (rota: RotaSchedule, date: string, role?: string) =>
    (rota.schedule.find((day) => toIsoDate(day.date) === date)?.doctors ?? [])
      .filter((entry) => !role || (entry.role ?? 'guardia') === role)
      .map((entry) => entry.doctorId);

  it('con continuidad sólo para AC, el grupo AP se asigna en el orden recibido', () => {
    const { ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, dayBefore2026, {
      days: days2025,
      ac: previousPeriod.ac,
    });
    const withoutPrevious = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, dayBefore2026);
    expect(ap.schedule.map((day) => day.doctors.map((entry) => entry.doctorId))).toEqual(
      withoutPrevious.ap.schedule.map((day) => day.doctors.map((entry) => entry.doctorId)),
    );
  });

  it('sin profesionales en común con el periodo anterior no hay continuación y todo sigue el orden recibido', () => {
    const otherPool = AC_POOL_4.map((doctor) => ({ ...doctor, id: `otro-${doctor.id}` }));
    const { ac } = generateRotas(YEAR_2026, otherPool, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, dayBefore2026, {
      days: days2025,
      ac: previousPeriod.ac,
    });
    const withoutPrevious = generateRotas(YEAR_2026, otherPool, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, dayBefore2026);
    expect(ac.schedule.map((day) => day.doctors[0].doctorId)).toEqual(
      withoutPrevious.ac.schedule.map((day) => day.doctors[0].doctorId),
    );
  });

  it('con el grupo en otro orden que el periodo anterior, se asigna en el nuevo y la guardia del 1-2 es la siguiente en él', () => {
    const reordered = [...AC_POOL_4].reverse();
    const second = generateRotas(YEAR_2026, reordered, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, dayBefore2026, previousPeriod);
    const order = reordered.map((doctor) => doctor.id);

    const last = doctorsOn(firstYear.ac, '2026-01-31', 'guardia')[0];
    const expected = order[(order.indexOf(last) + 1) % order.length];
    expect(doctorsOn(second.ac, '2026-02-01', 'guardia')).toEqual([expected]);
    expect(second.ac.stats.doctors.map((doctor) => doctor.doctorId)).toEqual(order);
  });

  it('encadenar dos periodos: mismo grupo, la guardia AC del 1-2 es la del siguiente al del 31-1 y nadie del 31-1 repite', () => {
    const first = generateRotas(2025, AC_POOL_4, AP_POOL_17, days2025, DEFAULT_SHIFT_CONFIG);
    const chained: PreviousPeriod = {
      days: days2025,
      ac: toPreviousRota(first.ac, AC_POOL_4),
      ap: toPreviousRota(first.ap, AP_POOL_17),
    };
    const second = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, dayBefore2026, chained);

    expect(second.ac.stats.doctors.map((doctor) => doctor.doctorId)).toEqual(AC_POOL_4.map((doctor) => doctor.id));
    expect(second.ap.stats.doctors.map((doctor) => doctor.doctorId)).toEqual(AP_POOL_17.map((doctor) => doctor.id));

    for (const [previousRota, rota] of [[first.ac, second.ac], [first.ap, second.ap]] as const) {
      const worked = doctorsOn(previousRota, '2026-01-31');
      const working = doctorsOn(rota, '2026-02-01');
      expect(working.filter((id) => worked.includes(id))).toEqual([]);
    }

    const order = AC_POOL_4.map((doctor) => doctor.id);
    const last = doctorsOn(first.ac, '2026-01-31', 'guardia')[0];
    const expected = order[(order.indexOf(last) + 1) % order.length];
    expect(doctorsOn(second.ac, '2026-02-01', 'guardia')).toEqual([expected]);
  });
});

describe('generateRotas — orden del grupo', () => {
  const dayClassifications = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const firstGuardia = (schedule: DayAssignment[]) =>
    schedule[0].doctors.find((doctor) => doctor.role === 'guardia')!.doctorId;
  const rotatedBy = (pool: DoctorInput[], shift: number) => [...pool.slice(shift), ...pool.slice(0, shift)];

  it('es determinista: dos ejecuciones dan el mismo resultado', () => {
    const runs = [1, 2].map(() => generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG));
    expect(runs[0].ac.schedule).toEqual(runs[1].ac.schedule);
    expect(runs[0].ap.schedule).toEqual(runs[1].ap.schedule);
  });

  it('empieza el periodo por el primero del grupo recibido, en AC y en AP', () => {
    const { ac, ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);
    expect(firstGuardia(ac.schedule)).toBe(AC_POOL_4[0].id);
    expect(firstGuardia(ap.schedule)).toBe(AP_POOL_17[0].id);

    const reversed = generateRotas(
      YEAR_2026, [...AC_POOL_4].reverse(), [...AP_POOL_17].reverse(), dayClassifications, DEFAULT_SHIFT_CONFIG,
    );
    expect(firstGuardia(reversed.ac.schedule)).toBe(AC_POOL_4[AC_POOL_4.length - 1].id);
    expect(firstGuardia(reversed.ap.schedule)).toBe(AP_POOL_17[AP_POOL_17.length - 1].id);
  });

  it('las estadísticas conservan el orden recibido del grupo', () => {
    const reversedAc = [...AC_POOL_4].reverse();
    const { ac, ap } = generateRotas(YEAR_2026, reversedAc, AP_POOL_17, dayClassifications, DEFAULT_SHIFT_CONFIG);
    expect(ac.stats.doctors.map((doctor) => doctor.doctorId)).toEqual(reversedAc.map((doctor) => doctor.id));
    expect(ap.stats.doctors.map((doctor) => doctor.doctorId)).toEqual(AP_POOL_17.map((doctor) => doctor.id));
  });

  const permutations: Array<[string, (pool: DoctorInput[]) => DoctorInput[]]> = [
    ['original', (pool) => pool],
    ['invertido', (pool) => [...pool].reverse()],
    ['rotado en 1', (pool) => rotatedBy(pool, 1)],
    ['rotado a la mitad', (pool) => rotatedBy(pool, Math.floor(pool.length / 2))],
  ];

  describe('con cualquier orden, cumple las reglas', () => {
    it.each(permutations)('orden %s', (_name, permute) => {
      const { ac, ap } = generateRotas(
        YEAR_2026,
        permute(AC_POOL_4),
        permute(AP_POOL_17),
        dayClassifications, DEFAULT_SHIFT_CONFIG,
      );

      expect(ac.warnings).toEqual([]);
      // El grupo real de 17 AP supera las 425h/año con la guardia AP corregida (era
      // 7h/12h, el horario del refuerzo, por error) sea cual sea el orden: el aviso de
      // grupo demasiado pequeño no depende del orden, sólo las reglas de más abajo
      // (horas mínimas AC, descanso AP).
      expect(ap.warnings).toHaveLength(1);
      expect(ap.warnings[0]).toMatch(/demasiado pequeño para AP/);
      for (const doctor of ac.stats.doctors) {
        for (let month = 1; month <= 12; month += 1) {
          expect(doctor.monthlyHours[String(month)]).toBeGreaterThanOrEqual(135);
        }
      }
      const apByDate = new Map(ap.schedule.map((day) => [iso(day.date), day]));
      for (const day of ap.schedule) {
        const today = new Set(day.doctors.map((doctor) => doctor.doctorId));
        expect(today.size).toBe(day.doctors.length);
        for (const doctor of apByDate.get(addDays(iso(day.date), 1))?.doctors ?? []) {
          expect(today.has(doctor.doctorId)).toBe(false);
        }
      }
    });
  });
});

describe('generateRotas: vacaciones', () => {
  const days2026 = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);
  const datesFrom = (startIso: string, count: number): string[] =>
    Array.from({ length: count }, (_, i) => addDays(startIso, i));
  const vacationsOf = (entries: Record<string, string[]>): Map<string, Set<string>> =>
    new Map(Object.entries(entries).map(([doctorId, dates]) => [doctorId, new Set(dates)]));
  const onVacationAssignments = (rota: RotaSchedule, vacations: Map<string, Set<string>>) =>
    rota.schedule.flatMap((day) =>
      day.doctors
        .filter((ref) => vacations.get(ref.doctorId)?.has(toIsoDate(day.date)))
        .map((ref) => `${toIsoDate(day.date)} ${ref.doctorId} ${ref.role}`),
    );

  it('todo el periodo: nadie tiene guardia AC, guardia AP ni refuerzo (AP o AC) en sus días de vacaciones', () => {
    const vacations = vacationsOf({
      ...Object.fromEntries(AC_POOL_4.map((doctor, index) => [doctor.id, datesFrom(`2026-0${index * 2 + 2}-03`, 15)])),
      ...Object.fromEntries(AP_POOL_17.map((doctor, index) => [doctor.id, datesFrom(addDays('2026-02-05', index * 20), 15)])),
    });
    const { ac, ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, undefined, undefined, vacations);

    expect(onVacationAssignments(ac, vacations)).toEqual([]);
    expect(onVacationAssignments(ap, vacations)).toEqual([]);
    expect(ac.schedule.some((day) => day.doctors.some((ref) => ref.role === 'refuerzo'))).toBe(true);
    // Siempre hay alguien disponible: cada día sigue con su guardia AC (de un AC o cubierta por
    // un AP), su guardia AP y sus refuerzos.
    let covered = 0;
    for (const [index, day] of ac.schedule.entries()) {
      const apDay = ap.schedule[index];
      const acGuardias = day.doctors.filter((ref) => ref.role === 'guardia').length;
      const apCovers = apDay.doctors.filter((ref) => ref.role === 'guardia_ac').length;
      expect(acGuardias + apCovers).toBe(1);
      covered += apCovers;
      expect(apDay.doctors.filter((ref) => ref.role === 'guardia')).toHaveLength(1);
      expect(
        [...day.doctors, ...apDay.doctors].filter((ref) => ref.role === 'refuerzo').length,
      ).toBe(refuerzosForDay(days2026[index], days2026[index - 1], DEFAULT_SHIFT_CONFIG));
    }
    expect(covered).toBeGreaterThan(0);
    expect(ac.warnings.join(' ')).not.toMatch(/sin cubrir/);
    expect(ap.warnings.join(' ')).not.toMatch(/sin cubrir/);
  });

  it('planAcRefuerzos no pone un refuerzo AC en un día de vacaciones del profesional', () => {
    const plain = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG);
    const acRefuerzos = plain.ac.schedule.flatMap((day) =>
      day.doctors.filter((ref) => ref.role === 'refuerzo').map((ref) => ({ date: toIsoDate(day.date), doctorId: ref.doctorId })),
    );
    const { date, doctorId } = acRefuerzos[0];
    const vacations = vacationsOf({ [doctorId]: [date] });

    const { ac } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, undefined, undefined, vacations);

    expect(ac.schedule.find((day) => toIsoDate(day.date) === date)!.doctors.map((ref) => ref.doctorId)).not.toContain(doctorId);
  });

  it('si todo el grupo AC está de vacaciones un mes, AP cubre sus guardias, sin aviso de turnos sin cubrir, y la falta de horas no se atribuye al tamaño del grupo', () => {
    const away = datesFrom('2026-08-03', 30);
    const vacations = vacationsOf(Object.fromEntries(AC_POOL_4.map((doctor) => [doctor.id, away])));
    const { ac, ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, undefined, undefined, vacations);

    for (const date of away) {
      expect(ac.schedule.find((day) => toIsoDate(day.date) === date)!.doctors).toEqual([]);
      expect(
        ap.schedule.find((day) => toIsoDate(day.date) === date)!.doctors.filter((ref) => ref.role === 'guardia_ac'),
      ).toHaveLength(1);
    }
    expect([...ac.warnings, ...ap.warnings].join(' ')).not.toMatch(/sin cubrir/);
    // Faltan horas por las vacaciones, no porque el grupo sea demasiado grande para la cobertura del año:
    // las guardias AC que cubre AP siguen contando como cobertura AC del año.
    expect(ac.warnings).toContainEqual(expect.stringMatching(/^4 profesionales quedan por debajo del mínimo de 1620h/));
    expect(ac.warnings.join(' ')).not.toMatch(/demasiado grande/);
  });

  it('avisa, en plural y por fecha, de los turnos sin cubrir si tampoco hay AP disponibles, sin contar en AP la guardia AC', () => {
    const away = datesFrom('2026-08-03', 3);
    const vacations = vacationsOf(
      Object.fromEntries([...AC_POOL_4, ...AP_POOL_17].map((doctor) => [doctor.id, away])),
    );
    const { ac, ap } = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, undefined, undefined, vacations);

    expect(ac.warnings).toContain(
      `Quedan 3 turnos de AC sin cubrir porque no hay profesionales disponibles por vacaciones: ${away.map((date) => `${date} (guardia)`).join(', ')}.`,
    );
    expect(ap.warnings).toContain(
      `Quedan 6 turnos de AP sin cubrir porque no hay profesionales disponibles por vacaciones: ${away.map((date) => `${date} (guardia), ${date} (refuerzo)`).join(', ')}.`,
    );
  });

  it('el hueco de un refuerzo AP queda al final del día, con la guardia cubierta, y se avisa como refuerzo', () => {
    // Siete de los ocho AP de vacaciones el martes 4 de agosto: sólo queda uno para la guardia.
    const vacations = vacationsOf(Object.fromEntries(AP_POOL_8.slice(1).map((doctor) => [doctor.id, ['2026-08-04']])));
    const rota = generateRota(YEAR_2026, 'AP', AP_POOL_8, days2026, DEFAULT_SHIFT_CONFIG, undefined, vacations);

    const day = rota.schedule.find((entry) => toIsoDate(entry.date) === '2026-08-04')!;
    expect(day.doctors).toEqual([expect.objectContaining({ doctorId: AP_POOL_8[0].id, role: 'guardia' })]);
    expect(rota.warnings).toContain(
      'Queda 1 turno de AP sin cubrir porque no hay profesionales disponibles por vacaciones: 2026-08-04 (refuerzo).',
    );
    expect(rota.stats.doctors.find((doctor) => doctor.doctorId === AP_POOL_8[0].id)!.totalHours).toBeGreaterThan(0);
  });

  it('el periodo siguiente continúa la cadencia AC aunque los últimos días del anterior fueran huecos cubiertos por AP', () => {
    const days2025 = classifyPeriod(2025, new Set(), DEFAULT_SHIFT_CONFIG);
    const toPrevious = (rota: RotaSchedule, poolOrder: DoctorInput[]): PreviousPeriodRota => ({
      poolOrder,
      assignments: rota.schedule.flatMap((day) =>
        day.doctors.map((ref) => ({ date: toIsoDate(day.date), doctorId: ref.doctorId, role: ref.role ?? 'guardia' })),
      ),
    });
    const acGuardias = (rota: RotaSchedule) =>
      rota.schedule.map((day) => day.doctors.find((ref) => ref.role === 'guardia')?.doctorId);
    const vacations = vacationsOf(Object.fromEntries(AC_POOL_4.map((doctor) => [doctor.id, ['2026-01-30', '2026-01-31']])));
    const withGaps = generateRotas(2025, AC_POOL_4, AP_POOL_17, days2025, DEFAULT_SHIFT_CONFIG, undefined, undefined, vacations);
    const plain = generateRotas(2025, AC_POOL_4, AP_POOL_17, days2025, DEFAULT_SHIFT_CONFIG);
    expect(withGaps.ac.schedule.slice(-2).map((day) => day.doctors)).toEqual([[], []]);

    const next = (previous: RotaSchedule) =>
      generateRotas(
        YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG, days2025[days2025.length - 1],
        { days: days2025, ac: toPrevious(previous, AC_POOL_4) },
      );

    // Los huecos avanzan la rueda AC igual que si las guardias se hubieran hecho.
    expect(acGuardias(next(withGaps.ac).ac)).toEqual(acGuardias(next(plain.ac).ac));
  });
});

describe('generateRotas: guardia AC cubierta por AP', () => {
  const days2026 = classifyPeriod(YEAR_2026, toHolidaySet(HOLIDAYS_2026), DEFAULT_SHIFT_CONFIG);
  const vacationsOf = (entries: Record<string, string[]>): Map<string, Set<string>> =>
    new Map(Object.entries(entries).map(([doctorId, dates]) => [doctorId, new Set(dates)]));
  const dayOf = (rota: RotaSchedule, date: string) => rota.schedule.find((day) => toIsoDate(day.date) === date)!;
  const withRole = (day: DayAssignment, role: string) => day.doctors.filter((ref) => ref.role === role);
  const plain = generateRotas(YEAR_2026, AC_POOL_4, AP_POOL_17, days2026, DEFAULT_SHIFT_CONFIG);
  // Martes 10 de marzo: el AC al que le toca la guardia se va de vacaciones ese día.
  const date = '2026-03-10';
  const acAway = withRole(dayOf(plain.ac, date), 'guardia')[0].doctorId;
  const generateWith = (entries: Record<string, string[]>, apPool: DoctorInput[] = AP_POOL_17) =>
    generateRotas(YEAR_2026, AC_POOL_4, apPool, days2026, DEFAULT_SHIFT_CONFIG, undefined, undefined, vacationsOf(entries));

  it('la rueda AC no adelanta al siguiente AC: el resto conserva exactamente sus guardias', () => {
    const { ac } = generateWith({ [acAway]: [date] });

    expect(withRole(dayOf(ac, date), 'guardia')).toEqual([]);
    const guardias = (rota: RotaSchedule) =>
      rota.schedule.map((day) => `${toIsoDate(day.date)} ${withRole(day, 'guardia').map((ref) => ref.doctorId).join()}`);
    expect(guardias(ac)).toEqual(guardias(plain.ac).map((line) => (line.startsWith(date) ? `${date} ` : line)));
  });

  it('la cubre el siguiente de la rueda de guardias AP, tras la guardia AP y antes de los refuerzos, con el horario de la guardia', () => {
    const { ac, ap } = generateWith({ [acAway]: [date] });
    const apDay = dayOf(ap, date);
    const acRefuerzos = withRole(dayOf(ac, date), 'refuerzo').length;

    expect(apDay.doctors.map((ref) => ref.role)).toEqual([
      'guardia',
      'guardia_ac',
      ...Array(refuerzosForDay(apDay, dayOf(ap, addDays(date, -1)), DEFAULT_SHIFT_CONFIG) - acRefuerzos).fill('refuerzo'),
    ]);
    const [cover] = withRole(apDay, 'guardia_ac');
    expect(cover.durationHours ?? apDay.durationHours).toBe(apDay.durationHours);
    expect(cover.shiftStart ?? apDay.shiftStart).toBe(apDay.shiftStart);
    // Gasta su turno AP: es quien, sin el hueco, habría hecho la guardia AP del día siguiente.
    const nextDate = addDays(date, 1);
    expect(cover.doctorId).toBe(withRole(dayOf(plain.ap, nextDate), 'guardia')[0].doctorId);
    expect(withRole(dayOf(ap, nextDate), 'guardia')[0].doctorId).not.toBe(cover.doctorId);
    expect([...ac.warnings, ...ap.warnings].join(' ')).not.toMatch(/sin cubrir/);
  });

  it('cuenta como horas de guardia del AP que la cubre', () => {
    const { ap } = generateWith({ [acAway]: [date] });
    const guardiaHours = (rota: RotaSchedule) => rota.stats.doctors.reduce((sum, doctor) => sum + doctor.guardiaHours, 0);
    const [cover] = withRole(dayOf(ap, date), 'guardia_ac');
    const coverStats = ap.stats.doctors.find((doctor) => doctor.doctorId === cover.doctorId)!;

    expect(guardiaHours(ap)).toBe(guardiaHours(plain.ap) + dayOf(ap, date).durationHours);
    expect(coverStats.guardiaHours + coverStats.refuerzoHours).toBe(coverStats.totalHours);
  });

  it('la cobertura va antes que los refuerzos AP: si sólo quedan dos AP, el refuerzo queda sin cubrir', () => {
    const apAway = AP_POOL_8.slice(2).map((doctor) => doctor.id);
    const { ac, ap } = generateWith(
      { [acAway]: [date], ...Object.fromEntries(apAway.map((doctorId) => [doctorId, [date]])) },
      AP_POOL_8,
    );

    expect(dayOf(ap, date).doctors.map((ref) => ref.role)).toEqual(['guardia', 'guardia_ac']);
    expect(ap.warnings).toContain(
      `Queda 1 turno de AP sin cubrir porque no hay profesionales disponibles por vacaciones: ${date} (refuerzo).`,
    );
    expect(ac.warnings.join(' ')).not.toMatch(/sin cubrir/);
  });

  it('si AP no puede cubrirla, avisa en AC del turno sin cubrir y AP no la cuenta como suya', () => {
    const apAway = AP_POOL_8.slice(1).map((doctor) => doctor.id);
    const { ac, ap } = generateWith(
      { [acAway]: [date], ...Object.fromEntries(apAway.map((doctorId) => [doctorId, [date]])) },
      AP_POOL_8,
    );

    expect(dayOf(ap, date).doctors.map((ref) => ref.role)).toEqual(['guardia']);
    expect(ac.warnings).toContain(
      `Queda 1 turno de AC sin cubrir porque no hay profesionales disponibles por vacaciones: ${date} (guardia).`,
    );
    expect(ap.warnings).toContain(
      `Queda 1 turno de AP sin cubrir porque no hay profesionales disponibles por vacaciones: ${date} (refuerzo).`,
    );
  });

  it('el tamaño mínimo del grupo AP no cuenta la cobertura', () => {
    // 24 de diciembre, festivo especial: guardia AP, cobertura y dos refuerzos con 6 AP (el mínimo).
    const christmasEve = '2026-12-24';
    const acOnChristmasEve = withRole(dayOf(plain.ac, christmasEve), 'guardia')[0].doctorId;
    const apPool6 = AP_POOL_8.slice(0, 6);

    const { ap } = generateWith({ [acOnChristmasEve]: [christmasEve] }, apPool6);
    expect(withRole(dayOf(ap, christmasEve), 'guardia_ac')).toHaveLength(1);
    expect(() => generateWith({ [acOnChristmasEve]: [christmasEve] }, AP_POOL_5)).toThrow(
      'Se necesitan al menos 6 profesionales',
    );
  });
});
