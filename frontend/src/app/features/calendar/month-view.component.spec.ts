import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MonthViewComponent } from './month-view.component';
import { MergedDayAssignment } from '../../core/models/rota.model';
import { Doctor } from '../../core/models/doctor.model';

describe('MonthViewComponent', () => {
  let component: MonthViewComponent;
  let fixture: ComponentFixture<MonthViewComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MonthViewComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MonthViewComponent);
    component = fixture.componentInstance;
  });

  it('should render correct number of days for January (31 days)', () => {
    fixture.componentRef.setInput('month', 1);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('assignments', []);
    fixture.detectChanges();

    const dayCells = fixture.nativeElement.querySelectorAll('app-day-cell');
    expect(dayCells.length).toBe(31);
  });

  it('should render correct number of days for February in non-leap year (28 days)', () => {
    fixture.componentRef.setInput('month', 2);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('assignments', []);
    fixture.detectChanges();

    const dayCells = fixture.nativeElement.querySelectorAll('app-day-cell');
    expect(dayCells.length).toBe(28);
  });

  it('should render correct number of days for February in leap year (29 days)', () => {
    fixture.componentRef.setInput('month', 2);
    fixture.componentRef.setInput('year', 2028);
    fixture.componentRef.setInput('assignments', []);
    fixture.detectChanges();

    const dayCells = fixture.nativeElement.querySelectorAll('app-day-cell');
    expect(dayCells.length).toBe(29);
  });

  it('should display month name and year as header', () => {
    fixture.componentRef.setInput('month', 3);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('assignments', []);
    fixture.detectChanges();

    const header = fixture.nativeElement.querySelector('.month-header');
    expect(header.textContent).toContain('Marzo');
    expect(header.textContent).toContain('2026');
  });

  it('should show day-of-week headers (Lun-Dom)', () => {
    fixture.componentRef.setInput('month', 1);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('assignments', []);
    fixture.detectChanges();

    const dayHeaders = fixture.nativeElement.querySelectorAll('.day-header');
    expect(dayHeaders.length).toBe(7);

    const headerTexts = Array.from(dayHeaders).map((el: any) => el.textContent.trim());
    expect(headerTexts).toEqual(['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']);
  });

  it('should pass assignments to day cells', () => {
    const assignments: MergedDayAssignment[] = [
      {
        date: '2026-01-15',
        day_type: 'weekday',
        shift_start: '15:00',
        shift_end: '08:00+1',
        duration_hours: 17,
        acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia' }],
        apDoctors: [{ doctor_id: 'doc-002', doctor_name: 'Dr. Lopez' }],
      },
    ];

    fixture.componentRef.setInput('month', 1);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('assignments', assignments);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Dr. Garcia');
    expect(text).toContain('Dr. Lopez');
  });

  it('should emit daySelected when a day cell is clicked', () => {
    const assignments: MergedDayAssignment[] = [
      {
        date: '2026-01-15',
        day_type: 'weekday',
        shift_start: '15:00',
        shift_end: '08:00+1',
        duration_hours: 17,
        acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia' }],
        apDoctors: [],
      },
    ];

    fixture.componentRef.setInput('month', 1);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('assignments', assignments);
    fixture.detectChanges();

    const spy = vi.fn();
    component.daySelected.subscribe(spy);

    const dayCells = fixture.nativeElement.querySelectorAll('.day-cell');
    dayCells[14].click();

    expect(spy).toHaveBeenCalledWith('2026-01-15');
  });

  it('pasa a cada celda los ausentes de su fecha', () => {
    const ruiz: Doctor = { id: 'doc-050', name: 'Dr. Ruiz', department: 'Medicina General', rota_type: 'AC' };
    fixture.componentRef.setInput('month', 1);
    fixture.componentRef.setInput('year', 2026);
    fixture.componentRef.setInput('assignments', []);
    fixture.componentRef.setInput('absentByDate', new Map([['2026-01-15', [ruiz]]]));
    fixture.detectChanges();

    const lines = fixture.nativeElement.querySelectorAll('.absent-line');
    expect(lines.length).toBe(1);
    expect(lines[0].textContent.trim()).toBe('Ausentes: Dr. Ruiz');
    const cells = fixture.nativeElement.querySelectorAll('app-day-cell');
    expect(cells[14].querySelector('.absent-line')).toBe(lines[0]);
  });
});
