import {
  daysToRanges,
  formatRange,
  formatShortDate,
  isOnVacation,
  mergeUploadedVacations,
  vacationDaysInPeriod,
} from './vacations';
import { Doctor } from '../models/doctor.model';

describe('vacations utils', () => {
  describe('vacationDaysInPeriod', () => {
    it('expande los periodos del periodo en fechas ISO, ambos extremos incluidos', () => {
      const days = vacationDaysInPeriod([{ start: '2026-08-01', end: '2026-08-03' }], 2026);
      expect([...days]).toEqual(['2026-08-01', '2026-08-02', '2026-08-03']);
    });

    it('recorta los periodos que cruzan los límites del periodo y descarta los de fuera', () => {
      const days = vacationDaysInPeriod(
        [
          { start: '2026-01-30', end: '2026-02-02' },
          { start: '2027-01-30', end: '2027-02-02' },
          { start: '2025-03-01', end: '2025-03-05' },
        ],
        2026,
      );
      expect([...days].sort()).toEqual(['2026-02-01', '2026-02-02', '2027-01-30', '2027-01-31']);
    });

    it('incluye enero del año siguiente y excluye enero del año de inicio', () => {
      const days = vacationDaysInPeriod([{ start: '2026-12-31', end: '2027-01-02' }, { start: '2026-01-05', end: '2026-01-06' }], 2026);
      expect([...days]).toEqual(['2026-12-31', '2027-01-01', '2027-01-02']);
    });

    it('sin periodos devuelve un conjunto vacío', () => {
      expect(vacationDaysInPeriod([], 2026).size).toBe(0);
    });
  });

  describe('daysToRanges', () => {
    it('agrupa días consecutivos y ordena el resultado', () => {
      expect(daysToRanges(['2026-08-05', '2026-08-03', '2026-08-04', '2026-08-10'])).toEqual([
        { start: '2026-08-03', end: '2026-08-05' },
        { start: '2026-08-10', end: '2026-08-10' },
      ]);
    });

    it('une los días a ambos lados de un cambio de mes y de año', () => {
      expect(daysToRanges(['2026-12-31', '2027-01-01', '2026-08-31', '2026-09-01'])).toEqual([
        { start: '2026-08-31', end: '2026-09-01' },
        { start: '2026-12-31', end: '2027-01-01' },
      ]);
    });

    it('ignora los duplicados y acepta una lista vacía', () => {
      expect(daysToRanges(['2026-08-01', '2026-08-01'])).toEqual([{ start: '2026-08-01', end: '2026-08-01' }]);
      expect(daysToRanges([])).toEqual([]);
    });
  });

  describe('isOnVacation', () => {
    const ranges = [
      { start: '2026-08-03', end: '2026-08-05' },
      { start: '2026-08-10', end: '2026-08-10' },
    ];

    it('incluye ambos extremos', () => {
      expect(isOnVacation(ranges, '2026-08-03')).toBe(true);
      expect(isOnVacation(ranges, '2026-08-05')).toBe(true);
      expect(isOnVacation(ranges, '2026-08-10')).toBe(true);
    });

    it('es falso fuera de los periodos y sin periodos', () => {
      expect(isOnVacation(ranges, '2026-08-06')).toBe(false);
      expect(isOnVacation(ranges, '2026-08-02')).toBe(false);
      expect(isOnVacation([], '2026-08-03')).toBe(false);
    });
  });

  describe('formatRange', () => {
    it('abrevia un periodo dentro de un mes', () => {
      expect(formatRange({ start: '2026-08-02', end: '2026-08-16' })).toBe('2–16 ago · 15 días');
    });

    it('usa el singular para un solo día', () => {
      expect(formatRange({ start: '2026-08-05', end: '2026-08-05' })).toBe('5 ago · 1 día');
    });

    it('nombra los dos meses cuando el periodo los cruza', () => {
      expect(formatRange({ start: '2026-08-30', end: '2026-09-01' })).toBe('30 ago – 1 sep · 3 días');
    });
  });

  describe('formatShortDate', () => {
    it('da el día y el mes abreviado', () => {
      expect(formatShortDate('2026-08-05')).toBe('5 ago');
      expect(formatShortDate('2026-12-24')).toBe('24 dic');
    });
  });

  describe('mergeUploadedVacations', () => {
    const vac = [{ start: '2026-08-01', end: '2026-08-10' }];
    const current: Doctor[] = [
      { id: 'a', name: 'Dra. A', department: 'X', rota_type: 'AC', vacations: vac },
      { id: 'b', name: 'Dr. B', department: 'X', rota_type: 'AP', vacations: vac },
      { id: 'c', name: 'Dr. C', department: 'X', rota_type: 'AP', vacations: [] },
      { id: 'd', name: 'Dr. D', department: 'X', rota_type: 'AP' },
    ];

    it('traslada las vacaciones sólo cuando coinciden id y nombre', () => {
      const uploaded: Doctor[] = [
        { id: 'a', name: 'Dra. A', department: 'Otro', rota_type: 'AP' },
        { id: 'b', name: 'Dr. Distinto', department: 'X', rota_type: 'AP' },
        { id: 'z', name: 'Dr. Z', department: 'X', rota_type: 'AC' },
      ];
      const result = mergeUploadedVacations(current, uploaded);
      expect(result.doctors).toEqual([
        { id: 'a', name: 'Dra. A', department: 'Otro', rota_type: 'AP', vacations: vac },
        { id: 'b', name: 'Dr. Distinto', department: 'X', rota_type: 'AP' },
        { id: 'z', name: 'Dr. Z', department: 'X', rota_type: 'AC' },
      ]);
      expect(result.lostCount).toBe(1);
    });

    it('no cuenta como perdidos a quienes no tenían vacaciones y no añade el campo', () => {
      const uploaded: Doctor[] = [{ id: 'c', name: 'Dr. C', department: 'X', rota_type: 'AP' }];
      const result = mergeUploadedVacations(current, uploaded);
      expect(result.doctors).toEqual(uploaded);
      expect('vacations' in result.doctors[0]).toBe(false);
      expect(result.lostCount).toBe(2);
    });

    it('con la lista actual vacía no pierde nada', () => {
      const uploaded: Doctor[] = [{ id: 'a', name: 'Dra. A', department: 'X', rota_type: 'AC' }];
      expect(mergeUploadedVacations([], uploaded)).toEqual({ doctors: uploaded, lostCount: 0 });
    });
  });
});
