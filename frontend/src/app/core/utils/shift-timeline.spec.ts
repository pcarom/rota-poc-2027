import {
  adjustShift,
  barGeometry,
  differencesFromDefault,
  duration,
  joinList,
  pixelsToHours,
  rangeText,
  summary,
  toConfig,
  toDraft,
  validateDraft,
} from './shift-timeline';
import { defaultShiftConfig } from '../testing/default-shift-config';

const shift = (start: number, end: number) => ({ start, end });

describe('shift-timeline', () => {
  it('la guardia cruza la medianoche y con inicio igual a fin dura 24 h; el refuerzo no puede cruzarla', () => {
    expect(duration('ac', shift(15, 8))).toBe(17);
    expect(duration('ap', shift(9, 9))).toBe(24);
    expect(duration('refuerzos', shift(10, 22))).toBe(12);
    expect(duration('refuerzos', shift(15, 15))).toBeNull();
    expect(duration('refuerzos', shift(15, 10))).toBeNull();
    expect(rangeText(shift(15, 8))).toBe('15:00 – 08:00 +1');
    expect(rangeText(shift(10, 22))).toBe('10:00 – 22:00');
  });

  it('sitúa la barra en una línea de 48 h', () => {
    expect(barGeometry(shift(12, 0))).toEqual({ left: 25, width: 25 });
    expect(barGeometry(shift(0, 0))).toEqual({ left: 0, width: 50 });
  });

  it('convierte píxeles en horas enteras', () => {
    expect(pixelsToHours(100, 480)).toBe(10);
    expect(pixelsToHours(-14, 480)).toBe(-1);
    expect(pixelsToHours(100, 0)).toBe(0);
  });

  it('mueve y estira una guardia con sus topes', () => {
    expect(adjustShift('ac', shift(15, 8), 'move', 2)).toEqual(shift(17, 10));
    expect(adjustShift('ac', shift(15, 8), 'move', 100)).toEqual(shift(23, 16));
    expect(adjustShift('ac', shift(15, 8), 'move', -100)).toEqual(shift(0, 17));
    expect(adjustShift('ac', shift(15, 8), 'end', 100)).toEqual(shift(15, 15));
    expect(adjustShift('ac', shift(15, 8), 'end', -100)).toEqual(shift(15, 16));
    expect(adjustShift('ac', shift(15, 8), 'start', 100)).toEqual(shift(23, 8));
    expect(adjustShift('ac', shift(9, 9), 'start', -3)).toEqual(shift(9, 9));
    expect(adjustShift('ac', shift(15, 8), 'start', 1)).toEqual(shift(16, 8));
  });

  it('mueve y estira un refuerzo sin salir del día', () => {
    expect(adjustShift('refuerzos', shift(10, 22), 'move', 5)).toEqual(shift(11, 23));
    expect(adjustShift('refuerzos', shift(10, 22), 'move', -20)).toEqual(shift(0, 12));
    expect(adjustShift('refuerzos', shift(10, 22), 'end', -20)).toEqual(shift(10, 11));
    expect(adjustShift('refuerzos', shift(10, 22), 'end', 20)).toEqual(shift(10, 23));
    expect(adjustShift('refuerzos', shift(10, 22), 'start', 20)).toEqual(shift(21, 22));
  });

  it('convierte el contrato en borrador con ids y de vuelta sin ellos, conservando el orden', () => {
    const config = defaultShiftConfig();
    config.saturday.refuerzos = [{ start: '10:00', end: '16:00' }, { start: '10:00', end: '22:00' }];
    config.sunday.ac = [];
    const draft = toDraft(config);
    const ids = Object.values(draft).flatMap((d) => [...d.ac, ...d.ap, ...d.refuerzos]).map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(toConfig(draft)).toEqual(config);
  });

  it('resume los turnos de un día', () => {
    expect(summary(toDraft(defaultShiftConfig()).weekday)).toBe('1 AC · 1 AP · 1 R · 41 h');
    expect(summary({ ac: [], ap: [], refuerzos: [] })).toBe('Sin turnos');
  });

  it('marca los turnos y los días distintos de lo habitual, también si falta un turno', () => {
    const draft = toDraft(defaultShiftConfig());
    expect(differencesFromDefault(draft).categories.size).toBe(0);
    draft.saturday.refuerzos[0].end = 16;
    draft.friday.ac = [];
    const diff = differencesFromDefault(draft);
    expect([...diff.categories]).toEqual(['friday', 'saturday']);
    expect([...diff.modified]).toEqual([draft.saturday.refuerzos[0].id]);
  });

  it('un refuerzo que no acaba el mismo día es un error que apunta a su barra', () => {
    const draft = toDraft(defaultShiftConfig());
    draft.friday.refuerzos[0].end = 10;
    expect(validateDraft(draft)).toEqual({
      errors: [{
        text: 'Viernes: el refuerzo de 15:00 a 10:00 debe acabar el mismo día, después de empezar. Cambie el inicio o el fin.',
        category: 'friday',
        role: 'refuerzos',
        id: draft.friday.refuerzos[0].id,
      }],
      warnings: [],
    });
  });

  it('avisa sin bloquear de los días sin guardia de un grupo', () => {
    const draft = toDraft(defaultShiftConfig());
    draft.saturday.ac = [];
    draft.sunday.ac = [];
    draft.holiday.ap = [];
    const result = validateDraft(draft);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      { text: 'Sin guardia AC: Sábado y Domingo. Esos días no habrá ningún AC de guardia.', category: 'saturday', role: 'ac' },
      { text: 'Sin guardia AP: Festivo. Esos días no habrá ningún AP de guardia.', category: 'holiday', role: 'ap' },
    ]);
  });

  it('un equipo sin ningún turno es un error', () => {
    const draft = toDraft(defaultShiftConfig());
    for (const day of Object.values(draft)) {
      day.ac = [];
      day.ap = [];
      day.refuerzos = [];
    }
    expect(validateDraft(draft).errors.map((e) => e.text)).toEqual([
      'El equipo no tiene ningún turno. Añada al menos una guardia para poder guardar.',
    ]);
    expect(validateDraft(draft).warnings).toEqual([]);
  });

  it('enumera sin coma antes de la «y»', () => {
    expect(joinList(['A'])).toBe('A');
    expect(joinList(['A', 'B', 'C'])).toBe('A, B y C');
  });
});
