import { DEFAULT_SHIFT_CONFIG } from '../../src/scheduling/shift-config';
import {
  PreviousAssignment,
  PreviousYearRota,
  buildWheelContinuation,
} from '../../src/scheduling/continuation';
import { classifyYear } from '../../src/holidays/holidays.service';
import { DoctorInput } from '../../src/scheduling/scheduling.types';

const doctor = (id: string, name = `Dr. ${id}`): DoctorInput => ({
  id,
  name,
  department: 'Medicina General',
});
const doctors = (...ids: string[]): DoctorInput[] => ids.map((id) => doctor(id));

// Diciembre de 2025: 24 (mié) y 25 (jue) festivos especiales, 26 (vie) laborable, 27 sábado,
// 28 domingo normal, 29 (lun) y 30 (mar) laborables, 31 (mié) festivo especial.
const previousDays = classifyYear(2025, new Set(), DEFAULT_SHIFT_CONFIG);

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
const previousRota = (order: DoctorInput[], assignments: PreviousAssignment[]): PreviousYearRota => ({
  poolOrder: order,
  assignments,
});

const build = (
  rotaType: Parameters<typeof buildWheelContinuation>[0],
  previous: PreviousYearRota,
  days: typeof previousDays,
  pool: DoctorInput[],
) => {
  const result = buildWheelContinuation(rotaType, previous, days, pool);
  if (!result) {
    throw new Error('se esperaba una continuación');
  }
  return result;
};

