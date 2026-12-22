import { DEFAULT_SHIFT_CONFIG, ShiftConfig } from '../../src/scheduling/shift-config';
import {
  PreviousAssignment,
  PreviousPeriodRota,
  buildWheelContinuation,
} from '../../src/scheduling/continuation';
import { classifyPeriod } from '../../src/holidays/holidays.service';
import { DoctorInput } from '../../src/scheduling/scheduling.types';

const doctor = (id: string, name = `Dr. ${id}`): DoctorInput => ({
  id,
  name,
  department: 'Medicina General',
});
const doctors = (...ids: string[]): DoctorInput[] => ids.map((id) => doctor(id));

// Periodo 2023-2024, que termina el miércoles 31 de enero de 2024: 26 (vie) laborable, 27 sábado,
// 28 domingo normal, 29 (lun) y 30 (mar) laborables y 31 (mié) festivo (marcado aquí a propósito
// para que el último día del periodo vaya a la rueda de festivos).
const previousDays = classifyPeriod(2023, new Set([new Date('2024-01-31')]));

const guardia = (date: string, doctorId: string): PreviousAssignment => ({
  date,
  doctorId,
  role: 'guardia',
});
const refuerzo = (date: string, doctorId: string): PreviousAssignment => ({
  date,
  doctorId,
  role: 'refuerzo',
});
const guardiaAc = (date: string, doctorId: string): PreviousAssignment => ({
  date,
  doctorId,
  role: 'guardia_ac',
});
const previousRota = (order: DoctorInput[], assignments: PreviousAssignment[]): PreviousPeriodRota => ({
  poolOrder: order,
  assignments,
});

const build = (
  rotaType: Parameters<typeof buildWheelContinuation>[0],
  previous: PreviousPeriodRota,
  days: typeof previousDays,
  pool: DoctorInput[],
  shiftConfig: ShiftConfig = DEFAULT_SHIFT_CONFIG,
) => {
  const result = buildWheelContinuation(rotaType, previous, days, pool, shiftConfig);
  if (!result) {
    throw new Error('se esperaba una continuación');
  }
  return result;
};

