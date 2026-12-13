import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DoctorCardComponent } from './doctor-card.component';
import { Doctor } from '../../core/models/doctor.model';

describe('DoctorCardComponent', () => {
  let component: DoctorCardComponent;
  let fixture: ComponentFixture<DoctorCardComponent>;

  const mockDoctor: Doctor = {
    id: 'doc-001',
    name: 'Dr. Garcia',
    department: 'Medicina General',
    rota_type: 'AC',
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DoctorCardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DoctorCardComponent);
    component = fixture.componentInstance;
  });

  it('should display doctor name and department', () => {
    fixture.componentRef.setInput('doctor', mockDoctor);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Dr. Garcia');
    expect(text).toContain('Medicina General');
  });

  it('should be draggable', () => {
    fixture.componentRef.setInput('doctor', mockDoctor);
    fixture.detectChanges();

    // CdkDrag adds the 'cdk-drag' CSS class to the host element
    const draggable = fixture.nativeElement.querySelector('.cdk-drag');
    expect(draggable).toBeTruthy();
  });

  describe('botón de vacaciones', () => {
    const button = (): HTMLButtonElement => fixture.nativeElement.querySelector('.vacation-btn');

    it('tiene el nombre accesible y el título «Vacaciones de {nombre}»', () => {
      fixture.componentRef.setInput('doctor', mockDoctor);
      fixture.detectChanges();

      expect(button().getAttribute('aria-label')).toBe('Vacaciones de Dr. Garcia');
      expect(button().getAttribute('title')).toBe('Vacaciones de Dr. Garcia');
    });

    it('no muestra la insignia sin vacaciones en el periodo mostrado', () => {
      fixture.componentRef.setInput('doctor', {
        ...mockDoctor,
        vacations: [{ start: '2026-01-10', end: '2026-01-20' }],
      });
      fixture.componentRef.setInput('year', 2026);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.vacation-days')).toBeNull();
    });

    it('muestra «N d» con los días de vacaciones del periodo mostrado', () => {
      fixture.componentRef.setInput('doctor', {
        ...mockDoctor,
        vacations: [
          { start: '2026-08-03', end: '2026-08-07' },
          { start: '2027-01-30', end: '2027-02-02' },
          { start: '2026-01-29', end: '2026-02-01' },
        ],
      });
      fixture.componentRef.setInput('year', 2026);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.vacation-days').textContent.trim()).toBe('8 d');
    });

    it('marca el conflicto sólo cuando se indica', () => {
      fixture.componentRef.setInput('doctor', mockDoctor);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.vacation-conflict')).toBeNull();

      fixture.componentRef.setInput('conflict', true);
      fixture.detectChanges();
      const mark = fixture.nativeElement.querySelector('.vacation-conflict');
      expect(mark.getAttribute('title')).toBe('Tiene turnos asignados en días de vacaciones');
    });

    it('emite el profesional al pulsar el botón', () => {
      fixture.componentRef.setInput('doctor', mockDoctor);
      fixture.detectChanges();
      const emitted: Doctor[] = [];
      component.vacationsRequested.subscribe((d) => emitted.push(d));

      button().click();

      expect(emitted).toEqual([mockDoctor]);
    });
  });
});
