import {
  DAY_CATEGORIES,
  DAY_CATEGORY_LABELS,
  DEFAULT_SHIFT_CONFIG,
  DayCategory,
  ShiftConfig,
  ShiftRange,
} from '../models/team.model';

/** Papel de un turno; coincide con las claves de `DayShiftConfig`. */
export type TimelineRole = 'ac' | 'ap' | 'refuerzos';

export const TIMELINE_ROLES: readonly TimelineRole[] = ['ac', 'ap', 'refuerzos'];

export const ROLE_LABELS: Record<TimelineRole, string> = { ac: 'Guardia AC', ap: 'Guardia AP', refuerzos: 'Refuerzo' };

export const ROLE_SHORT: Record<TimelineRole, string> = { ac: 'AC', ap: 'AP', refuerzos: 'R' };

export interface Hours {
  start: number;
  end: number;
}

/** El id es local: sirve para la selección, el foco y el `track`; no viaja al servidor. */
export interface DraftShift extends Hours {
  id: string;
}

export type DraftDay = Record<TimelineRole, DraftShift[]>;
export type Draft = Record<DayCategory, DraftDay>;

export type AdjustMode = 'move' | 'start' | 'end';

export interface ShiftMessage {
  text: string;
  category: DayCategory;
  role: TimelineRole;
  /** Turno afectado; ausente si lo que falta es un turno */
  id?: string;
}

/** La línea de tiempo abarca el día del turno y el siguiente. */
const TIMELINE_HOURS = 48;

let nextId = 0;

export const newShift = ({ start, end }: Hours): DraftShift => ({ id: `turno-${++nextId}`, start, end });

export const hourLabel = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

export const parseRange = (range: ShiftRange): Hours => ({
  start: Number(range.start.slice(0, 2)),
  end: Number(range.end.slice(0, 2)),
});

export const crossesMidnight = ({ start, end }: Hours): boolean => end <= start;

/** Largo dibujado: también vale para un refuerzo no válido. Inicio igual a fin son 24 h. */
export const span = ({ start, end }: Hours): number => (end - start + 24) % 24 || 24;

/** Horas del turno; `null` si es un refuerzo que no acaba el mismo día. */
export const duration = (role: TimelineRole, hours: Hours): number | null =>
  role === 'refuerzos' && crossesMidnight(hours) ? null : span(hours);

export const durationText = (role: TimelineRole, hours: Hours): string => {
  const total = duration(role, hours);
  return total === null ? 'No válido' : `${total} h`;
};

export const rangeText = (hours: Hours): string =>
  `${hourLabel(hours.start)} – ${hourLabel(hours.end)}${crossesMidnight(hours) ? ' +1' : ''}`;

/** Posición y anchura en porcentaje de la línea de tiempo. */
export const barGeometry = (hours: Hours): { left: number; width: number } => ({
  left: (hours.start / TIMELINE_HOURS) * 100,
  width: (span(hours) / TIMELINE_HOURS) * 100,
});

export const pixelsToHours = (pixels: number, trackWidth: number): number =>
  trackWidth > 0 ? Math.round(pixels / (trackWidth / TIMELINE_HOURS)) : 0;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

/** Mueve el turno o uno de sus extremos `delta` horas, sin salirse de los topes. */
export function adjustShift(role: TimelineRole, original: Hours, mode: AdjustMode, delta: number): Hours {
  const { start, end } = original;
  if (role === 'refuerzos' && !crossesMidnight(original)) {
    if (mode === 'start') return { start: clamp(start + delta, 0, end - 1), end };
    if (mode === 'end') return { start, end: clamp(end + delta, start + 1, 23) };
    const shift = clamp(delta, -start, 23 - end);
    return { start: start + shift, end: end + shift };
  }
  const length = span(original);
  if (mode === 'move') {
    const moved = clamp(start + delta, 0, 23);
    return { start: moved, end: (moved + length) % 24 };
  }
  if (mode === 'end') {
    return { start, end: (start + clamp(length + delta, 1, 24)) % 24 };
  }
  const absoluteEnd = start + length;
  return { start: clamp(start + delta, Math.max(0, absoluteEnd - 24), Math.min(23, absoluteEnd - 1)), end: absoluteEnd % 24 };
}

