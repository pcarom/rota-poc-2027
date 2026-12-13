import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ShiftConfigDialogComponent } from './shift-config-dialog.component';
import { ShiftConfig } from '../../core/models/team.model';
import { defaultShiftConfig } from '../../core/testing/default-shift-config';

describe('ShiftConfigDialogComponent', () => {
  let fixture: ComponentFixture<ShiftConfigDialogComponent>;
  let element: HTMLElement;
  let saved: ShiftConfig[];
  let cancelled: number;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ShiftConfigDialogComponent] });
    fixture = TestBed.createComponent(ShiftConfigDialogComponent);
    fixture.componentRef.setInput('title', 'Horarios de Aaiun');
    fixture.componentRef.setInput('config', defaultShiftConfig());
    saved = [];
    cancelled = 0;
    fixture.componentInstance.saved.subscribe((config) => saved.push(config));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    fixture.detectChanges();
    element = fixture.nativeElement;
  });

  const row = (category: string) => element.querySelector(`tr[data-category="${category}"]`) as HTMLElement;
  const select = (category: string, field: string) =>
    row(category).querySelector(`select[data-field="${field}"]`) as HTMLSelectElement;
  const hours = (category: string, field: string) =>
    (row(category).querySelector(`[data-hours="${field}"]`) as HTMLElement).textContent!.trim();
  const choose = (category: string, field: string, value: string) => {
    const el = select(category, field);
    el.value = value;
    el.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };
  const submit = () => element.querySelector('.btn-submit') as HTMLButtonElement;

  it('muestra el título y una fila por categoría, en orden y con sus etiquetas', () => {
    expect(element.querySelector('.dialog-title')?.textContent).toBe('Horarios de Aaiun');
    const rows = Array.from(element.querySelectorAll('tbody tr'));
    expect(rows.map((r) => r.getAttribute('data-category'))).toEqual([
      'weekday',
      'friday',
      'saturday',
      'sunday',
      'holiday',
      'special_holiday',
    ]);
    expect(rows.map((r) => r.querySelector('th')?.textContent?.trim())).toEqual([
      'Lunes a jueves',
      'Viernes',
      'Sábado',
      'Domingo',
      'Festivo',
      'Festivo especial',
    ]);
    expect(element.textContent).toContain(
      'Se aplica a los cuadrantes del periodo 2027-2028 en adelante al generarlos. Los cuadrantes ya generados no cambian hasta que se regeneran.',
    );
  });

  it('calcula en vivo las horas de guardia y de refuerzo', () => {
    expect(hours('weekday', 'guardia')).toBe('17 h');
    expect(hours('friday', 'guardia')).toBe('18 h');
    expect(hours('saturday', 'guardia')).toBe('24 h');
    expect(hours('sunday', 'guardia')).toBe('23 h');
    expect(hours('weekday', 'refuerzo')).toBe('7 h');
    expect(hours('saturday', 'refuerzo')).toBe('12 h');

    choose('saturday', 'refuerzo-start', '09:00');
    choose('saturday', 'refuerzo-end', '15:00');
    expect(hours('saturday', 'refuerzo')).toBe('6 h');
    choose('saturday', 'guardia-end', '10:00');
    expect(hours('saturday', 'guardia')).toBe('1 h');
  });

  it('un refuerzo que no termina después de empezar muestra un marcador corto, un aviso con la fila y deshabilita Guardar', () => {
    const alert = () => fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement | null;
    expect(submit().disabled).toBe(false);
    expect(alert()).toBeNull();

    choose('friday', 'refuerzo-end', '15:00');
    expect(hours('friday', 'refuerzo')).toBe('No válido');
    expect(row('friday').textContent).not.toContain('debe terminar');
    expect(alert()?.textContent?.trim()).toBe('El refuerzo de Viernes debe terminar el mismo día, después de empezar.');
    expect(submit().disabled).toBe(true);

    choose('saturday', 'refuerzo-end', '10:00');
    expect(alert()?.textContent?.trim()).toBe('El refuerzo de Viernes y Sábado debe terminar el mismo día, después de empezar.');

    choose('weekday', 'refuerzo-end', '15:00');
    expect(alert()?.textContent?.trim()).toBe('El refuerzo de Lunes a jueves, Viernes y Sábado debe terminar el mismo día, después de empezar.');

    choose('weekday', 'refuerzo-end', '22:00');
    choose('saturday', 'refuerzo-end', '22:00');
    choose('friday', 'refuerzo-end', '22:00');
    expect(alert()).toBeNull();
    expect(submit().disabled).toBe(false);
  });

  it('emite la configuración editada al guardar sin modificar la recibida', () => {
    choose('saturday', 'refuerzo-start', '09:00');
    choose('saturday', 'refuerzo-end', '15:00');
    choose('holiday', 'refuerzos', '2');
    submit().click();
    fixture.detectChanges();

    const expected = defaultShiftConfig();
    expected.saturday.refuerzo = { start: '09:00', end: '15:00' };
    expected.holiday.refuerzos = 2;
    expect(saved).toEqual([expected]);
    expect(fixture.componentInstance.config()).toEqual(defaultShiftConfig());
  });

  it('muestra el error del servidor y no guarda mientras se está guardando', () => {
    fixture.componentRef.setInput('error', 'No se han podido guardar los horarios: Falta la configuración de Sábado.');
    fixture.detectChanges();
    expect(element.querySelector('.field-error')?.textContent?.trim()).toBe(
      'No se han podido guardar los horarios: Falta la configuración de Sábado.',
    );

    fixture.componentRef.setInput('saving', true);
    fixture.detectChanges();
    expect(submit().disabled).toBe(true);
  });

  it('cancela con el botón, con Escape y al pulsar el fondo', () => {
    (element.querySelector('.btn-cancel') as HTMLButtonElement).click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    (element.querySelector('.dialog-backdrop') as HTMLElement).click();
    expect(cancelled).toBe(3);
  });
});
