import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DayVacationsDialogComponent } from './day-vacations-dialog.component';
import { Doctor } from '../core/models/doctor.model';

describe('DayVacationsDialogComponent', () => {
  let fixture: ComponentFixture<DayVacationsDialogComponent>;
  let element: HTMLElement;
  let saved: { until: string | null; doctorIds: string[] }[];
  let cancelled: number;

  const doctors: Doctor[] = [
    { id: 'ac-1', name: 'Dra. Garcia', department: 'Medicina General', rota_type: 'AC', vacations: [{ start: '2026-08-03', end: '2026-08-07' }] },
    { id: 'ac-2', name: 'Dr. Lopez', department: 'Pediatria', rota_type: 'AC' },
    { id: 'ap-1', name: 'Dr. Navarro', department: 'Urologia', rota_type: 'AP', vacations: [{ start: '2026-09-01', end: '2026-09-02' }] },
  ];

  function setup(inputs: { doctors?: Doctor[]; error?: string | null; saving?: boolean } = {}) {
    TestBed.configureTestingModule({ imports: [DayVacationsDialogComponent] });
    fixture = TestBed.createComponent(DayVacationsDialogComponent);
    fixture.componentRef.setInput('date', '2026-08-05');
    fixture.componentRef.setInput('doctors', inputs.doctors ?? doctors);
    if (inputs.error !== undefined) fixture.componentRef.setInput('error', inputs.error);
    if (inputs.saving !== undefined) fixture.componentRef.setInput('saving', inputs.saving);
    saved = [];
    cancelled = 0;
    fixture.componentInstance.saved.subscribe((value) => saved.push(value));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    fixture.detectChanges();
    element = fixture.nativeElement;
  }

  const checkbox = (id: string) => element.querySelector(`#vac-doctor-${id}`) as HTMLInputElement;
  const until = () => element.querySelector('#vac-until') as HTMLInputElement;
  const submit = () => element.querySelector('.btn-submit') as HTMLButtonElement;
  const toggle = (id: string) => {
    checkbox(id).click();
    fixture.detectChanges();
  };
  const setUntil = (value: string) => {
    until().value = value;
    until().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  it('titula con la fecha larga en español', () => {
    setup();
    expect(element.querySelector('.dialog-title')?.textContent?.trim()).toBe('Vacaciones del miércoles, 5 de agosto de 2026');
  });

  it('agrupa las casillas en AC y AP', () => {
    setup();
    const groups = Array.from(element.querySelectorAll('.group'));
    expect(groups.map((g) => g.querySelector('.group-title')!.textContent!.trim())).toEqual(['AC', 'AP']);
    expect(Array.from(groups[0].querySelectorAll('label')).map((l) => l.textContent!.trim())).toEqual(['Dra. Garcia', 'Dr. Lopez']);
    expect(Array.from(groups[1].querySelectorAll('label')).map((l) => l.textContent!.trim())).toEqual(['Dr. Navarro']);
  });

  it('omite el grupo que no tiene profesionales', () => {
    setup({ doctors: [doctors[0]] });
    expect(Array.from(element.querySelectorAll('.group-title')).map((t) => t.textContent!.trim())).toEqual(['AC']);
  });

  it('marca de entrada a quien ya está de vacaciones ese día', () => {
    setup();
    expect(checkbox('ac-1').checked).toBe(true);
    expect(checkbox('ac-2').checked).toBe(false);
    // Sus vacaciones de septiembre no cuentan para el 5 de agosto
    expect(checkbox('ap-1').checked).toBe(false);
  });

  it('el campo «Hasta (opcional)» arranca vacío y su mínimo es el día', () => {
    setup();
    expect(element.querySelector('label[for="vac-until"]')?.textContent?.trim()).toBe('Hasta (opcional)');
    expect(until().type).toBe('date');
    expect(until().min).toBe('2026-08-05');
    expect(until().value).toBe('');
  });

  it('Guardar sin «Hasta» emite until null y los marcados', () => {
    setup();
    toggle('ac-2');
    submit().click();
    expect(saved).toEqual([{ until: null, doctorIds: ['ac-1', 'ac-2'] }]);
  });

  it('Guardar con «Hasta» emite esa fecha', () => {
    setup();
    toggle('ap-1');
    setUntil('2026-08-12');
    submit().click();
    expect(saved).toEqual([{ until: '2026-08-12', doctorIds: ['ac-1', 'ap-1'] }]);
  });

  it('desmarcar a alguien lo quita de los emitidos', () => {
    setup();
    toggle('ac-1');
    submit().click();
    expect(saved).toEqual([{ until: null, doctorIds: [] }]);
  });

  it('un «Hasta» anterior al día avisa y bloquea Guardar', () => {
    setup();
    setUntil('2026-08-01');
    expect(element.querySelector('.field-error')?.textContent).toContain('no puede ser anterior');
    expect(submit().disabled).toBe(true);
    submit().click();
    expect(saved).toEqual([]);
  });

  it('muestra el error del servidor y no bloquea Guardar', () => {
    setup({ error: 'No se han podido guardar las vacaciones' });
    expect(element.querySelector('.field-error')?.textContent?.trim()).toBe('No se han podido guardar las vacaciones');
    expect(submit().disabled).toBe(false);
  });

  it('mientras guarda deshabilita Guardar', () => {
    setup({ saving: true });
    expect(submit().disabled).toBe(true);
  });

  it('Cancelar, Escape y el fondo cancelan', () => {
    setup();
    (element.querySelector('.btn-cancel') as HTMLButtonElement).click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    (element.querySelector('.dialog-backdrop') as HTMLElement).click();
    expect(cancelled).toBe(3);
  });

  it('un clic dentro del diálogo no cancela', () => {
    setup();
    (element.querySelector('.dialog') as HTMLElement).click();
    expect(cancelled).toBe(0);
  });
});
