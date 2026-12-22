import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  DAY_CATEGORIES,
  DAY_CATEGORY_LABELS,
  DEFAULT_SHIFT_CONFIG,
  DayCategory,
  MAX_SHIFTS_PER_ROLE,
} from '../../core/models/team.model';
import {
  AdjustMode,
  DraftDay,
  DraftShift,
  Hours,
  ROLE_LABELS,
  ROLE_SHORT,
  TIMELINE_ROLES,
  TimelineRole,
  adjustShift,
  barGeometry,
  crossesMidnight,
  duration,
  durationText,
  hourLabel,
  newShift,
  parseRange,
  pixelsToHours,
  rangeText,
  span,
  summary,
} from '../../core/utils/shift-timeline';

/** Por debajo de estas horas el texto no cabe dentro de la barra. */
const MIN_HOURS_FOR_INNER_TEXT = 8;
/** A partir de este porcentaje, el texto exterior va a la izquierda para no salirse. */
const OUTSIDE_LEFT_FROM = 70;

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

interface Lane {
  role: TimelineRole;
  shift: DraftShift;
}

interface Drag {
  id: string;
  role: TimelineRole;
  original: DraftShift;
  preview: Hours;
  mode: AdjustMode;
  startX: number;
  trackWidth: number;
  moved: boolean;
}