describe('buildWheelContinuation', () => {
  const order = doctors('A', 'B', 'C', 'D', 'E');

  it('guardia apunta al siguiente a quien hizo la última guardia del periodo (31-01)', () => {
    const previous = previousRota(order, [
      guardia('2024-01-30', 'B'),
      guardia('2024-01-31', 'C'),
    ]);
    const result = build('AC', previous, previousDays, order);
    expect(result.guardia).toBe(3);
  });

  it('sin refuerzos, las ruedas de refuerzo quedan sin puntero', () => {
    const previous = previousRota(order, [guardia('2024-01-29', 'A')]);
    const result = build('AP', previous, previousDays, order);
    expect(result.guardia).toBe(1);
    expect(result.refuerzo).toEqual({});
    expect(result.refuerzo).toEqual({});
  });

  it('si el último profesional se fue, apunta al siguiente superviviente', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'C')]);
    const current = doctors('A', 'B', 'D', 'E');
    expect(build('AC', previous, previousDays, current).guardia).toBe(2);
  });

  it('si era el último del orden anterior y se fue, da la vuelta al primer superviviente', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'E')]);
    const current = [...doctors('A', 'B', 'C', 'D'), doctor('N1'), doctor('N2')];
    expect(build('AC', previous, previousDays, current).guardia).toBe(0);
  });

  it('si el último profesional sigue, apunta al siguiente en el orden actual, distinto del anterior', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'C')]);
    const current = doctors('E', 'D', 'C', 'B', 'A');
    expect(build('AC', previous, previousDays, current).guardia).toBe(3);
  });

  it('si el último profesional se fue, apunta al siguiente superviviente del orden anterior, en su posición actual', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'B')]);
    const current = doctors('E', 'D', 'A');
    expect(build('AC', previous, previousDays, current).guardia).toBe(1);
  });

  it('si el último profesional se fue y le seguían otros que también se fueron, salta hasta un superviviente', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'C')]);
    const current = doctors('B', 'A');
    expect(build('AC', previous, previousDays, current).guardia).toBe(1);
  });

  it('sin profesionales en común con el orden anterior no hay nada que continuar', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'C')]);
    expect(buildWheelContinuation('AC', previous, previousDays, doctors('X', 'Y'), DEFAULT_SHIFT_CONFIG)).toBeUndefined();
  });

  it('si era el último superviviente y no hay nuevos, apunta a 0', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'E')]);
    expect(build('AC', previous, previousDays, order).guardia).toBe(0);
  });

  it('si el último profesional no estaba en el grupo del periodo anterior pero sí en el actual, apunta al siguiente', () => {
    const previous = previousRota(doctors('A', 'B', 'C'), [guardia('2024-01-31', 'N1')]);
    const current = [...doctors('A', 'B', 'C'), doctor('N1'), doctor('N2')];
    expect(build('AC', previous, previousDays, current).guardia).toBe(4);
  });

  it('si el último profesional no está en ningún grupo, la rueda queda sin puntero', () => {
    const previous = previousRota(order, [guardia('2024-01-31', 'Z')]);
    const result = build('AC', previous, previousDays, order);
    expect(result.guardia).toBeUndefined();
  });

  describe('refuerzos', () => {
    it('AP: la última fila de refuerzo de cada rueda; con dos el mismo día gana la última', () => {
      const previous = previousRota(order, [
        refuerzo('2024-01-29', 'A'),
        refuerzo('2024-01-27', 'B'),
        refuerzo('2024-01-31', 'C'),
        refuerzo('2024-01-31', 'D'),
        guardia('2024-01-31', 'E'),
      ]);
      const result = build('AP', previous, previousDays, order);
      expect(result.refuerzo).toEqual({ weekday: 1, saturday: 2, holiday: 4 });
      expect(result.guardia).toBe(0);
    });

    it('AC: refuerzo queda vacío aunque haya filas de refuerzo', () => {
      const previous = previousRota(order, [refuerzo('2024-01-29', 'A'), guardia('2024-01-30', 'B')]);
      expect(build('AC', previous, previousDays, order).refuerzo).toEqual({});
    });
  });

  it('restingOnFirstDay son los profesionales con filas el 31-01 (guardia o refuerzo)', () => {
    const previous = previousRota(order, [
      guardia('2024-01-30', 'A'),
      guardia('2024-01-31', 'B'),
      refuerzo('2024-01-31', 'D'),
    ]);
    const result = build('AP', previous, previousDays, order);
    expect([...result.restingOnFirstDay].sort()).toEqual(['B', 'D']);
  });

  describe('guardias AC cubiertas por AP', () => {
    it('AP: la cobertura cuenta como uso de la rueda de guardias, después de la guardia AP del día', () => {
      const previous = previousRota(order, [
        guardia('2024-01-31', 'B'),
        guardiaAc('2024-01-31', 'C'),
        refuerzo('2024-01-31', 'D'),
      ]);
      const result = build('AP', previous, previousDays, order);
      expect(result.guardia).toBe(3);
      // No es un refuerzo: la rueda de festivos (31-01, festivo) sólo ve a D.
      expect(result.refuerzo).toEqual({ holiday: 4 });
      expect([...result.restingOnFirstDay].sort()).toEqual(['B', 'C', 'D']);
    });

    it('AC: la rueda avanza además un puesto por cada día del final del periodo sin guardia AC (huecos)', () => {
      const previous = previousRota(order, [
        guardia('2024-01-28', 'A'),
        guardia('2024-01-29', 'B'),
        // 30 y 31: huecos cubiertos por AP; el 30 un AC hizo un refuerzo.
        refuerzo('2024-01-30', 'D'),
      ]);
      expect(build('AC', previous, previousDays, order).guardia).toBe(4);
    });

    it('AC: los huecos se suman en el grupo actual, dando la vuelta', () => {
      const previous = previousRota(order, [guardia('2024-01-29', 'D')]);
      expect(build('AC', previous, previousDays, doctors('A', 'B', 'C', 'D')).guardia).toBe(2);
    });

    it('AC: un cuadrante sin huecos (anterior al cambio) da el mismo puntero que siempre', () => {
      const previous = previousRota(order, [guardia('2024-01-30', 'B'), guardia('2024-01-31', 'C')]);
      expect(build('AC', previous, previousDays, order).guardia).toBe(3);
    });

    it('AP: sin huecos en la rueda de guardias AP, un final de periodo sin guardia AP no adelanta el puntero', () => {
      const previous = previousRota(order, [guardia('2024-01-29', 'A')]);
      expect(build('AP', previous, previousDays, order).guardia).toBe(1);
    });
  });

  describe('varias guardias AC por día o ninguna (desde el periodo 2027-2028)', () => {
    // Periodo 2027-2028: termina el lunes 31 de enero de 2028; 29 sábado y 30 domingo.
    const days2027 = classifyPeriod(2027, new Set());
    const configWith = (edit: (config: ShiftConfig) => void): ShiftConfig => {
      const config = structuredClone(DEFAULT_SHIFT_CONFIG) as ShiftConfig;
      edit(config);
      return config;
    };
    const lastOnSaturday = previousRota(order, [guardia('2028-01-28', 'A'), guardia('2028-01-29', 'B')]);

    it('un día sin guardias AC configuradas no es un hueco', () => {
      const noWeekdays = configWith((config) => {
        config.sunday.ac = [];
        config.weekday.ac = [];
      });
      expect(build('AC', lastOnSaturday, days2027, order, noWeekdays).guardia).toBe(2);
      // Con la configuración por defecto, el domingo y el lunes sí serían huecos.
      expect(build('AC', lastOnSaturday, days2027, order).guardia).toBe(4);
    });

    it('un día con varias guardias AC sin cubrir avanza la rueda una vez por plaza', () => {
      const twoOnMonday = configWith((config) => {
        config.sunday.ac = [];
        config.weekday.ac = [{ start: '08:00', end: '14:00' }, { start: '14:00', end: '08:00' }];
      });
      expect(build('AC', lastOnSaturday, days2027, order, twoOnMonday).guardia).toBe(4);
    });
  });
});
