import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CalendarComponent } from './calendar.component';
import { MergedDayAssignment } from '../../core/models/rota.model';
import { Doctor } from '../../core/models/doctor.model';

describe('CalendarComponent', () => {
  let component: CalendarComponent;
  let fixture: ComponentFixture<CalendarComponent>;

  const mockSchedule: MergedDayAssignment[] = [
    {
      date: '2027-01-01',
      day_type: 'holiday',
      shift_start: '09:00',
      shift_end: '08:00+1',
      duration_hours: 23,
      acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia' }],
      apDoctors: [{ doctor_id: 'doc-011', doctor_name: 'Dr. Navarro' }],
    },
    {
      date: '2026-02-15',
      day_type: 'weekday',
      shift_start: '15:00',
      shift_end: '08:00+1',
      duration_hours: 17,
      acDoctors: [{ doctor_id: 'doc-002', doctor_name: 'Dr. Lopez' }],
      apDoctors: [{ doctor_id: 'doc-011', doctor_name: 'Dr. Navarro' }],
    },
    {
      date: '2026-06-20',
      day_type: 'saturday',
      shift_start: '15:00',
      shift_end: '09:00+1',
      duration_hours: 18,
      acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia' }],
      apDoctors: [{ doctor_id: 'doc-012', doctor_name: 'Dr. Torres' }],
    },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CalendarComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(CalendarComponent);
    component = fixture.componentInstance;
  });

  it('should display one month at a time', () => {
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('schedule', []);
    fixture.detectChanges();

    const monthViews = fixture.nativeElement.querySelectorAll('app-month-view');
    expect(monthViews.length).toBe(1);
  });

  it('should display assignments when rota is loaded for the current month', () => {
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('schedule', mockSchedule);
    component.monthIndex.set(11);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Dr. Garcia');
    expect(text).toContain('Dr. Navarro');
  });

  it('should show empty calendar when no rota exists', () => {
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('schedule', []);
    fixture.detectChanges();

    const monthViews = fixture.nativeElement.querySelectorAll('app-month-view');
    expect(monthViews.length).toBe(1);

    const text = fixture.nativeElement.textContent;
    expect(text).not.toContain('Dr. Garcia');
  });

  it('should navigate months with prev/next buttons', () => {
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('schedule', []);
    component.monthIndex.set(1);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Marzo');

    component.nextMonth();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Abril');

    component.prevMonth();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Marzo');
  });

  describe('periodo de febrero a enero', () => {
    const labels = () => Array.from(fixture.nativeElement.querySelectorAll('.nav-btn')) as HTMLButtonElement[];
    const title = () => fixture.nativeElement.querySelector('.month-label').textContent.trim();

    beforeEach(() => {
      fixture.componentRef.setInput('year', 2027);
      fixture.componentRef.setInput('schedule', []);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('el primer mes es febrero de Y y el último enero de Y+1', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2020, 0, 15));
      fixture.detectChanges();
      expect(title()).toBe('Febrero 2027');
      component.monthIndex.set(11);
      fixture.detectChanges();
      expect(title()).toBe('Enero 2028');
    });

    it('recorre los 12 meses por índice y diciembre sigue a noviembre en Y', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2020, 0, 15));
      fixture.detectChanges();
      const seen: string[] = [title()];
      for (let i = 0; i < 11; i++) {
        component.nextMonth();
        fixture.detectChanges();
        seen.push(title());
      }
      expect(seen).toEqual([
        'Febrero 2027', 'Marzo 2027', 'Abril 2027', 'Mayo 2027', 'Junio 2027', 'Julio 2027',
        'Agosto 2027', 'Septiembre 2027', 'Octubre 2027', 'Noviembre 2027', 'Diciembre 2027', 'Enero 2028',
      ]);
    });

    it('deshabilita anterior en febrero y siguiente en enero', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2020, 0, 15));
      fixture.detectChanges();
      let [prev, next] = labels();
      expect(prev.disabled).toBe(true);
      expect(next.disabled).toBe(false);

      component.monthIndex.set(11);
      fixture.detectChanges();
      [prev, next] = labels();
      expect(prev.disabled).toBe(false);
      expect(next.disabled).toBe(true);
    });

    it('prevMonth y nextMonth no salen del periodo', () => {
      component.monthIndex.set(0);
      component.prevMonth();
      expect(component.monthIndex()).toBe(0);
      component.monthIndex.set(11);
      component.nextMonth();
      expect(component.monthIndex()).toBe(11);
    });

    it('el mes inicial es el actual si cae dentro del periodo', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2028, 0, 20));
      fixture.detectChanges();
      expect(title()).toBe('Enero 2028');
    });

    it('el mes inicial es febrero si el mes actual cae fuera del periodo', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2027, 0, 20));
      fixture.detectChanges();
      expect(title()).toBe('Febrero 2027');
    });

    it('la vista de mes de enero pinta los días de enero de Y+1', () => {
      component.monthIndex.set(11);
      fixture.detectChanges();
      const month = fixture.nativeElement.querySelector('app-month-view');
      expect(month.querySelector('.month-header').textContent.trim()).toBe('Enero 2028');
      const dates = Array.from(month.querySelectorAll('app-day-cell')).length;
      expect(dates).toBe(31);
    });

    it('emite el mes natural al navegar y al cambiar de periodo', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2020, 0, 15));
      const spy = vi.fn();
      component.monthChange.subscribe(spy);
      fixture.detectChanges();
      component.nextMonth();
      fixture.detectChanges();
      component.monthIndex.set(11);
      fixture.detectChanges();
      expect(spy.mock.calls.map((c) => c[0])).toEqual([2, 3, 1]);
    });

    it('al cambiar de periodo vuelve al mes inicial', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2020, 0, 15));
      fixture.detectChanges();
      component.monthIndex.set(5);
      fixture.componentRef.setInput('year', 2028);
      fixture.detectChanges();
      expect(title()).toBe('Febrero 2028');
    });

    it('el aviso sin cuadrante cita el periodo', () => {
      fixture.componentRef.setInput('hasData', false);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain(
        'No hay ningún cuadrante generado para el periodo 2027-2028. Añada profesionales al grupo y pulse el botón de generar.',
      );
    });
  });

  describe('selector de periodo', () => {
    const select = () => fixture.nativeElement.querySelector('select.year-input') as HTMLSelectElement;

    it('se llama «Periodo:» y ofrece de 2020-2021 a 2100-2101 con el año de inicio como valor', () => {
      fixture.componentRef.setInput('year', 2026);
      fixture.componentRef.setInput('schedule', []);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.year-label').textContent.trim()).toBe('Periodo:');
      const options = Array.from(select().options);
      expect(options.length).toBe(81);
      expect(options[0].textContent!.trim()).toBe('2020-2021');
      expect(options[0].value).toBe('2020');
      expect(options[options.length - 1].textContent!.trim()).toBe('2100-2101');
      expect(select().selectedOptions[0].textContent!.trim()).toBe('2026-2027');
    });

    it('emite el año de inicio al cambiar', () => {
      fixture.componentRef.setInput('year', 2026);
      fixture.componentRef.setInput('schedule', []);
      fixture.detectChanges();
      const spy = vi.fn();
      component.yearChange.subscribe(spy);

      select().value = '2027';
      select().dispatchEvent(new Event('change'));
      expect(spy).toHaveBeenCalledWith(2027);
    });
  });

  it('should switch to day view when a day is clicked and return to month view', () => {
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('schedule', mockSchedule);
    component.monthIndex.set(11);
    fixture.detectChanges();

    const dayCell = fixture.nativeElement.querySelector('.day-cell') as HTMLElement;
    dayCell.click();
    fixture.detectChanges();

    expect(component.viewMode()).toBe('day');
    expect(fixture.nativeElement.textContent).toContain('Asignaciones detalladas del día seleccionado.');

    const backButton = fixture.nativeElement.querySelector('.back-btn') as HTMLButtonElement;
    backButton.click();
    fixture.detectChanges();

    expect(component.viewMode()).toBe('month');
    expect(fixture.nativeElement.querySelector('app-month-view')).toBeTruthy();
  });

  describe('ausentes por vacaciones', () => {
    const ruiz: Doctor = { id: 'doc-050', name: 'Dr. Ruiz', department: 'Medicina General', rota_type: 'AC' };

    it('pasa los ausentes a la vista mensual', () => {
      fixture.componentRef.setInput('year', 2026);
      fixture.componentRef.setInput('schedule', mockSchedule);
      fixture.componentRef.setInput('absentByDate', new Map([['2027-01-10', [ruiz]]]));
      component.monthIndex.set(11);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.absent-line').textContent.trim()).toBe('Ausentes: Dr. Ruiz');
    });

    it('en la vista de día muestra la sección «De vacaciones» aunque haya filtro por profesional', () => {
      fixture.componentRef.setInput('year', 2026);
      fixture.componentRef.setInput('schedule', mockSchedule);
      fixture.componentRef.setInput('absentByDate', new Map([['2027-01-01', [ruiz]]]));
      component.monthIndex.set(11);
      fixture.detectChanges();

      component.onDoctorClicked({ doctor_id: 'doc-002', doctor_name: 'Dr. Lopez' });
      component.showDayView('2027-01-01');
      fixture.detectChanges();

      const section = fixture.nativeElement.querySelector('.absent-section');
      expect(section.textContent).toContain('De vacaciones');
      expect(section.textContent).toContain('Dr. Ruiz');
    });
  });
});