/** Un tipo de día del cronograma: cabecera, un carril por turno y el inspector del turno seleccionado. */
@Component({
  selector: 'app-shift-timeline-day',
  standalone: true,
  template: `
    <section class="day" [attr.aria-label]="label()">
      <div class="head">
        <h4>{{ label() }}</h4>
        <span class="summary">{{ daySummary() }}</span>
        @if (changed()) {
          <span class="badge">◆ Distinto de lo habitual</span>
        }
        <span class="actions">
          @for (role of roles; track role) {
            <button
              type="button"
              class="btn add"
              [attr.data-add]="role"
              [disabled]="isFull(role)"
              [attr.title]="isFull(role) ? 'Máximo ' + max + ' por día' : null"
              [attr.aria-label]="isFull(role) ? roleLabels[role] + ': máximo ' + max + ' por día' : null"
              (click)="add(role)"
            >+ {{ roleLabels[role] }}</button>
          }
          <span class="copy">
            <button type="button" class="btn copy-toggle" [attr.aria-expanded]="copyOpen()" (click)="copyToggled.emit()">
              Copiar a…
            </button>
            @if (copyOpen()) {
              <span #popover class="popover" role="group" [attr.aria-label]="'Copiar ' + label() + ' a otros días'">
                <span class="popover-text">Sustituye los turnos de los días marcados por los de <b>{{ label() }}</b>.</span>
                @for (target of targets(); track target) {
                  <label><input type="checkbox" [value]="target" /> {{ categoryLabels[target] }}</label>
                }
                <span class="popover-actions">
                  <button type="button" class="btn copy-cancel" (click)="copyToggled.emit()">Cancelar</button>
                  <button type="button" class="btn primary copy-apply" (click)="applyCopy()">Copiar</button>
                </span>
              </span>
            }
          </span>
        </span>
        @if (category() === 'consecutive_holiday') {
          <span class="help">Festivo cuyo día anterior también es festivo (los domingos cuentan).</span>
        }
      </div>

      @if (lanes().length === 0) {
        <p class="empty">Este día no tiene ningún turno. Añada una guardia o un refuerzo.</p>
      }
      @for (lane of lanes(); track lane.shift.id) {
        <div class="lane">
          <span class="lane-label">{{ roleLabels[lane.role] }}</span>
          <div class="track">
            <button
              type="button"
              class="bar"
              [class]="lane.role"
              [class.invalid]="lane.invalid"
              [class.selected]="lane.shift.id === selectedId()"
              [class.dragging]="lane.dragging"
              [attr.data-shift]="lane.shift.id"
              [style.left.%]="lane.left"
              [style.width.%]="lane.width"
              [attr.aria-label]="lane.aria"
              [attr.aria-pressed]="lane.shift.id === selectedId()"
              (pointerdown)="onPointerDown($event, lane.role, lane.shift)"
              (pointermove)="onPointerMove($event)"
              (pointerup)="onPointerUp($event)"
              (pointercancel)="onPointerCancel()"
              (click)="onBarClick(lane.shift.id)"
              (keydown)="onKeyDown($event, lane.role, lane.shift)"
            >
              <span class="grip start" data-grip="start"></span>
              <span class="bar-text">{{ lane.inner }}</span>
              <span class="grip end" data-grip="end"></span>
            </button>
            @if (lane.outer) {
              <span
                class="outer"
                aria-hidden="true"
                [class.invalid]="lane.invalid"
                [style.left.%]="lane.outerLeft"
                [style.right.%]="lane.outerRight"
              >{{ lane.outer }}</span>
            }
          </div>
        </div>
      }

      @if (selected(); as current) {
        <div class="inspector">
          <label>
            Turno
            <select data-field="role" (change)="changeRole($any($event.target).value)">
              @for (role of roles; track role) {
                <option
                  [value]="role"
                  [selected]="role === current.role"
                  [disabled]="role !== current.role && isFull(role)"
                >{{ roleLabels[role] }}</option>
              }
            </select>
          </label>
          <label>
            Inicio
            <select data-field="start" [class.bad]="current.invalid" (change)="setHour('start', $any($event.target).value)">
              @for (hour of hours; track hour) {
                <option [value]="hour" [selected]="hour === current.shift.start">{{ hourLabel(hour) }}</option>
              }
            </select>
          </label>
          <label>
            Fin
            <select data-field="end" [class.bad]="current.invalid" (change)="setHour('end', $any($event.target).value)">
              @for (option of current.endOptions; track option.hour) {
                <option [value]="option.hour" [selected]="option.hour === current.shift.end" [disabled]="option.disabled">
                  {{ option.label }}
                </option>
              }
            </select>
          </label>
          <output [class.invalid]="current.invalid">{{ current.total }}</output>
          <span class="inspector-actions">
            <button type="button" class="btn duplicate" [disabled]="isFull(current.role)" (click)="duplicate()">
              Duplicar
            </button>
            <button type="button" class="btn remove" (click)="remove(current.shift.id)">Quitar</button>
          </span>
        </div>
      }
    </section>
  `,
  styles: [`
    .day { border: 1px solid #dcdde6; border-radius: 8px; }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 7px 10px; background: #f5f5fa; border-bottom: 1px solid #dcdde6; border-radius: 8px 8px 0 0; }
    h4 { font-size: 0.9rem; min-width: 128px; }
    .summary { color: #5f6270; font-size: 0.78rem; font-variant-numeric: tabular-nums; }
    .badge { font-size: 0.7rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: #e8eaf6; color: #1a237e; white-space: nowrap; }
    .actions { margin-left: auto; display: flex; flex-wrap: wrap; gap: 6px; }
    .help { flex-basis: 100%; font-size: 0.75rem; color: #5f6270; }
    .btn { border: 1px solid #c5c6d3; background: #fff; border-radius: 6px; padding: 4px 10px; font-family: inherit; font-size: 0.78rem; font-weight: 600; color: #3d3f52; cursor: pointer; white-space: nowrap; }
    .btn:hover:not(:disabled) { border-color: #1a237e; color: #1a237e; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .add { border-style: dashed; }
    .primary, .primary:hover:not(:disabled) { background: #1a237e; border-color: #1a237e; color: #fff; }
    .remove:hover:not(:disabled) { border-color: #c62828; color: #c62828; }
    :focus-visible { outline: 2px solid #1a237e; outline-offset: 2px; }
    .copy { position: relative; }
    .popover { position: absolute; z-index: 20; top: calc(100% + 4px); right: 0; width: 250px; background: #fff; border: 1px solid #b4b6c6; border-radius: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; font-size: 0.8rem; }
    .popover-text { color: #5f6270; }
    .popover label { display: flex; gap: 8px; align-items: center; cursor: pointer; }
    .popover-actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 4px; }
    .empty { padding: 10px; color: #5f6270; font-size: 0.8rem; }
    .lane { display: grid; grid-template-columns: var(--lab) 1fr; align-items: center; }
    .lane-label { font-size: 0.78rem; font-weight: 600; color: #5f6270; padding-left: 10px; }
    .track { position: relative; height: 32px; background:
      linear-gradient(to right, transparent calc(50% - 1px), #1a237e calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)),
      repeating-linear-gradient(to right, #e6e7ef 0 1px, transparent 1px calc(100% / 16)),
      linear-gradient(to right, transparent 50%, rgba(26, 35, 126, 0.045) 50%); }
    .lane + .lane .track { border-top: 1px dashed #ececf2; }
    .bar { position: absolute; top: 4px; height: 24px; min-width: 10px; border: 1.5px solid; border-radius: 5px; padding: 0 10px; font-family: inherit; font-size: 0.74rem; font-weight: 600; font-variant-numeric: tabular-nums; display: flex; align-items: center; overflow: hidden; white-space: nowrap; cursor: grab; touch-action: none; user-select: none; scroll-margin: 48px 0 16px; }
    .ac { background: var(--ac-bg); border-color: var(--ac-line); color: var(--ac-text); }
    .ap { background: var(--ap-bg); border-color: var(--ap-line); color: var(--ap-text); }
    .refuerzos { background: var(--ref-bg); border-color: var(--ref-line); border-style: dashed; color: var(--ref-text); }
    .bar.invalid { background: repeating-linear-gradient(135deg, #fdecea 0 5px, #fff 5px 10px); border: 1.5px solid #c62828; color: #c62828; }
    .dragging { cursor: grabbing; opacity: 0.85; }
    .selected { box-shadow: 0 0 0 2px #fff, 0 0 0 4px #1a237e; z-index: 2; }
    .grip { position: absolute; top: 0; bottom: 0; width: 9px; cursor: ew-resize; }
    .grip::after { content: ''; position: absolute; top: 5px; bottom: 5px; left: 3px; width: 2px; border-radius: 1px; background: currentColor; opacity: 0.55; }
    .start { left: 0; }
    .end { right: 0; }
    .outer { position: absolute; top: 4px; height: 24px; display: flex; align-items: center; margin: 0 5px; padding: 0 4px; font-size: 0.74rem; font-weight: 600; white-space: nowrap; pointer-events: none; background: rgba(255, 255, 255, 0.88); border-radius: 4px; }
    .outer.invalid, output.invalid { color: #c62828; }
    .inspector { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 8px 10px; background: #e8eaf6; border-top: 1px solid #dcdde6; border-radius: 0 0 8px 8px; font-size: 0.82rem; }
    .inspector label { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
    select { border: 1px solid #b4b6c6; border-radius: 5px; background: #fff; padding: 3px 4px; font-family: inherit; font-size: 0.82rem; }
    select.bad { border-color: #c62828; box-shadow: 0 0 0 2px rgba(198, 40, 40, 0.15); }
    output { font-weight: 700; }
    .inspector-actions { margin-left: auto; display: flex; gap: 6px; }
  `],
})
export class ShiftTimelineDayComponent {
  readonly category = input.required<DayCategory>();
  /** `model` y no `input`: dos acciones seguidas, antes de repintar, deben partir del valor ya cambiado. */
  readonly day = model.required<DraftDay>();
  /** Ids de los turnos distintos de lo habitual, en todo el borrador */
  readonly modified = input.required<ReadonlySet<string>>();
  readonly changed = input.required<boolean>();
  readonly selectedId = model<string | null>(null);
  readonly copyOpen = input<boolean>(false);

