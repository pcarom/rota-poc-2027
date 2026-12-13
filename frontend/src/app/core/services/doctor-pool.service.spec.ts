import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DoctorPoolService } from './doctor-pool.service';
import { Doctor } from '../models/doctor.model';
import { Team } from '../models/team.model';
import { defaultShiftConfig } from '../testing/default-shift-config';

describe('DoctorPoolService', () => {
  let service: DoctorPoolService;
  let httpTesting: HttpTestingController;

  const mockDoctors: Doctor[] = [
    { id: 'doc-001', name: 'Dr. Garcia', department: 'Medicina General', rota_type: 'AC' },
    { id: 'doc-002', name: 'Dr. Lopez', department: 'Pediatria', rota_type: 'AC' },
    { id: 'doc-011', name: 'Dr. Navarro', department: 'Urologia', rota_type: 'AP' },
  ];

  const team = (doctors: Doctor[], id = 1): Team => ({ id, name: `Equipo ${id}`, doctors, shift_config: defaultShiftConfig() });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DoctorPoolService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  /** Carga un equipo vacío: pide la lista inicial y la guarda como lista del equipo. */
  function loadSeededTeam(): void {
    service.loadTeam(team([]));
    httpTesting.expectOne('assets/doctors.json').flush(mockDoctors);
    const saveReq = httpTesting.expectOne('/api/v1/teams/1/doctors');
    expect(saveReq.request.method).toBe('PUT');
    expect(saveReq.request.body).toEqual({ doctors: mockDoctors });
    saveReq.flush(team(mockDoctors));
  }

  it('carga los profesionales del equipo sin pedir la lista inicial', () => {
    service.loadTeam(team(mockDoctors));

    expect(service.doctors().map((d) => d.id)).toEqual(['doc-001', 'doc-002', 'doc-011']);
  });

  it('un equipo sin profesionales empieza con assets/doctors.json y la guarda', () => {
    loadSeededTeam();

    expect(service.doctors().length).toBe(3);
    expect(service.doctors()[0].name).toBe('Dr. Garcia');
  });

  it('al cambiar de equipo sustituye los profesionales y olvida el orden de generación', () => {
    service.loadTeam(team(mockDoctors));
    service.applyOrder('AC', ['doc-002', 'doc-001']);

    const other: Doctor[] = [{ id: 'doc-001', name: 'Dra. Otra', department: 'X', rota_type: 'AC' }, mockDoctors[1]];
    service.loadTeam(team(other, 2));

    expect(service.doctors().map((d) => d.name)).toEqual(['Dra. Otra', 'Dr. Lopez']);
  });

  it('ignora la lista inicial si mientras llega se ha cambiado de equipo', () => {
    service.loadTeam(team([]));
    service.loadTeam(team([mockDoctors[2]], 2));
    httpTesting.expectOne('assets/doctors.json').flush(mockDoctors);

    expect(service.doctors().map((d) => d.id)).toEqual(['doc-011']);
  });

  it('reordena el grupo indicado sin tocar el otro', () => {
    service.loadTeam(team(mockDoctors));

    service.applyOrder('AC', ['doc-002', 'doc-001']);

    expect(service.doctors().map((d) => d.id)).toEqual(['doc-002', 'doc-001', 'doc-011']);
  });

  it('aplica el orden guardado si los profesionales se cargan después', () => {
    service.loadTeam(team([]));
    service.applyOrder('AC', ['doc-002', 'doc-001']);
    httpTesting.expectOne('assets/doctors.json').flush(mockDoctors);
    httpTesting.expectOne('/api/v1/teams/1/doctors').flush(team(mockDoctors));

    expect(service.getDoctorsByType('AC').map((d) => d.id)).toEqual(['doc-002', 'doc-001']);
  });

  it('deja al final los profesionales que no figuran en el orden', () => {
    service.loadTeam(team(mockDoctors));

    service.applyOrder('AC', ['doc-002']);

    expect(service.getDoctorsByType('AC').map((d) => d.id)).toEqual(['doc-002', 'doc-001']);
  });

  it('resetOrder vuelve al orden original y conserva las altas manuales', () => {
    service.loadTeam(team(mockDoctors));
    const newDoctor: Doctor = { id: 'doc-099', name: 'Dr. Nuevo', department: 'X', rota_type: 'AC' };
    service.addDoctor(newDoctor).subscribe();
    httpTesting.expectOne('/api/v1/teams/1/doctors').flush(team([...mockDoctors, newDoctor]));
    service.applyOrder('AC', ['doc-099', 'doc-002', 'doc-001']);

    service.resetOrder();

    expect(service.getDoctorsByType('AC').map((d) => d.id)).toEqual(['doc-001', 'doc-002', 'doc-099']);
  });

  it('resetOrder impide que un orden anterior se reaplique al cargar', () => {
    service.loadTeam(team([]));
    service.applyOrder('AC', ['doc-002', 'doc-001']);
    service.resetOrder();
    httpTesting.expectOne('assets/doctors.json').flush(mockDoctors);
    httpTesting.expectOne('/api/v1/teams/1/doctors').flush(team(mockDoctors));

    expect(service.getDoctorsByType('AC').map((d) => d.id)).toEqual(['doc-001', 'doc-002']);
  });

  it('añade un profesional guardando la lista del equipo en su orden original', () => {
    service.loadTeam(team(mockDoctors));
    service.applyOrder('AC', ['doc-002', 'doc-001']);
    const newDoctor: Doctor = { id: 'doc-004', name: 'Dr. Fernandez', department: 'Neurologia', rota_type: 'AC' };

    service.addDoctor(newDoctor).subscribe();
    const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
    expect(req.request.body.doctors.map((d: Doctor) => d.id)).toEqual(['doc-001', 'doc-002', 'doc-011', 'doc-004']);
    // Hasta que el servidor confirma, la lista no cambia.
    expect(service.doctors().length).toBe(3);
    req.flush(team([...mockDoctors, newDoctor]));

    expect(service.doctors().length).toBe(4);
    expect(service.doctors()[3].name).toBe('Dr. Fernandez');
  });

  it('sustituye la lista entera por la de un fichero', () => {
    loadSeededTeam();
    service.applyOrder('AC', ['doc-002', 'doc-001']);
    const uploaded: Doctor[] = [
      { id: 'doc-100', name: 'Dra. Subida', department: 'Urgencias', rota_type: 'AP' },
      { id: 'doc-101', name: 'Dr. Subido', department: 'Urgencias', rota_type: 'AC' },
    ];

    service.replaceDoctors(uploaded).subscribe();
    const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
    expect(req.request.body).toEqual({ doctors: uploaded });
    req.flush(team(uploaded));

    expect(service.doctors()).toEqual(uploaded);
    expect(service.acDoctors().map((d) => d.id)).toEqual(['doc-101']);
  });

  it('should return AC and AP doctors via computed signals and by type', () => {
    service.loadTeam(team(mockDoctors));

    expect(service.acDoctors().length).toBe(2);
    expect(service.acDoctors().every((d) => d.rota_type === 'AC')).toBe(true);
    expect(service.apDoctors().map((d) => d.rota_type)).toEqual(['AP']);
    expect(service.getDoctorsByType('AC').length).toBe(2);
    expect(service.getDoctorsByType('AP').length).toBe(1);
  });
  describe('vacaciones', () => {
    const withVacations = (): Doctor[] => [
      { ...mockDoctors[0], vacations: [{ start: '2025-12-29', end: '2026-01-02' }, { start: '2027-02-01', end: '2027-02-03' }] },
      mockDoctors[1],
      mockDoctors[2],
    ];

    it('setVacations guarda la lista en su orden original y conserva los periodos de otros años', () => {
      service.loadTeam(team(withVacations()));
      service.applyOrder('AC', ['doc-002', 'doc-001']);

      service.setVacations('doc-001', [{ start: '2026-08-03', end: '2026-08-05' }], 2026).subscribe();
      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      expect(req.request.method).toBe('PUT');
      const sent: Doctor[] = req.request.body.doctors;
      expect(sent.map((d) => d.id)).toEqual(['doc-001', 'doc-002', 'doc-011']);
      expect(sent[0].vacations).toEqual([
        { start: '2025-12-29', end: '2025-12-31' },
        { start: '2026-08-03', end: '2026-08-05' },
        { start: '2027-02-01', end: '2027-02-03' },
      ]);
      // Hasta que el servidor confirma, nada cambia.
      expect(service.doctors().find((d) => d.id === 'doc-001')!.vacations!.length).toBe(2);
      req.flush(team(sent));

      expect(service.doctors().find((d) => d.id === 'doc-001')!.vacations!.length).toBe(3);
      expect(service.acDoctors().map((d) => d.id)).toEqual(['doc-002', 'doc-001']);
    });

    it('setVacations con una lista vacía quita las vacaciones del año', () => {
      service.loadTeam(team(withVacations()));

      service.setVacations('doc-001', [], 2026).subscribe();
      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      expect(req.request.body.doctors[0].vacations).toEqual([
        { start: '2025-12-29', end: '2025-12-31' },
        { start: '2027-02-01', end: '2027-02-03' },
      ]);
      req.flush(team(req.request.body.doctors));
    });

    it('setVacations de un profesional que no existe falla sin llamar al servidor', () => {
      service.loadTeam(team(mockDoctors));
      expect(() => service.setVacations('nadie', [], 2026)).toThrow();
    });

    it('setDayVacations añade el día a los marcados y quita los días a los desmarcados que estaban de vacaciones', () => {
      const doctors: Doctor[] = [
        { ...mockDoctors[0], vacations: [{ start: '2026-08-01', end: '2026-08-10' }] },
        { ...mockDoctors[1], vacations: [{ start: '2026-08-03', end: '2026-08-04' }] },
        mockDoctors[2],
      ];
      service.loadTeam(team(doctors));

      // doc-002 estaba de vacaciones el día 4 y se desmarca; doc-011 se marca; doc-001 no se toca.
      service.setDayVacations('2026-08-04', null, ['doc-001', 'doc-011']).subscribe();
      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      const sent: Doctor[] = req.request.body.doctors;
      expect(sent[0].vacations).toEqual([{ start: '2026-08-01', end: '2026-08-10' }]);
      expect(sent[1].vacations).toEqual([{ start: '2026-08-03', end: '2026-08-03' }]);
      expect(sent[2].vacations).toEqual([{ start: '2026-08-04', end: '2026-08-04' }]);
      req.flush(team(sent));

      expect(service.doctors()[2].vacations).toEqual([{ start: '2026-08-04', end: '2026-08-04' }]);
    });

    it('setDayVacations con «hasta» aplica el periodo entero a marcados y desmarcados', () => {
      const doctors: Doctor[] = [
        { ...mockDoctors[0], vacations: [{ start: '2026-08-01', end: '2026-08-10' }] },
        mockDoctors[1],
        mockDoctors[2],
      ];
      service.loadTeam(team(doctors));

      service.setDayVacations('2026-08-04', '2026-08-06', ['doc-002']).subscribe();
      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      const sent: Doctor[] = req.request.body.doctors;
      expect(sent[0].vacations).toEqual([
        { start: '2026-08-01', end: '2026-08-03' },
        { start: '2026-08-07', end: '2026-08-10' },
      ]);
      expect(sent[1].vacations).toEqual([{ start: '2026-08-04', end: '2026-08-06' }]);
      expect(sent[2].vacations).toEqual([]);
      req.flush(team(sent));
    });
  });
});