const byCategory = <T>(build: (category: DayCategory) => T): Record<DayCategory, T> =>
  Object.fromEntries(DAY_CATEGORIES.map((category) => [category, build(category)])) as Record<DayCategory, T>;

const byRole = <T>(build: (role: TimelineRole) => T): Record<TimelineRole, T> => ({
  ac: build('ac'),
  ap: build('ap'),
  refuerzos: build('refuerzos'),
});

export const toDraft = (config: ShiftConfig): Draft =>
  byCategory((category) => byRole((role) => config[category][role].map((range) => newShift(parseRange(range)))));

/** Copia de un día con ids propios. */
export const cloneDay = (day: DraftDay): DraftDay => byRole((role) => day[role].map(newShift));

export const toConfig = (draft: Draft): ShiftConfig =>
  byCategory((category) =>
    byRole((role) => draft[category][role].map(({ start, end }) => ({ start: hourLabel(start), end: hourLabel(end) }))),
  );

export function summary(day: DraftDay): string {
  const count = TIMELINE_ROLES.reduce((total, role) => total + day[role].length, 0);
  if (count === 0) return 'Sin turnos';
  const hours = TIMELINE_ROLES.flatMap((role) => day[role].map((shift) => duration(role, shift) ?? 0)).reduce(
    (total, value) => total + value,
    0,
  );
  return `${day.ac.length} AC · ${day.ap.length} AP · ${day.refuerzos.length} R · ${hours} h`;
}

/** Turnos que no están en los valores por defecto y categorías que difieren de ellos (por sobrar o faltar turnos). */
export function differencesFromDefault(draft: Draft): { modified: Set<string>; categories: Set<DayCategory> } {
  const modified = new Set<string>();
  const categories = new Set<DayCategory>();
  for (const category of DAY_CATEGORIES) {
    for (const role of TIMELINE_ROLES) {
      const pool = DEFAULT_SHIFT_CONFIG[category][role].map((range) => rangeText(parseRange(range)));
      for (const shift of draft[category][role]) {
        const index = pool.indexOf(rangeText(shift));
        if (index >= 0) {
          pool.splice(index, 1);
        } else {
          modified.add(shift.id);
          categories.add(category);
        }
      }
      if (pool.length > 0) categories.add(category);
    }
  }
  return { modified, categories };
}

/** «A», «A y B», «A, B y C»: sin coma antes de la «y». */
export const joinList = (items: string[]): string =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;

/** Los errores impiden guardar; los avisos no. */
export function validateDraft(draft: Draft): { errors: ShiftMessage[]; warnings: ShiftMessage[] } {
  const errors: ShiftMessage[] = [];
  const warnings: ShiftMessage[] = [];
  for (const category of DAY_CATEGORIES) {
    for (const shift of draft[category].refuerzos) {
      if (duration('refuerzos', shift) !== null) continue;
      errors.push({
        text: `${DAY_CATEGORY_LABELS[category]}: el refuerzo de ${hourLabel(shift.start)} a ${hourLabel(shift.end)} debe acabar el mismo día, después de empezar. Cambie el inicio o el fin.`,
        category,
        role: 'refuerzos',
        id: shift.id,
      });
    }
  }
  if (DAY_CATEGORIES.every((category) => TIMELINE_ROLES.every((role) => draft[category][role].length === 0))) {
    errors.push({
      text: 'El equipo no tiene ningún turno. Añada al menos una guardia para poder guardar.',
      category: DAY_CATEGORIES[0],
      role: 'ac',
    });
    return { errors, warnings };
  }
  for (const role of ['ac', 'ap'] as const) {
    const without = DAY_CATEGORIES.filter((category) => draft[category][role].length === 0);
    if (without.length === 0) continue;
    const group = role.toUpperCase();
    warnings.push({
      text: `Sin guardia ${group}: ${joinList(without.map((category) => DAY_CATEGORY_LABELS[category]))}. Esos días no habrá ningún ${group} de guardia.`,
      category: without[0],
      role,
    });
  }
  return { errors, warnings };
}