  readonly copyToggled = output<void>();
  readonly copied = output<DayCategory[]>();

  protected readonly roles = TIMELINE_ROLES;
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly categoryLabels = DAY_CATEGORY_LABELS;
  protected readonly max = MAX_SHIFTS_PER_ROLE;
  protected readonly hours = HOURS;
  protected readonly hourLabel = hourLabel;

  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  private readonly popover = viewChild<ElementRef<HTMLElement>>('popover');

  private readonly drag = signal<Drag | null>(null);
  /** El `click` que sigue a un arrastre no debe cerrar el inspector. */
  private suppressClick = false;

  protected readonly label = computed(() => DAY_CATEGORY_LABELS[this.category()]);
  protected readonly daySummary = computed(() => summary(this.day()));
  protected readonly targets = computed(() => DAY_CATEGORIES.filter((category) => category !== this.category()));

  protected readonly lanes = computed(() => {
    const drag = this.drag();
    return this.allShifts().map(({ role, shift }) => {
      const preview = drag?.moved && drag.id === shift.id ? drag.preview : null;
      return this.describe(role, shift, preview ?? shift, preview !== null);
    });
  });

  protected readonly selected = computed(() => {
    const lane = this.find(this.selectedId());
    if (!lane) return null;
    const { role, shift } = lane;
    const total = duration(role, shift);
    return {
      role,
      shift,
      invalid: total === null,
      total:
        total === null
          ? 'Debe acabar el mismo día, después de empezar'
          : `${total} h${crossesMidnight(shift) ? ' · acaba al día siguiente' : ''}`,
      endOptions: HOURS.map((hour) => {
        const nextDay = hour <= shift.start;
        const refuerzo = role === 'refuerzos';
        const suffix = nextDay && !refuerzo ? (hour === shift.start ? ' +1 (24 h)' : ' +1') : '';
        return { hour, label: hourLabel(hour) + suffix, disabled: refuerzo && nextDay && hour !== shift.end };
      }),
    };
  });

