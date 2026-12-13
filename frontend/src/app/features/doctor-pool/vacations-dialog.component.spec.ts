import { ComponentFixture, TestBed } from '@angular/core/testing';
import { VacationsDialogComponent } from './vacations-dialog.component';
import { Doctor, VacationRange } from '../../core/models/doctor.model';

describe('VacationsDialogComponent', () => {
  let fixture: ComponentFixture<VacationsDialogComponent>;
  let element: HTMLElement;
  let saved: VacationRange[][];
  let cancelled: number;

  const doctor: Doctor = { id: 'doc-001', name: 'Dra. Garcia', department: 'Medicina General', rota_type: 'AC' };

  function setup(inputs: { vacations?: VacationRange[]; assigned?: [string, string][]; error?: string | null; saving?: boolean } = {}) {
    TestBed.configureTestingModule({ imports: [VacationsDialogComponent] });
    fixture = TestBed.createComponent(VacationsDialogComponent);
    fixture.componentRef.setInput('doctor', doctor);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('vacations', inputs.vacations ?? []);
    fixture.componentRef.setInput('assignedDates', new Map(inputs.assigned ?? []));
    if (inputs.error !== undefined) fixture.componentRef.setInput('error', inputs.error);
    if (inputs.saving !== undefined) fixture.componentRef.setInput('saving', inputs.saving);
    saved = [];
    cancelled = 0;
    fixture.componentInstance.saved.subscribe((ranges) => saved.push(ranges));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    fixture.detectChanges();
    element = fixture.nativeElement;
  }

  const day = (iso: string) => element.querySelector(`button.day[data-date="${iso}"]`) as HTMLButtonElement;
  const click = (iso: string, shiftKey = false) => {
    day(iso).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
    fixture.detectChanges();
  };
  const periods = () => Array.from(element.querySelectorAll('.period')).map((p) => p.querySelector('.period-label')!.textContent!.trim());
  const selected = () => Array.from(element.querySelectorAll('button.day.on')).map((d) => d.getAttribute('data-date'));
  const save = () => (element.querySelector('.btn-submit') as HTMLButtonElement).click();

  it('muestra el título, el subtítulo con nombre, grupo y departamento y la ayuda', () => {
    setup();
    expect(element.querySelector('.dialog-title')?.textContent?.trim()).toBe('Vacaciones del profesional');
    expect(element.querySelector('.dialog-subtitle')?.textContent?.trim()).toBe('Dra. Garcia · AC · Medicina General');
    expect(element.textContent).toContain(
      'Haga clic en un día para marcarlo o desmarcarlo; con Mayús + clic marca un periodo.',
    );
  });

  it('dibuja los 12 meses del periodo, de febrero a enero, con sus nombres en español y empieza la semana en lunes', () => {
    setup();
    const names = Array.from(element.querySelectorAll('.month-name')).map((n) => n.textContent!.trim());
    expect(names).toEqual([
      'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
      'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre', 'Enero',
    ]);
    expect(Array.from(element.querySelectorAll('.mini-month')[0].querySelectorAll('.weekday')).map((w) => w.textContent!.trim()))
      .toEqual(['L', 'M', 'X', 'J', 'V', 'S', 'D']);
    expect(element.querySelectorAll('button.day').length).toBe(365);
    // El 1 de febrero de 2026 es domingo: seis huecos antes.
    const firstCells = Array.from(element.querySelectorAll('.mini-month')[0].querySelectorAll('.cells > *')).slice(7, 14);
    expect(firstCells.map((c) => c.classList.contains('blank'))).toEqual([true, true, true, true, true, true, false]);
  });

  it('empieza el 1 de febrero de Y y acaba el 31 de enero de Y+1', () => {
    setup();
    const dates = Array.from(element.querySelectorAll('button.day')).map((d) => d.getAttribute('data-date')!);
    expect(dates[0]).toBe('2026-02-01');
    expect(dates[dates.length - 1]).toBe('2027-01-31');
    expect(dates).not.toContain('2026-01-31');
    expect(dates).not.toContain('2027-02-01');
    const lastMonth = element.querySelectorAll('.mini-month')[11];
    expect(lastMonth.querySelector('.day[data-date="2027-01-01"]')).not.toBeNull();
  });

  it('marca los fines de semana y los días con turno asignado', () => {
    setup({ assigned: [['2026-08-05', 'guardia AC']] });
    expect(day('2026-08-01').classList).toContain('weekend');
    expect(day('2026-08-03').classList).not.toContain('weekend');
    expect(day('2026-08-05').classList).toContain('assigned');
    expect(day('2026-08-05').getAttribute('title')).toContain('guardia AC');
    expect(day('2026-08-06').classList).not.toContain('assigned');
  });

  it('parte de las vacaciones recibidas y sólo pinta las del periodo', () => {
    setup({ vacations: [{ start: '2026-12-30', end: '2027-02-02' }, { start: '2026-01-05', end: '2026-01-07' }] });
    expect(selected()).toContain('2027-01-31');
    expect(selected()).not.toContain('2027-02-01');
    expect(selected()).not.toContain('2026-01-05');
    expect(periods()).toEqual(['30 dic – 31 ene · 33 días']);
  });

  it('un clic marca un día y otro clic lo desmarca', () => {
    setup();
    click('2026-08-05');
    expect(selected()).toEqual(['2026-08-05']);
    expect(day('2026-08-05').getAttribute('aria-pressed')).toBe('true');
    click('2026-08-05');
    expect(selected()).toEqual([]);
  });

  it('Mayús + clic marca todo el periodo desde el último día pulsado', () => {
    setup();
    click('2026-08-03');
    click('2026-08-06', true);
    expect(selected()).toEqual(['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06']);
    expect(periods()).toEqual(['3–6 ago · 4 días']);
  });

  it('Mayús + clic funciona hacia atrás y entre meses', () => {
    setup();
    click('2026-09-02');
    click('2026-08-30', true);
    expect(selected()).toEqual(['2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02']);
  });

  it('Mayús + clic aplica el nuevo estado del día pulsado: sobre un día marcado desmarca el periodo', () => {
    setup({ vacations: [{ start: '2026-08-03', end: '2026-08-10' }] });
    click('2026-08-04');
    expect(selected()).toEqual(['2026-08-03', '2026-08-05', '2026-08-06', '2026-08-07', '2026-08-08', '2026-08-09', '2026-08-10']);
    click('2026-08-08', true);
    expect(selected()).toEqual(['2026-08-03', '2026-08-09', '2026-08-10']);
  });

  it('Mayús + clic sin día previo se comporta como un clic normal', () => {
    setup();
    click('2026-08-06', true);
    expect(selected()).toEqual(['2026-08-06']);
  });

  it('lista los periodos con su total y «Quitar» borra uno solo', () => {
    setup({ vacations: [{ start: '2026-08-03', end: '2026-08-05' }, { start: '2026-12-24', end: '2026-12-24' }] });
    expect(periods()).toEqual(['3–5 ago · 3 días', '24 dic · 1 día']);
    expect(element.querySelector('.total')?.textContent?.trim()).toBe('4 días');

    (element.querySelectorAll('.period .btn-remove')[0] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(periods()).toEqual(['24 dic · 1 día']);
    expect(element.querySelector('.total')?.textContent?.trim()).toBe('1 día');
    expect(selected()).toEqual(['2026-12-24']);
  });

  it('sin vacaciones muestra «Sin vacaciones en el periodo 2026-2027.»', () => {
    setup();
    expect(element.querySelector('.periods-empty')?.textContent?.trim()).toBe('Sin vacaciones en el periodo 2026-2027.');
  });

  describe('aviso de conflicto', () => {
    const assigned: [string, string][] = [
      ['2026-08-05', 'guardia AC'],
      ['2026-08-09', 'refuerzo'],
      ['2026-09-01', 'guardia AC'],
    ];

    it('no aparece sin días asignados dentro de las vacaciones', () => {
      setup({ assigned, vacations: [{ start: '2026-08-10', end: '2026-08-12' }] });
      expect(element.querySelector('.conflict-notice')).toBeNull();
    });

    it('lista los turnos asignados dentro de las vacaciones del borrador, en singular y en plural', () => {
      setup({ assigned });
      click('2026-08-05');
      expect(element.querySelector('.conflict-notice')?.textContent?.trim()).toBe(
        'Tiene 1 turno asignado en días de vacaciones: 5 ago (guardia AC).',
      );
      click('2026-08-09');
      expect(element.querySelector('.conflict-notice')?.textContent?.trim()).toBe(
        'Tiene 2 turnos asignados en días de vacaciones: 5 ago (guardia AC), 9 ago (refuerzo).',
      );
      click('2026-08-05');
      click('2026-08-09');
      expect(element.querySelector('.conflict-notice')).toBeNull();
    });
  });

  it('Guardar emite sólo los periodos del periodo mostrado y Cancelar no emite nada', () => {
    setup({ vacations: [{ start: '2026-01-29', end: '2026-02-03' }, { start: '2027-01-30', end: '2027-02-02' }] });
    click('2026-08-05');
    save();
    expect(saved).toEqual([[
      { start: '2026-02-01', end: '2026-02-03' },
      { start: '2026-08-05', end: '2026-08-05' },
      { start: '2027-01-30', end: '2027-01-31' },
    ]]);
  });

  it('Cancelar, Escape y el clic en el fondo cancelan; el clic dentro no', () => {
    setup();
    (element.querySelector('.btn-cancel') as HTMLButtonElement).click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    (element.querySelector('.dialog-backdrop') as HTMLElement).click();
    expect(cancelled).toBe(3);
    (element.querySelector('.dialog') as HTMLElement).click();
    expect(cancelled).toBe(3);
    expect(saved).toEqual([]);
  });

  it('muestra el error del servidor y no guarda mientras se está guardando', () => {
    setup({ error: 'No se han podido guardar las vacaciones: fallo', saving: true });
    expect(element.querySelector('.field-error')?.textContent?.trim()).toBe('No se han podido guardar las vacaciones: fallo');
    expect((element.querySelector('.btn-submit') as HTMLButtonElement).disabled).toBe(true);
    save();
    expect(saved).toEqual([]);
  });

  it('lleva el foco al diálogo al abrir', () => {
    setup();
    expect(document.activeElement).toBe(element.querySelector('.dialog'));
  });
});