describe('buildWheelContinuation', () => {
  const order = doctors('A', 'B', 'C', 'D', 'E');

  it('guardia apunta al siguiente a quien hizo la última guardia del año (31-12)', () => {
    const previous = previousRota(order, [
      guardia('2025-12-30', 'B'),
      guardia('2025-12-31', 'C'),
    ]);
    const result = build('AC', previous, previousDays, order);
    expect(result.guardia).toBe(3);
  });

  it('sin refuerzos, las ruedas de refuerzo quedan sin puntero', () => {
    const previous = previousRota(order, [guardia('2025-12-29', 'A')]);
    const result = build('AP', previous, previousDays, order);
    expect(result.guardia).toBe(1);
    expect(result.refuerzo).toEqual({});
    expect(result.refuerzo).toEqual({});
  });

  it('si el último profesional se fue, apunta al siguiente superviviente', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'C')]);
    const current = doctors('A', 'B', 'D', 'E');
    expect(build('AC', previous, previousDays, current).guardia).toBe(2);
  });

  it('si era el último del orden anterior y se fue, da la vuelta al primer superviviente', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'E')]);
    const current = [...doctors('A', 'B', 'C', 'D'), doctor('N1'), doctor('N2')];
    expect(build('AC', previous, previousDays, current).guardia).toBe(0);
  });

  it('si el último profesional sigue, apunta al siguiente en el orden actual, distinto del anterior', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'C')]);
    const current = doctors('E', 'D', 'C', 'B', 'A');
    expect(build('AC', previous, previousDays, current).guardia).toBe(3);
  });

  it('si el último profesional se fue, apunta al siguiente superviviente del orden anterior, en su posición actual', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'B')]);
    const current = doctors('E', 'D', 'A');
    expect(build('AC', previous, previousDays, current).guardia).toBe(1);
  });

  it('si el último profesional se fue y le seguían otros que también se fueron, salta hasta un superviviente', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'C')]);
    const current = doctors('B', 'A');
    expect(build('AC', previous, previousDays, current).guardia).toBe(1);
  });

  it('sin profesionales en común con el orden anterior no hay nada que continuar', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'C')]);
    expect(buildWheelContinuation('AC', previous, previousDays, doctors('X', 'Y'))).toBeUndefined();
  });

  it('si era el último superviviente y no hay nuevos, apunta a 0', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'E')]);
    expect(build('AC', previous, previousDays, order).guardia).toBe(0);
  });

  it('si el último profesional no estaba en el grupo del año anterior pero sí en el actual, apunta al siguiente', () => {
    const previous = previousRota(doctors('A', 'B', 'C'), [guardia('2025-12-31', 'N1')]);
    const current = [...doctors('A', 'B', 'C'), doctor('N1'), doctor('N2')];
    expect(build('AC', previous, previousDays, current).guardia).toBe(4);
  });

  it('si el último profesional no está en ningún grupo, la rueda queda sin puntero', () => {
    const previous = previousRota(order, [guardia('2025-12-31', 'Z')]);
    const result = build('AC', previous, previousDays, order);
    expect(result.guardia).toBeUndefined();
  });

  describe('refuerzos', () => {
    it('AP: la última fila de refuerzo de cada rueda; con dos el mismo día gana la última', () => {
      const previous = previousRota(order, [
        refuerzo('2025-12-29', 'A'),
        refuerzo('2025-12-27', 'B'),
        refuerzo('2025-12-31', 'C'),
        refuerzo('2025-12-31', 'D'),
        guardia('2025-12-31', 'E'),
      ]);
      const result = build('AP', previous, previousDays, order);
      expect(result.refuerzo).toEqual({ weekday: 1, saturday: 2, holiday: 4 });
      expect(result.guardia).toBe(0);
    });

    it('AC: refuerzo queda vacío aunque haya filas de refuerzo', () => {
      const previous = previousRota(order, [refuerzo('2025-12-29', 'A'), guardia('2025-12-30', 'B')]);
      expect(build('AC', previous, previousDays, order).refuerzo).toEqual({});
    });
  });

  it('restingOnFirstDay son los profesionales con filas el 31-12 (guardia o refuerzo)', () => {
    const previous = previousRota(order, [
      guardia('2025-12-30', 'A'),
      guardia('2025-12-31', 'B'),
      refuerzo('2025-12-31', 'D'),
    ]);
    const result = build('AP', previous, previousDays, order);
    expect([...result.restingOnFirstDay].sort()).toEqual(['B', 'D']);
  });

  describe('guardias AC cubiertas por AP', () => {
    it('AP: la cobertura cuenta como uso de la rueda de guardias, después de la guardia AP del día', () => {
      const previous = previousRota(order, [
        guardia('2025-12-31', 'B'),
        guardiaAc('2025-12-31', 'C'),
        refuerzo('2025-12-31', 'D'),
      ]);
      const result = build('AP', previous, previousDays, order);
      expect(result.guardia).toBe(3);
      // No es un refuerzo: la rueda de festivos (31-12, festivo especial) sólo ve a D.
      expect(result.refuerzo).toEqual({ holiday: 4 });
      expect([...result.restingOnFirstDay].sort()).toEqual(['B', 'C', 'D']);
    });

    it('AC: la rueda avanza además un puesto por cada día del final del año sin guardia AC (huecos)', () => {
      const previous = previousRota(order, [
        guardia('2025-12-28', 'A'),
        guardia('2025-12-29', 'B'),
        // 30 y 31: huecos cubiertos por AP; el 30 un AC hizo un refuerzo.
        refuerzo('2025-12-30', 'D'),
      ]);
      expect(build('AC', previous, previousDays, order).guardia).toBe(4);
    });

    it('AC: los huecos se suman en el grupo actual, dando la vuelta', () => {
      const previous = previousRota(order, [guardia('2025-12-29', 'D')]);
      expect(build('AC', previous, previousDays, doctors('A', 'B', 'C', 'D')).guardia).toBe(2);
    });

    it('AC: un cuadrante sin huecos (anterior al cambio) da el mismo puntero que siempre', () => {
      const previous = previousRota(order, [guardia('2025-12-30', 'B'), guardia('2025-12-31', 'C')]);
      expect(build('AC', previous, previousDays, order).guardia).toBe(3);
    });

    it('AP: sin huecos en la rueda de guardias AP, un final de año sin guardia AP no adelanta el puntero', () => {
      const previous = previousRota(order, [guardia('2025-12-29', 'A')]);
      expect(build('AP', previous, previousDays, order).guardia).toBe(1);
    });
  });
});