  constructor() {
    effect(() => {
      const popover = this.popover()?.nativeElement;
      if (!popover) return;
      popover.scrollIntoView?.({ block: 'nearest' });
      popover.querySelector('input')?.focus({ preventScroll: true });
    });
  }

  protected isFull(role: TimelineRole): boolean {
    return this.day()[role].length >= MAX_SHIFTS_PER_ROLE;
  }

  protected add(role: TimelineRole): void {
    const last = this.day()[role].at(-1);
    const shift = newShift(last ?? parseRange(DEFAULT_SHIFT_CONFIG[this.category()][role][0]));
    this.insert(role, shift);
  }

  protected duplicate(): void {
    const lane = this.find(this.selectedId());
    if (lane) this.insert(lane.role, newShift(lane.shift));
  }

  protected remove(id: string): void {
    const before = this.allShifts();
    const index = before.findIndex((lane) => lane.shift.id === id);
    if (index < 0) return;
    const { role } = before[index];
    this.day.set({ ...this.day(), [role]: this.day()[role].filter((shift) => shift.id !== id) });
    this.selectedId.set(null);
    // El foco pasa a la barra vecina del mismo día; sin ninguna, al botón de añadir de ese papel.
    const neighbour = before[index + 1] ?? before[index - 1];
    this.focusAfterRender(neighbour ? `[data-shift="${neighbour.shift.id}"]` : `[data-add="${role}"]`);
  }

  protected changeRole(role: TimelineRole): void {
    const lane = this.find(this.selectedId());
    if (!lane || lane.role === role || this.isFull(role)) return;
    this.day.set({
      ...this.day(),
      [lane.role]: this.day()[lane.role].filter((shift) => shift.id !== lane.shift.id),
      [role]: [...this.day()[role], lane.shift],
    });
  }

  protected setHour(edge: keyof Hours, value: string): void {
    const lane = this.find(this.selectedId());
    if (lane) this.replace(lane.role, lane.shift.id, { ...lane.shift, [edge]: Number(value) });
  }

  protected applyCopy(): void {
    const checked = this.popover()?.nativeElement.querySelectorAll<HTMLInputElement>('input:checked') ?? [];
    this.copied.emit(Array.from(checked, (box) => box.value as DayCategory));
  }

