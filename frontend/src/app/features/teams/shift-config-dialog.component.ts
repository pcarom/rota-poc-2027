import {
  Component,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { DAY_CATEGORIES, DEFAULT_SHIFT_CONFIG, DayCategory, ShiftConfig, Team } from '../../core/models/team.model';
import {
  Draft,
  DraftDay,
  ShiftMessage,
  cloneDay,
  differencesFromDefault,
  hourLabel,
  toConfig,
  toDraft,
  validateDraft,
} from '../../core/utils/shift-timeline';
import { ConfirmDialogComponent } from '../../shared/confirm-dialog.component';
import { ShiftTimelineDayComponent } from './shift-timeline-day.component';

/** Marcas del eje cada tres horas a lo largo de dos días. */
const AXIS_HOURS = Array.from({ length: 16 }, (_, index) => ({
  label: hourLabel((index * 3) % 24),
  left: ((index * 3) / 48) * 100,
}));

/** Diálogo con el cronograma de turnos (guardias AC y AP y refuerzos) de cada tipo de día de un equipo. */
@Component({
  selector: 'app-shift-config-dialog',
  standalone: true,
  imports: [CdkTrapFocus, ConfirmDialogComponent, ShiftTimelineDayComponent],
  template: `
    <div class="dialog-backdrop" (click)="onBackdropClick($event)">
      <form
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shift-dialog-title"
        tabindex="-1"
        cdkTrapFocus
        [attr.inert]="confirmation() ? '' : null"
        (submit)="onSubmit($event)"
        (click)="onDialogClick($event)"
      >
        <header>
          <h3 class="dialog-title" id="shift-dialog-title">{{ title() }}</h3>
          <p>
            Se aplica a los cuadrantes del periodo 2027-2028 en adelante al generarlos. Los cuadrantes ya generados no cambian hasta que se regeneran.
          </p>
          <p>
            Arrastre una barra o sus extremos. Con teclado: <kbd>←</kbd> <kbd>→</kbd> mueven el turno, <kbd>Mayús</kbd>+flecha cambia el fin,
            <kbd>Alt</kbd>+flecha cambia el inicio, <kbd>Supr</kbd> lo quita e <kbd>Intro</kbd> abre sus detalles.
          </p>
          <div class="legend">
            <span><b class="swatch ac">AC</b> Guardia AC</span>
            <span><b class="swatch ap">AP</b> Guardia AP</span>
            <span><b class="swatch ref">R</b> Refuerzo (borde discontinuo)</span>
            <span><b>◆</b> Distinto de lo habitual</span>
            <span><b class="swatch next"></b> Día siguiente (tras la línea de medianoche)</span>
          </div>
        </header>

        <div class="axis" aria-hidden="true">
          <div class="axis-scale">
            <span class="axis-band" style="left: 0">Día del turno</span>
            <span class="axis-band" style="left: 50%">Día siguiente</span>
            @for (hour of axisHours; track $index) {
              <span class="axis-hour" [style.left.%]="hour.left">{{ hour.label }}</span>
            }
          </div>
        </div>

        <div class="days">
          @for (category of categories; track category) {
            <app-shift-timeline-day
              [attr.data-category]="category"
              [category]="category"
              [day]="draft()[category]"
              [modified]="differences().modified"
              [changed]="differences().categories.has(category)"
              [selectedId]="selectedId()"
              [copyOpen]="copySource() === category"
              (dayChange)="setDay(category, $event)"
              (selectedIdChange)="selectedId.set($event)"
              (copyToggled)="toggleCopy(category)"
              (copied)="copy(category, $event)"
            />
          }
        </div>

        <footer>
          <div class="messages">
            @if (error()) {
              <p class="message is-error server-error" role="alert">{{ error() }}</p>
            }
            <div role="status">
              @if (importedFrom(); as name) {
                <p class="message is-imported">Horarios importados de «{{ name }}». Revíselos y pulse Guardar.</p>
              }
              @for (message of validation().errors; track message.text) {
                <button type="button" class="message is-error" (click)="goTo(message)"><strong>Error.</strong> {{ message.text }}</button>
              }
              @for (message of validation().warnings; track message.text) {
                <button type="button" class="message is-warning" (click)="goTo(message)"><strong>Aviso.</strong> {{ message.text }}</button>
              }
              @if (validation().errors.length === 0) {
                <p class="message is-ok">✓ Sin errores. {{ differencesText() }}</p>
              }
            </div>
          </div>
          <div class="dialog-actions">
            <button type="button" class="btn btn-default" (click)="restoreDefaults()">Volver a lo habitual</button>
            @if (otherTeams().length > 0) {
              <span class="import">
                <button type="button" class="btn btn-import" [attr.aria-expanded]="importOpen()" (click)="toggleImport()">
                  Importar de otro equipo…
                </button>
                @if (importOpen()) {
                  <span #importList class="import-list" role="group" aria-label="Equipos de los que importar los horarios">
                    <span class="import-text">Sustituye todos los horarios por una copia de los del equipo elegido.</span>
                    @for (team of otherTeams(); track team.id) {
                      <button type="button" class="import-team" (click)="chooseTeam(team)">{{ team.name }}</button>
                    }
                  </span>
                }
              </span>
            }
            <button type="button" class="btn btn-cancel" (click)="requestCancel()">Cancelar</button>
            <button
              type="submit"
              class="btn btn-submit"
              [disabled]="validation().errors.length > 0 || saving()"
              [attr.title]="validation().errors.length > 0 ? 'Corrija los errores para guardar' : null"
            >Guardar</button>
          </div>
        </footer>
      </form>
    </div>

    @if (confirmation(); as confirm) {
      <div cdkTrapFocus>
        <app-confirm-dialog
          [title]="confirm.title"
          [confirmLabel]="confirm.label"
          [message]="confirm.message"
          (confirmed)="confirm.accept()"
          (cancelled)="keepEditing()"
        />
      </div>
    }
  `,
  styles: [`
    .dialog-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); display: flex; align-items: center; justify-content: center; z-index: 1000; }
    /* Los colores de cada papel los usan también las barras de cada día (shift-timeline-day). */
    .dialog { --ac-bg: #e3f2fd; --ac-line: #1565c0; --ac-text: #0d47a1; --ap-bg: #e8f5e9; --ap-line: #2e7d32; --ap-text: #1b5e20; --ref-bg: #fff3e0; --ref-line: #d84f00; --ref-text: #a33c00; --lab: 104px; display: flex; flex-direction: column; width: 96vw; max-width: 1240px; max-height: 94vh; background: #fff; border-radius: 10px; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25); color: #2b2b33; outline: none; }
    header { display: flex; flex-direction: column; gap: 3px; padding: 12px 20px 8px; font-size: 0.78rem; color: #5f6270; }
    .dialog-title { font-size: 1rem; font-weight: 700; color: #333; }
    kbd { font-family: inherit; background: #f0f0f5; border: 1px solid #dcdde6; border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; }
    .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; }
    .legend > span { display: inline-flex; align-items: center; gap: 6px; }
    .swatch { display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 17px; border: 1.5px solid; border-radius: 4px; font-size: 0.68rem; }
    .ac { background: var(--ac-bg); border-color: var(--ac-line); color: var(--ac-text); }
    .ap { background: var(--ap-bg); border-color: var(--ap-line); color: var(--ap-text); }
    .ref { background: var(--ref-bg); border: 1.5px dashed var(--ref-line); color: var(--ref-text); }
    .next { background: repeating-linear-gradient(135deg, #eceef6 0 4px, #f8f8fc 4px 8px); border-color: #dcdde6; }
    /* El eje va fuera de la zona que se desplaza para no tapar nada; reserva el mismo hueco de barra de desplazamiento. */
    .axis, .days { overflow-y: auto; scrollbar-gutter: stable; padding: 0 16px; }
    .axis { flex-shrink: 0; overflow: hidden; border-block: 1px solid #dcdde6; }
    .axis-scale { position: relative; height: 40px; margin: 3px 1px 0 calc(var(--lab) + 1px); font-size: 0.7rem; color: #5f6270; font-variant-numeric: tabular-nums; }
    .axis-band { position: absolute; top: 0; padding-left: 4px; border-left: 2px solid #1a237e; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
    .axis-hour { position: absolute; top: 20px; transform: translateX(-50%); }
    .axis-hour:nth-of-type(3) { transform: none; }
    .days { display: flex; flex-direction: column; gap: 10px; min-height: 0; padding-block: 10px; }
    app-shift-timeline-day { display: block; }
    footer { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 8px 20px; padding: 10px 20px; border-top: 1px solid #dcdde6; background: #fafafc; border-radius: 0 0 10px 10px; }
    .messages { flex: 1 1 420px; min-width: 0; max-height: 18vh; overflow-y: auto; font-size: 0.8rem; }
    .message { display: block; width: 100%; padding: 2px 4px; text-align: left; font-family: inherit; font-size: inherit; background: none; border: 0; border-radius: 4px; }
    button.message { cursor: pointer; }
    button.message:hover { text-decoration: underline; }
    .is-error { color: #c62828; }
    .is-warning { color: #8a5300; }
    .is-ok { color: #1b5e20; }
    .dialog-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .import { position: relative; }
    .import-list { position: absolute; z-index: 20; bottom: calc(100% + 4px); right: 0; width: 280px; max-height: 40vh; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; padding: 8px; background: #fff; border: 1px solid #b4b6c6; border-radius: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18); font-size: 0.8rem; }
    .import-text { padding: 0 6px 4px; color: #5f6270; }
    .import-team { flex-shrink: 0; padding: 5px 6px; text-align: left; overflow-wrap: anywhere; font-family: inherit; font-size: inherit; background: none; border: 0; border-radius: 4px; cursor: pointer; }
    .import-team:hover { background: #e8eaf6; }
    .is-imported { color: #1a237e; font-weight: 600; overflow-wrap: anywhere; }
    .btn { padding: 7px 16px; font-family: inherit; font-size: 0.82rem; font-weight: 600; border: 1px solid #ccc; border-radius: 6px; background: #fff; color: #555; cursor: pointer; white-space: nowrap; }
    .btn-submit { border-color: #1a237e; background: #1a237e; color: #fff; }
    .btn-submit:disabled { opacity: 0.6; cursor: not-allowed; }
    button:focus-visible { outline: 2px solid #1a237e; outline-offset: 2px; }
  `],
})
export class ShiftConfigDialogComponent implements OnInit {
  readonly title = input.required<string>();
  readonly config = input.required<ShiftConfig>();
  /** Error del servidor; el diálogo sigue abierto para corregirlo */
  readonly error = input<string | null>(null);
  readonly saving = input<boolean>(false);
  /** Equipos cuyos horarios se pueden copiar (todos menos el que se edita) */
  readonly otherTeams = input<readonly Team[]>([]);

  readonly saved = output<ShiftConfig>();
  readonly cancelled = output<void>();

  protected readonly categories = DAY_CATEGORIES;
  protected readonly axisHours = AXIS_HOURS;

  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);

  /** Copia editable: la configuración recibida no se toca hasta que el padre confirma el guardado. */
  protected readonly draft = signal<Draft>({} as Draft);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly copySource = signal<DayCategory | null>(null);
  /** Confirmación abierta antes de perder cambios sin guardar */
  protected readonly confirmation = signal<{ title: string; label: string; message: string; accept: () => void } | null>(null);
  protected readonly importOpen = signal(false);
  protected readonly importedFrom = signal<string | null>(null);
  private readonly importList = viewChild<ElementRef<HTMLElement>>('importList');

  private initial = '';
  private focusBeforeConfirm: HTMLElement | null = null;

  protected readonly differences = computed(() => differencesFromDefault(this.draft()));
  protected readonly validation = computed(() => validateDraft(this.draft()));
  protected readonly differencesText = computed(() => {
    const count = this.differences().categories.size;
    if (count === 0) return 'Todo coincide con lo habitual.';
    return `${count} de ${DAY_CATEGORIES.length} tipos de día se ${count === 1 ? 'aparta' : 'apartan'} de lo habitual.`;
  });

  constructor() {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.dialog')?.focus());
    effect(() => this.importList()?.nativeElement.querySelector('button')?.focus());
  }

  ngOnInit(): void {
    this.draft.set(toDraft(this.config()));
    this.initial = JSON.stringify(toConfig(this.draft()));
  }

  protected setDay(category: DayCategory, day: DraftDay): void {
    this.draft.update((draft) => ({ ...draft, [category]: day }));
  }

  protected toggleCopy(category: DayCategory): void {
    const closing = this.copySource() === category;
    this.copySource.set(closing ? null : category);
    if (closing) this.focusCopyButton(category);
  }

  protected copy(source: DayCategory, targets: DayCategory[]): void {
    this.draft.update((draft) => {
      const next = { ...draft };
      for (const target of targets) {
        next[target] = cloneDay(draft[source]);
      }
      return next;
    });
    this.copySource.set(null);
    this.focusCopyButton(source);
  }

  protected restoreDefaults(): void {
    this.replaceDraft(DEFAULT_SHIFT_CONFIG);
  }

  protected toggleImport(): void {
    this.importOpen.update((open) => !open);
  }

  protected chooseTeam(team: Team): void {
    this.importOpen.set(false);
    const trigger = this.focusImportButton();
    const apply = () => {
      this.replaceDraft(team.shift_config);
      this.importedFrom.set(team.name);
    };
    if (!this.isDirty()) {
      apply();
      return;
    }
    this.ask(
      'Importar horarios',
      'Importar',
      `Hay cambios sin guardar en los horarios. Se sustituirán por los de «${team.name}». ¿Desea continuar?`,
      () => {
        apply();
        this.keepEditing();
      },
      trigger,
    );
  }

  protected goTo({ category, role, id }: ShiftMessage): void {
    if (id) this.selectedId.set(id);
    this.dayElement(category)?.querySelector<HTMLElement>(id ? `[data-shift="${id}"]` : `[data-add="${role}"]`)?.focus();
  }

  protected requestCancel(): void {
    if (!this.isDirty()) {
      this.cancelled.emit();
      return;
    }
    this.ask(
      'Descartar cambios',
      'Descartar',
      'Hay cambios sin guardar en los horarios. ¿Desea descartarlos?',
      () => this.cancelled.emit(),
      document.activeElement as HTMLElement | null,
    );
  }

  protected keepEditing(): void {
    this.confirmation.set(null);
    const previous = this.focusBeforeConfirm;
    afterNextRender(() => previous?.focus(), { injector: this.injector });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    // Con la confirmación abierta, Escape es suyo.
    if (this.confirmation()) return;
    if (this.importOpen()) {
      this.importOpen.set(false);
      this.focusImportButton();
      return;
    }
    const source = this.copySource();
    if (source) {
      this.toggleCopy(source);
      return;
    }
    this.requestCancel();
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.validation().errors.length === 0 && !this.saving()) {
      this.saved.emit(toConfig(this.draft()));
    }
  }

  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.requestCancel();
    }
  }

  /** Un clic fuera de los menús «Copiar a…» e «Importar de otro equipo…» los cierra. */
  protected onDialogClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.copySource() && !target.closest('.copy')) {
      this.copySource.set(null);
    }
    if (this.importOpen() && !target.closest('.import')) {
      this.importOpen.set(false);
    }
  }

  private isDirty(): boolean {
    return JSON.stringify(toConfig(this.draft())) !== this.initial;
  }

  private ask(title: string, label: string, message: string, accept: () => void, focusOnCancel: HTMLElement | null): void {
    this.focusBeforeConfirm = focusOnCancel;
    this.confirmation.set({ title, label, message, accept });
  }

  /** El borrador nuevo lleva ids propios: no comparte nada con la configuración de origen. */
  private replaceDraft(config: ShiftConfig): void {
    this.draft.set(toDraft(config));
    this.selectedId.set(null);
    this.copySource.set(null);
    this.importedFrom.set(null);
  }

  private focusImportButton(): HTMLElement | null {
    const button = this.host.nativeElement.querySelector<HTMLElement>('.btn-import');
    button?.focus();
    return button;
  }

  private focusCopyButton(category: DayCategory): void {
    this.dayElement(category)?.querySelector<HTMLElement>('.copy-toggle')?.focus();
  }

  private dayElement(category: DayCategory): HTMLElement | null {
    return this.host.nativeElement.querySelector(`app-shift-timeline-day[data-category="${category}"]`);
  }
}
