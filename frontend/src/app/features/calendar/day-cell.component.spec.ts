import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DayCellComponent } from './day-cell.component';
import { MergedDayAssignment } from '../../core/models/rota.model';
import { Doctor } from '../../core/models/doctor.model';

describe('DayCellComponent', () => {
  let component: DayCellComponent;
  let fixture: ComponentFixture<DayCellComponent>;

  const mockAssignment: MergedDayAssignment = {
    date: '2026-01-15',
    day_type: 'weekday',
    shift_start: '15:00',
    shift_end: '08:00+1',
    duration_hours: 17,
    acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia' }],
    apDoctors: [{ doctor_id: 'doc-002', doctor_name: 'Dr. Lopez' }],
  };

  const mockMultiDoctorAssignment: MergedDayAssignment = {
    date: '2026-01-15',
    day_type: 'weekday',
    shift_start: '15:00',
    shift_end: '08:00+1',
    duration_hours: 17,
    acDoctors: [
      { doctor_id: 'doc-001', doctor_name: 'Dr. Garcia' },
      { doctor_id: 'doc-002', doctor_name: 'Dr. Lopez' },
      { doctor_id: 'doc-003', doctor_name: 'Dr. Martinez' },
    ],
    apDoctors: [{ doctor_id: 'doc-011', doctor_name: 'Dr. Navarro' }],
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DayCellComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DayCellComponent);
    component = fixture.componentInstance;
  });

  it('should display day number', () => {
    fixture.componentRef.setInput('day', 15);
    fixture.componentRef.setInput('assignment', null);
    fixture.componentRef.setInput('dayType', 'weekday');
    fixture.detectChanges();

    const dayNumber = fixture.nativeElement.querySelector('.day-number');
    expect(dayNumber.textContent.trim()).toBe('15');
  });

  it('should display AC and AP doctor names when assignment exists', () => {
    fixture.componentRef.setInput('day', 15);
    fixture.componentRef.setInput('assignment', mockAssignment);
    fixture.componentRef.setInput('dayType', 'weekday');
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Dr. Garcia');
    expect(text).toContain('Dr. Lopez');

    const acSection = fixture.nativeElement.querySelector('.ac-section');
    const apSection = fixture.nativeElement.querySelector('.ap-section');
    expect(acSection).toBeTruthy();
    expect(apSection).toBeTruthy();
  });

  it('should show all doctors as pills when more than 2 per type', () => {
    fixture.componentRef.setInput('day', 15);
    fixture.componentRef.setInput('assignment', mockMultiDoctorAssignment);
    fixture.componentRef.setInput('dayType', 'weekday');
    fixture.detectChanges();

    const pills = fixture.nativeElement.querySelectorAll('.ac-section .doctor-pill');
    expect(pills.length).toBe(3);
    expect(pills[0].textContent).toContain('Dr. Garcia');
    expect(pills[1].textContent).toContain('Dr. Lopez');
    expect(pills[2].textContent).toContain('Dr. Martinez');
  });

  it('should visually distinguish weekday day type', () => {
    fixture.componentRef.setInput('day', 15);
    fixture.componentRef.setInput('assignment', null);
    fixture.componentRef.setInput('dayType', 'weekday');
    fixture.detectChanges();

    const cell = fixture.nativeElement.querySelector('.day-cell');
    expect(cell.classList.contains('day-weekday')).toBe(true);
  });

  it('should visually distinguish saturday day type', () => {
    fixture.componentRef.setInput('day', 17);
    fixture.componentRef.setInput('assignment', null);
    fixture.componentRef.setInput('dayType', 'saturday');
    fixture.detectChanges();

    const cell = fixture.nativeElement.querySelector('.day-cell');
    expect(cell.classList.contains('day-saturday')).toBe(true);
  });

  it('should visually distinguish holiday day type', () => {
    fixture.componentRef.setInput('day', 1);
    fixture.componentRef.setInput('assignment', null);
    fixture.componentRef.setInput('dayType', 'holiday');
    fixture.detectChanges();

    const cell = fixture.nativeElement.querySelector('.day-cell');
    expect(cell.classList.contains('day-holiday')).toBe(true);
  });

  it('should be a drop target for drag-and-drop', () => {
    fixture.componentRef.setInput('day', 15);
    fixture.componentRef.setInput('assignment', mockAssignment);
    fixture.componentRef.setInput('dayType', 'weekday');
    fixture.componentRef.setInput('date', '2026-01-15');
    fixture.detectChanges();

    const dropList = fixture.nativeElement.querySelector('.cdk-drop-list');
    expect(dropList).toBeTruthy();
  });

  it('should emit daySelected when clicking the cell', () => {
    fixture.componentRef.setInput('day', 15);
    fixture.componentRef.setInput('assignment', mockAssignment);
    fixture.componentRef.setInput('dayType', 'weekday');
    fixture.componentRef.setInput('date', '2026-01-15');
    fixture.detectChanges();

    const spy = vi.fn();
    component.daySelected.subscribe(spy);

    fixture.nativeElement.querySelector('.day-cell').click();

    expect(spy).toHaveBeenCalledWith('2026-01-15');
  });

  it('should expose a scrollable assignments container', () => {
    fixture.componentRef.setInput('day', 15);
    fixture.componentRef.setInput('assignment', mockMultiDoctorAssignment);
    fixture.componentRef.setInput('dayType', 'weekday');
    fixture.detectChanges();

    const assignments = fixture.nativeElement.querySelector('[data-testid="day-assignments"]');
    expect(assignments).toBeTruthy();
  });

  const fullDay: MergedDayAssignment = {
    date: '2026-12-24',
    day_type: 'holiday',
    shift_start: '09:00',
    shift_end: '08:00+1',
    duration_hours: 23,
    acDoctors: [
      { doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'guardia' },
      { doctor_id: 'doc-002', doctor_name: 'Dr. Lopez', role: 'refuerzo' },
    ],
    apDoctors: [
      { doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia' },
      { doctor_id: 'doc-012', doctor_name: 'Dr. Torres', role: 'refuerzo' },
    ],
  };

  function render(assignment: MergedDayAssignment, inputs: Record<string, unknown> = {}) {
    fixture.componentRef.setInput('day', 24);
    fixture.componentRef.setInput('assignment', assignment);
    fixture.componentRef.setInput('dayType', assignment.day_type);
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();
  }

  it('separa guardia AC, guardia AP y refuerzos del día', () => {
    render(fullDay);

    const ac = fixture.nativeElement.querySelectorAll('.ac-section .doctor-pill');
    const ap = fixture.nativeElement.querySelectorAll('.ap-section .doctor-pill');
    const refuerzos = fixture.nativeElement.querySelectorAll('.refuerzo-section .doctor-pill');

    expect([...ac].map((pill: Element) => pill.textContent!.trim())).toEqual(['Dr. Garcia']);
    expect([...ap].map((pill: Element) => pill.textContent!.trim())).toEqual(['Dr. Navarro']);
    expect([...refuerzos].map((pill: Element) => pill.textContent!.trim())).toEqual([
      'Dr. Torres',
      'Dr. Lopez (AC)',
    ]);
    expect(fixture.nativeElement.querySelector('.refuerzo-section .section-header').textContent.trim()).toBe(
      'REFUERZO',
    );
  });

  it('prefija los refuerzos con "R: " y distingue el refuerzo de un AC', () => {
    render(fullDay);

    const refuerzos: Element[] = [...fixture.nativeElement.querySelectorAll('.refuerzo-section .doctor-pill')];
    for (const pill of refuerzos) {
      expect(pill.classList.contains('refuerzo')).toBe(true);
    }
    // Cada refuerzo lleva el color de su grupo: AP verde, AC azul.
    expect(refuerzos[0].classList.contains('refuerzo-ap')).toBe(true);
    expect(refuerzos[0].classList.contains('refuerzo-ac')).toBe(false);
    expect(refuerzos[1].classList.contains('refuerzo-ac')).toBe(true);
    expect(refuerzos[1].classList.contains('refuerzo-ap')).toBe(false);
    expect(refuerzos[1].getAttribute('title')).toBe(
      'Refuerzo de un profesional AC para completar sus horas del mes',
    );
    // La guardia AP ya no lleva el prefijo de refuerzo.
    expect(fixture.nativeElement.querySelector('.ap-section .doctor-pill').classList.contains('refuerzo')).toBe(false);
  });

  describe('guardia AC cubierta por un profesional AP', () => {
    const coveredDay: MergedDayAssignment = {
      date: '2026-08-10',
      day_type: 'weekday',
      shift_start: '15:00',
      shift_end: '08:00+1',
      duration_hours: 17,
      acDoctors: [{ doctor_id: 'doc-002', doctor_name: 'Dr. Lopez', role: 'refuerzo' }],
      apDoctors: [
        { doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia' },
        { doctor_id: 'doc-012', doctor_name: 'Dr. Torres', role: 'guardia_ac' },
      ],
    };

    const names = (selector: string): string[] =>
      [...fixture.nativeElement.querySelectorAll(selector)].map((pill: Element) => pill.textContent!.trim());

    it('muestra la cobertura en el bloque AC con el sufijo «(AP)» y su title', () => {
      render(coveredDay);

      expect(names('.ac-section .doctor-pill')).toEqual(['Dr. Torres (AP)']);
      const pill: HTMLElement = fixture.nativeElement.querySelector('.ac-section .doctor-pill');
      expect(pill.getAttribute('title')).toBe('Guardia AC cubierta por un profesional AP');
    });

    it('no la repite como segunda guardia AP ni como refuerzo', () => {
      render(coveredDay);

      expect(names('.ap-section .doctor-pill')).toEqual(['Dr. Navarro']);
      expect(names('.refuerzo-section .doctor-pill')).toEqual(['Dr. Lopez (AC)']);
    });

    it('con una guardia AC normal la cobertura se añade tras ella', () => {
      render({
        ...coveredDay,
        acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'guardia' }],
      });

      expect(names('.ac-section .doctor-pill')).toEqual(['Dr. Garcia', 'Dr. Torres (AP)']);
    });

    it('si quien cubre está de vacaciones, el title de conflicto prevalece', () => {
      render(coveredDay, { absent: [{ id: 'doc-012', name: 'Dr. Torres', department: 'X', rota_type: 'AP' } as Doctor] });

      const pill: HTMLElement = fixture.nativeElement.querySelector('.ac-section .doctor-pill');
      expect(pill.classList.contains('conflict')).toBe(true);
      expect(pill.getAttribute('title')).toBe('De vacaciones este día');
    });

    it('en la vista de día (no ampliable) se muestra igual', () => {
      render(coveredDay, { zoomable: false });

      expect(names('.ac-section .doctor-pill')).toEqual(['Dr. Torres (AP)']);
    });
  });

  it('sin papel explícito trata a todos como guardia', () => {
    render(mockAssignment);
    expect(fixture.nativeElement.querySelector('.refuerzo-section')).toBeNull();
    expect(fixture.nativeElement.querySelector('.ap-section').textContent).toContain('Dr. Lopez');
  });

  it('marca los festivos especiales de sanidad por encima de los manuales', () => {
    render(fullDay, { isSpecialHoliday: true, isManualHoliday: true });

    const cell = fixture.nativeElement.querySelector('.day-cell');
    expect(cell.classList.contains('day-holiday-special')).toBe(true);
    expect(cell.classList.contains('day-holiday-manual')).toBe(false);
    expect(cell.getAttribute('title')).toBe('Festivo especial de sanidad');
    expect(component.effectiveDayType()).toBe('holiday-special');
  });

  describe('ausentes por vacaciones', () => {
    const absentDoctor = (id: string, name: string): Doctor => ({ id, name, department: 'Medicina General', rota_type: 'AC' });
    const line = () => fixture.nativeElement.querySelector('.absent-line') as HTMLElement | null;

    it('sin ausentes no muestra la línea', () => {
      render(fullDay);
      expect(line()).toBeNull();
    });

    it('pone las ausencias en la fila del número del día, no en una fila propia', () => {
      render(fullDay, { absent: [absentDoctor('a', 'Dr. A')] });
      expect(line()!.parentElement!.classList.contains('day-head')).toBe(true);
      expect(line()!.parentElement!.querySelector('.day-number')).not.toBeNull();
    });

    it('muestra «Ausentes: A, B» con la lista completa en el title', () => {
      render(fullDay, { absent: [absentDoctor('doc-050', 'Dr. Ruiz'), absentDoctor('doc-051', 'Dr. Soto')] });
      expect(line()!.textContent!.trim()).toBe('Ausentes: Dr. Ruiz, Dr. Soto');
      expect(line()!.getAttribute('title')).toBe('Ausentes: Dr. Ruiz, Dr. Soto');
    });

    it('con más de dos ausentes muestra dos nombres y «+N», y el title lleva todos', () => {
      render(fullDay, {
        absent: [absentDoctor('a', 'Dr. A'), absentDoctor('b', 'Dr. B'), absentDoctor('c', 'Dr. C'), absentDoctor('d', 'Dr. D')],
      });
      expect(line()!.textContent!.trim()).toBe('Ausentes: Dr. A, Dr. B +2');
      expect(line()!.getAttribute('title')).toBe('Ausentes: Dr. A, Dr. B, Dr. C, Dr. D');
    });

    it('muestra a los ausentes aunque el día no tenga asignación', () => {
      fixture.componentRef.setInput('day', 5);
      fixture.componentRef.setInput('absent', [absentDoctor('a', 'Dr. A')]);
      fixture.detectChanges();
      expect(line()!.textContent!.trim()).toBe('Ausentes: Dr. A');
    });

    it('marca con «conflict» y title la píldora de quien está de vacaciones ese día', () => {
      render(fullDay, { absent: [absentDoctor('doc-001', 'Dr. Garcia'), absentDoctor('doc-002', 'Dr. Lopez')] });

      const pills: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('.doctor-pill')];
      const byName = (name: string) => pills.find((pill) => pill.textContent!.includes(name))!;
      expect(byName('Dr. Garcia').classList.contains('conflict')).toBe(true);
      expect(byName('Dr. Garcia').getAttribute('title')).toBe('De vacaciones este día');
      // También un refuerzo de AC
      expect(byName('Dr. Lopez').classList.contains('conflict')).toBe(true);
      expect(byName('Dr. Lopez').getAttribute('title')).toBe('De vacaciones este día');
      expect(byName('Dr. Navarro').classList.contains('conflict')).toBe(false);
    });

    it('en la vista de día lista a los ausentes en la sección «De vacaciones»', () => {
      render(fullDay, { zoomable: false, absent: [absentDoctor('a', 'Dr. A'), absentDoctor('b', 'Dr. B'), absentDoctor('c', 'Dr. C')] });

      const section = fixture.nativeElement.querySelector('.absent-section') as HTMLElement;
      expect(section.querySelector('.section-header')!.textContent!.trim()).toBe('De vacaciones');
      expect([...section.querySelectorAll('.absent-name')].map((n) => n.textContent!.trim())).toEqual(['Dr. A', 'Dr. B', 'Dr. C']);
      expect(line()).toBeNull();
    });

    it('en la vista de día sin ausentes no muestra la sección', () => {
      render(fullDay, { zoomable: false });
      expect(fixture.nativeElement.querySelector('.absent-section')).toBeNull();
    });
  });

  describe('horario de cada turno', () => {
    const shift = { shift_start: '10:00', shift_end: '16:00', duration_hours: 6 };
    const assignment: MergedDayAssignment = {
      ...mockAssignment,
      acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'guardia', ...shift }],
      apDoctors: [
        { doctor_id: 'doc-002', doctor_name: 'Dr. Lopez', role: 'guardia_ac', ...shift },
        { doctor_id: 'doc-003', doctor_name: 'Dr. Soto', role: 'refuerzo', ...shift },
      ],
    };

    function render(zoomable: boolean): HTMLElement {
      fixture.componentRef.setInput('day', 15);
      fixture.componentRef.setInput('assignment', assignment);
      fixture.componentRef.setInput('zoomable', zoomable);
      fixture.detectChanges();
      return fixture.nativeElement;
    }

    it('lo lleva en el title sin perder los avisos', () => {
      const titles = Array.from(render(true).querySelectorAll('.doctor-pill'), (pill) => pill.getAttribute('title'));
      expect(titles).toEqual([
        '10:00–16:00 · 6 h',
        'Guardia AC cubierta por un profesional AP\n10:00–16:00 · 6 h',
        '10:00–16:00 · 6 h',
      ]);
      expect(fixture.nativeElement.querySelector('.shift-time')).toBeNull();
    });

    it('en la vista de día lo muestra como texto', () => {
      const times = Array.from(render(false).querySelectorAll('.shift-time'), (el) => el.textContent?.trim());
      expect(times).toEqual(['10:00–16:00 · 6 h', '10:00–16:00 · 6 h', '10:00–16:00 · 6 h']);
    });
  });
});