  protected onPointerDown(event: PointerEvent, role: TimelineRole, shift: DraftShift): void {
    this.suppressClick = false;
    if (event.button !== 0) return;
    const bar = event.currentTarget as HTMLElement;
    const grip = (event.target as HTMLElement).dataset['grip'] as AdjustMode | undefined;
    bar.setPointerCapture?.(event.pointerId);
    this.drag.set({
      id: shift.id,
      role,
      original: shift,
      preview: shift,
      mode: grip ?? 'move',
      startX: event.clientX,
      trackWidth: bar.parentElement!.clientWidth,
      moved: false,
    });
  }

  protected onPointerMove(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag) return;
    const delta = pixelsToHours(event.clientX - drag.startX, drag.trackWidth);
    if (delta === 0 && !drag.moved) return;
    this.drag.set({ ...drag, moved: true, preview: adjustShift(drag.role, drag.original, drag.mode, delta) });
  }

  protected onPointerUp(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag) return;
    this.drag.set(null);
    // Safari no enfoca los botones al pulsarlos y el teclado debe seguir funcionando.
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    if (!drag.moved) return;
    this.suppressClick = true;
    this.replace(drag.role, drag.id, { ...drag.original, ...drag.preview });
    this.selectedId.set(drag.id);
  }

  protected onPointerCancel(): void {
    this.drag.set(null);
  }

  protected onBarClick(id: string): void {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.selectedId.set(this.selectedId() === id ? null : id);
  }

  protected onKeyDown(event: KeyboardEvent, role: TimelineRole, shift: DraftShift): void {
    this.suppressClick = false;
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const mode: AdjustMode = event.shiftKey ? 'end' : event.altKey ? 'start' : 'move';
      const delta = event.key === 'ArrowLeft' ? -1 : 1;
      this.replace(role, shift.id, { ...shift, ...adjustShift(role, shift, mode, delta) });
      this.selectedId.set(shift.id);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.remove(shift.id);
    }
  }

  private describe(role: TimelineRole, shift: DraftShift, hours: Hours, dragging: boolean) {
    const { left, width } = barGeometry(hours);
    const invalid = duration(role, hours) === null;
    const modified = this.modified().has(shift.id);
    const total = durationText(role, hours);
    const text = `${modified ? '◆ ' : ''}${ROLE_SHORT[role]} · ${rangeText(hours)} · ${total}`;
    const fits = span(hours) >= MIN_HOURS_FOR_INNER_TEXT;
    const outer = fits ? (invalid ? 'Debe acabar el mismo día' : '') : text;
    const onLeft = left + width > OUTSIDE_LEFT_FROM;
    return {
      role,
      shift,
      left,
      width,
      invalid,
      dragging,
      inner: fits ? text : '',
      outer,
      outerLeft: onLeft ? null : left + width,
      outerRight: onLeft ? 100 - left : null,
      aria: `${ROLE_LABELS[role]}, ${this.label()}, de ${hourLabel(hours.start)} a ${hourLabel(hours.end)}${
        crossesMidnight(hours) ? ' del día siguiente' : ''
      }, ${total}${modified ? ', distinto de lo habitual' : ''}`,
    };
  }

  private allShifts(): Lane[] {
    return TIMELINE_ROLES.flatMap((role) => this.day()[role].map((shift) => ({ role, shift })));
  }

  private find(id: string | null): Lane | undefined {
    return this.allShifts().find((lane) => lane.shift.id === id);
  }

  private insert(role: TimelineRole, shift: DraftShift): void {
    if (this.isFull(role)) return;
    this.day.set({ ...this.day(), [role]: [...this.day()[role], shift] });
    this.selectedId.set(shift.id);
    // El botón pulsado puede quedar desactivado al llegar al máximo: el foco va a la barra nueva.
    this.focusAfterRender(`[data-shift="${shift.id}"]`);
  }

  private replace(role: TimelineRole, id: string, next: DraftShift): void {
    this.day.set({ ...this.day(), [role]: this.day()[role].map((shift) => (shift.id === id ? next : shift)) });
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}
