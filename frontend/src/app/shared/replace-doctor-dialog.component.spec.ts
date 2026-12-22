import { TestBed } from '@angular/core/testing';
import { ReplaceDoctorDialogComponent } from './replace-doctor-dialog.component';

describe('ReplaceDoctorDialogComponent', () => {
  const garcia = { doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'guardia' as const };
  const lopez = { doctor_id: 'doc-002', doctor_name: 'Dr. Lopez', role: 'refuerzo' as const };
  const ruiz = { doctor_id: 'doc-003', doctor_name: 'Dr. Ruiz', role: 'refuerzo' as const };

  function createDialog() {
    TestBed.configureTestingModule({ imports: [ReplaceDoctorDialogComponent] });
    const fixture = TestBed.createComponent(ReplaceDoctorDialogComponent);
    fixture.componentRef.setInput('date', '15 de marzo');
    fixture.componentRef.setInput('doctorName', 'Dr. Navarro');
    fixture.componentRef.setInput('rotaType', 'AC');
    fixture.componentRef.setInput('guardias', [garcia]);
    fixture.componentRef.setInput('refuerzos', [
      { doctor: lopez, rotaType: 'AP' },
      { doctor: ruiz, rotaType: 'AC' },
    ]);
    fixture.detectChanges();
    return fixture;
  }

  const texts = (el: HTMLElement, selector: string) =>
    Array.from(el.querySelectorAll(selector)).map((b) => b.textContent?.trim());

  it('ofrece, en orden, sustituir la guardia, sustituir cada refuerzo y añadir al refuerzo', () => {
    const el: HTMLElement = createDialog().nativeElement;

    expect(texts(el, 'button:not(.btn-cancel)')).toEqual([
      'Sustituir a Dr. Garcia en la guardia AC',
      'Sustituir a Dr. Lopez en el refuerzo',
      'Sustituir a Dr. Ruiz (AC) en el refuerzo',
      'Añadir al refuerzo',
    ]);
  });

  it('sin guardia sustituible no ofrece esa opción', () => {
    const fixture = createDialog();
    fixture.componentRef.setInput('guardias', []);
    fixture.componentRef.setInput('refuerzos', []);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('[data-testid="replace-guardia-option"]')).toBeNull();
    expect(texts(el, 'button:not(.btn-cancel)')).toEqual(['Añadir al refuerzo']);
  });

  it('con cobertura AC la ofrece tras la guardia propia y emite el grupo AP', () => {
    const fixture = createDialog();
    const torres = { doctor_id: 'doc-012', doctor_name: 'Dr. Torres', role: 'guardia_ac' as const };
    fixture.componentRef.setInput('rotaType', 'AP');
    fixture.componentRef.setInput('acCovers', [torres]);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const choices: unknown[] = [];
    fixture.componentInstance.selected.subscribe((c) => choices.push(c));

    expect(texts(el, 'button:not(.btn-cancel)')).toEqual([
      'Sustituir a Dr. Garcia en la guardia AP',
      'Sustituir a Dr. Torres en la guardia AC',
      'Sustituir a Dr. Lopez en el refuerzo',
      'Sustituir a Dr. Ruiz (AC) en el refuerzo',
      'Añadir al refuerzo',
    ]);
    (el.querySelector('[data-testid="replace-ac-cover-option"]') as HTMLElement).click();
    expect(choices).toEqual([{ doctor_id: 'doc-012', doctor_name: 'Dr. Torres', rota_type: 'AP' }]);
  });

  it('sin cobertura AC no aparece esa opción', () => {
    const el: HTMLElement = createDialog().nativeElement;

    expect(el.querySelector('[data-testid="replace-ac-cover-option"]')).toBeNull();
  });

  it('emite added al pulsar Añadir al refuerzo', () => {
    const fixture = createDialog();
    let added = 0;
    fixture.componentInstance.added.subscribe(() => added++);

    fixture.nativeElement.querySelector('[data-testid="add-doctor-option"]').click();

    expect(added).toBe(1);
  });

  it('emite selected con el profesional y su grupo', () => {
    const fixture = createDialog();
    const choices: unknown[] = [];
    fixture.componentInstance.selected.subscribe((c) => choices.push(c));

    fixture.nativeElement.querySelector('[data-testid="replace-guardia-option"]').click();
    fixture.nativeElement.querySelectorAll('[data-testid="replace-refuerzo-option"]')[0].click();

    expect(choices).toEqual([
      { doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', rota_type: 'AC' },
      { doctor_id: 'doc-002', doctor_name: 'Dr. Lopez', rota_type: 'AP' },
    ]);
  });

  it('emite cancelled al pulsar Cancelar', () => {
    const fixture = createDialog();
    let cancelled = 0;
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);

    fixture.nativeElement.querySelector('.btn-cancel').click();

    expect(cancelled).toBe(1);
  });

  it('ofrece todas las guardias del día, cada una con su horario', () => {
    const fixture = createDialog();
    const shift = (start: string, end: string, hours: number) => ({ shift_start: start, shift_end: end, duration_hours: hours });
    fixture.componentRef.setInput('guardias', [
      { ...garcia, ...shift('09:00', '21:00', 12) },
      { doctor_id: 'doc-004', doctor_name: 'Dr. Soto', role: 'guardia', ...shift('21:00', '09:00+1', 12) },
    ]);
    fixture.componentRef.setInput('refuerzos', [{ doctor: { ...lopez, ...shift('10:00', '16:00', 6) }, rotaType: 'AP' }]);
    fixture.detectChanges();

    expect(texts(fixture.nativeElement, 'button:not(.btn-cancel)')).toEqual([
      'Sustituir a Dr. Garcia en la guardia AC (09:00–21:00 · 12 h)',
      'Sustituir a Dr. Soto en la guardia AC (21:00–09:00+1 · 12 h)',
      'Sustituir a Dr. Lopez en el refuerzo (10:00–16:00 · 6 h)',
      'Añadir al refuerzo',
    ]);
  });
});
