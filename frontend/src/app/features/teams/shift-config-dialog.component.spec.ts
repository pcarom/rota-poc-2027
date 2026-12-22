import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ShiftConfigDialogComponent } from './shift-config-dialog.component';
import { ShiftConfig } from '../../core/models/team.model';
import { defaultShiftConfig } from '../../core/testing/default-shift-config';

describe('ShiftConfigDialogComponent', () => {
  let fixture: ComponentFixture<ShiftConfigDialogComponent>;
  let element: HTMLElement;
  let saved: ShiftConfig[];
  let cancelled: number;

  function create(config: ShiftConfig = defaultShiftConfig()): void {
    TestBed.configureTestingModule({ imports: [ShiftConfigDialogComponent] });
    fixture = TestBed.createComponent(ShiftConfigDialogComponent);
    fixture.componentRef.setInput('title', 'Horarios de Aaiun');
    fixture.componentRef.setInput('config', config);
    saved = [];
    cancelled = 0;
    fixture.componentInstance.saved.subscribe((value) => saved.push(value));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    element = fixture.nativeElement;
    document.body.appendChild(element);
    fixture.detectChanges();
  }

  afterEach(() => element.remove());

  const day = (category: string) => element.querySelector(`app-shift-timeline-day[data-category="${category}"]`) as HTMLElement;
  const bars = (category: string) => Array.from(day(category).querySelectorAll<HTMLButtonElement>('.bar'));
  const labels = (category: string) => bars(category).map((bar) => bar.getAttribute('aria-label'));
  const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();
  const click = (el: Element) => {
    (el as HTMLElement).click();
    fixture.detectChanges();
  };
  const addButton = (category: string, role: string) => day(category).querySelector(`[data-add="${role}"]`) as HTMLButtonElement;
  const key = (el: Element, name: string, modifiers: KeyboardEventInit = {}) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...modifiers }));
    fixture.detectChanges();
  };
  const inspector = () => element.querySelector('.inspector') as HTMLElement | null;
  const choose = (field: string, value: string) => {
    const select = inspector()!.querySelector(`select[data-field="${field}"]`) as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };
  const submit = () => element.querySelector('.btn-submit') as HTMLButtonElement;
  const confirmDialog = () => element.querySelector('app-confirm-dialog');
  const errors = () => Array.from(element.querySelectorAll('.messages button.is-error'), text);
  const warnings = () => Array.from(element.querySelectorAll('.messages button.is-warning'), text);

  it('muestra el título y los siete tipos de día en orden, con la ayuda del segundo festivo consecutivo', () => {
    create();
    expect(text(element.querySelector('.dialog-title'))).toBe('Horarios de Aaiun');
    expect(Array.from(element.querySelectorAll('app-shift-timeline-day h4'), text)).toEqual([
      'Lunes a jueves',
      'Viernes',
      'Sábado',
      'Domingo',
      'Festivo',
      'Segundo festivo consecutivo',
      'Festivo especial',
    ]);
    expect(text(day('consecutive_holiday'))).toContain('Festivo cuyo día anterior también es festivo (los domingos cuentan).');
    expect(text(element)).toContain(
      'Se aplica a los cuadrantes del periodo 2027-2028 en adelante al generarlos. Los cuadrantes ya generados no cambian hasta que se regeneran.',
    );
    expect(labels('weekday')).toEqual([
      'Guardia AC, Lunes a jueves, de 15:00 a 08:00 del día siguiente, 17 h',
      'Guardia AP, Lunes a jueves, de 15:00 a 08:00 del día siguiente, 17 h',
      'Refuerzo, Lunes a jueves, de 15:00 a 22:00, 7 h',
    ]);
    expect(text(element.querySelector('.messages'))).toBe('✓ Sin errores. Todo coincide con lo habitual.');
  });

  it('añade un turno, lo selecciona y lo enfoca, hasta un máximo de 3 por papel', () => {
    create();
    click(addButton('saturday', 'ac'));
    expect(bars('saturday')).toHaveLength(4);
    expect(document.activeElement).toBe(bars('saturday')[1]);
    expect(inspector()).not.toBeNull();

    click(addButton('saturday', 'ac'));
    expect(addButton('saturday', 'ac').disabled).toBe(true);
    expect(addButton('saturday', 'ac').title).toBe('Máximo 3 por día');
  });

  it('el inspector cambia horas y papel, duplica y quita', () => {
    create();
    click(bars('saturday')[2]);
    choose('end', '16');
    expect(labels('saturday')[2]).toBe('Refuerzo, Sábado, de 10:00 a 16:00, 6 h, distinto de lo habitual');
    expect(text(inspector()!.querySelector('output'))).toBe('6 h');
    expect(text(day('saturday'))).toContain('Distinto de lo habitual');

    click(inspector()!.querySelector('.duplicate')!);
    expect(bars('saturday')).toHaveLength(4);
    choose('role', 'ac');
    expect(labels('saturday')[1]).toContain('Guardia AC, Sábado, de 10:00 a 16:00');
    choose('start', '12');
    expect(labels('saturday')[1]).toContain('de 12:00 a 16:00');

    click(inspector()!.querySelector('.remove')!);
    expect(bars('saturday')).toHaveLength(3);
    expect(inspector()).toBeNull();
  });

  it('al pulsar de nuevo la barra seleccionada se cierra el inspector', () => {
    create();
    click(bars('weekday')[0]);
    expect(inspector()).not.toBeNull();
    click(bars('weekday')[0]);
    expect(inspector()).toBeNull();
  });

  it('con el teclado mueve, cambia el fin y el inicio y conserva el foco', () => {
    create();
    const bar = bars('weekday')[0];
    bar.focus();
    key(bar, 'ArrowRight');
    expect(labels('weekday')[0]).toContain('de 16:00 a 09:00');
    key(bar, 'ArrowLeft', { shiftKey: true });
    expect(labels('weekday')[0]).toContain('de 16:00 a 08:00');
    key(bar, 'ArrowLeft', { altKey: true });
    expect(labels('weekday')[0]).toContain('de 15:00 a 08:00');
    expect(document.activeElement).toBe(bar);
  });

  it('Supr quita el turno y enfoca el vecino del mismo día o, si no queda, el botón de añadir', () => {
    create();
    const [, ap, refuerzo] = bars('friday');
    ap.focus();
    key(ap, 'Delete');
    expect(document.activeElement).toBe(refuerzo);
    key(refuerzo, 'Delete');
    expect(document.activeElement).toBe(bars('friday')[0]);
    key(bars('friday')[0], 'Delete');
    expect(document.activeElement).toBe(addButton('friday', 'ac'));
    expect(text(day('friday'))).toContain('Este día no tiene ningún turno. Añada una guardia o un refuerzo.');
  });

  it('arrastra con el puntero y pointercancel revierte', () => {
    create();
    const bar = bars('weekday')[0];
    Object.defineProperty(bar.parentElement!, 'clientWidth', { value: 480 });
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
      bar.dispatchEvent(event);
      fixture.detectChanges();
    };
    pointer('pointerdown', 100);
    pointer('pointermove', 120);
    expect(labels('weekday')[0]).toContain('de 17:00 a 10:00');
    pointer('pointercancel', 120);
    expect(labels('weekday')[0]).toContain('de 15:00 a 08:00');

    pointer('pointerdown', 100);
    pointer('pointermove', 90);
    pointer('pointerup', 90);
    click(bar);
    expect(labels('weekday')[0]).toContain('de 14:00 a 07:00');
    expect(inspector()).not.toBeNull();
  });

  it('copia los turnos de un día a los marcados', () => {
    create();
    click(bars('saturday')[2]);
    choose('end', '16');
    click(day('saturday').querySelector('.copy-toggle')!);
    const boxes = Array.from(day('saturday').querySelectorAll<HTMLInputElement>('.popover input'));
    expect(boxes.map((box) => box.value)).toEqual([
      'weekday', 'friday', 'sunday', 'holiday', 'consecutive_holiday', 'special_holiday',
    ]);
    boxes[2].checked = true;
    click(day('saturday').querySelector('.copy-apply')!);

    expect(day('saturday').querySelector('.popover')).toBeNull();
    expect(labels('sunday')[2]).toContain('de 10:00 a 16:00');
    expect(labels('holiday')[2]).toContain('de 10:00 a 22:00');
    expect(document.activeElement).toBe(day('saturday').querySelector('.copy-toggle'));
  });

  it('Escape cierra el menú de copia sin cancelar el diálogo', () => {
    create();
    click(day('friday').querySelector('.copy-toggle')!);
    key(document.body, 'Escape');
    expect(element.querySelector('.popover')).toBeNull();
    expect(cancelled).toBe(0);
  });

  it('un refuerzo que no acaba el mismo día bloquea Guardar y su mensaje lleva a la barra', () => {
    create();
    const bar = bars('friday')[2];
    click(bar);
    choose('start', '22');
    expect(errors()).toEqual([
      'Error. Viernes: el refuerzo de 22:00 a 22:00 debe acabar el mismo día, después de empezar. Cambie el inicio o el fin.',
    ]);
    expect(submit().disabled).toBe(true);

    click(bar);
    click(element.querySelector('.messages button.is-error')!);
    expect(document.activeElement).toBe(bar);
    expect(inspector()).not.toBeNull();
  });

  it('avisa de los días sin guardia sin bloquear Guardar', () => {
    const config = defaultShiftConfig();
    config.sunday.ac = [];
    config.holiday.ac = [];
    create(config);
    expect(warnings()).toEqual(['Aviso. Sin guardia AC: Domingo y Festivo. Esos días no habrá ningún AC de guardia.']);
    expect(submit().disabled).toBe(false);
    click(element.querySelector('.messages button.is-warning')!);
    expect(document.activeElement).toBe(addButton('sunday', 'ac'));
  });

  it('emite la configuración completa sin ids y sin modificar la recibida', () => {
    create();
    click(addButton('saturday', 'refuerzos'));
    choose('end', '16');
    click(submit());

    const expected = defaultShiftConfig();
    expected.saturday.refuerzos.push({ start: '10:00', end: '16:00' });
    expect(saved).toEqual([expected]);
    expect(fixture.componentInstance.config()).toEqual(defaultShiftConfig());
  });

  it('«Volver a lo habitual» restaura los valores por defecto', () => {
    const config = defaultShiftConfig();
    config.weekday.ac = [];
    create(config);
    expect(text(element.querySelector('.is-ok'))).toBe('✓ Sin errores. 1 de 7 tipos de día se aparta de lo habitual.');
    click(element.querySelector('.btn-default')!);
    click(submit());
    expect(saved).toEqual([defaultShiftConfig()]);
  });

  it('muestra el error del servidor y no guarda mientras se está guardando', () => {
    create();
    fixture.componentRef.setInput('error', 'Falta la configuración de Sábado.');
    fixture.detectChanges();
    expect(text(element.querySelector('footer .server-error'))).toBe('Falta la configuración de Sábado.');

    fixture.componentRef.setInput('saving', true);
    fixture.detectChanges();
    expect(submit().disabled).toBe(true);
  });

  it('sin cambios, cancela directamente con el botón, con Escape y al pulsar el fondo', () => {
    create();
    click(element.querySelector('.btn-cancel')!);
    key(document.body, 'Escape');
    click(element.querySelector('.dialog-backdrop')!);
    expect(cancelled).toBe(3);
    expect(confirmDialog()).toBeNull();
  });

  it('con cambios sin guardar pide confirmación antes de descartar', () => {
    create();
    click(addButton('weekday', 'ac'));
    click(element.querySelector('.btn-cancel')!);
    expect(text(confirmDialog())).toContain('Hay cambios sin guardar en los horarios. ¿Desea descartarlos?');
    expect(cancelled).toBe(0);

    key(document.body, 'Escape');
    expect(confirmDialog()).toBeNull();
    expect(cancelled).toBe(0);

    click(element.querySelector('.dialog-backdrop')!);
    click(element.querySelector('app-confirm-dialog .btn-confirm')!);
    expect(cancelled).toBe(1);
  });

  describe('importar los horarios de otro equipo', () => {
    const origin = () => {
      const config = defaultShiftConfig();
      config.saturday.refuerzos = [{ start: '10:00', end: '16:00' }];
      return { id: 2, name: 'Urgencias Norte', doctors: [], shift_config: config };
    };

    function createWithTeams(teams = [origin()]): void {
      create();
      fixture.componentRef.setInput('otherTeams', teams);
      fixture.detectChanges();
    }

    const importButton = () => element.querySelector('.btn-import') as HTMLButtonElement | null;
    const importTeam = () => {
      click(importButton()!);
      click(element.querySelector('.import-team')!);
    };

    it('sin otros equipos no hay botón', () => {
      create();
      expect(importButton()).toBeNull();
    });

    it('sustituye el borrador sin guardar ni pedir confirmación si no había cambios', () => {
      const team = origin();
      createWithTeams([team]);
      click(importButton()!);
      expect(document.activeElement).toBe(element.querySelector('.import-team'));
      click(element.querySelector('.import-team')!);

      expect(confirmDialog()).toBeNull();
      expect(labels('saturday')[2]).toContain('de 10:00 a 16:00');
      expect(text(element.querySelector('.is-imported'))).toBe(
        'Horarios importados de «Urgencias Norte». Revíselos y pulse Guardar.',
      );
      expect(saved).toEqual([]);

      click(bars('saturday')[2]);
      choose('end', '18');
      expect(team.shift_config).toEqual(origin().shift_config);
      click(submit());
      const expected = origin().shift_config;
      expected.saturday.refuerzos[0].end = '18:00';
      expect(saved).toEqual([expected]);
    });

    it('con cambios sin guardar pide confirmación antes de sustituir', () => {
      createWithTeams();
      click(addButton('weekday', 'ac'));
      importTeam();
      expect(text(confirmDialog())).toContain('Se sustituirán por los de «Urgencias Norte».');
      click(element.querySelector('app-confirm-dialog .btn-cancel')!);
      expect(bars('weekday')).toHaveLength(4);

      importTeam();
      click(element.querySelector('app-confirm-dialog .btn-confirm')!);
      expect(confirmDialog()).toBeNull();
      expect(bars('weekday')).toHaveLength(3);
      expect(cancelled).toBe(0);
    });

    it('Escape cierra la lista sin cerrar el diálogo', () => {
      createWithTeams();
      click(importButton()!);
      key(document.body, 'Escape');
      expect(element.querySelector('.import-list')).toBeNull();
      expect(document.activeElement).toBe(importButton());
      expect(cancelled).toBe(0);
    });
  });
});
