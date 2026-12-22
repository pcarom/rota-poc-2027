import { defaultShiftConfig } from './core/testing/default-shift-config';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { App } from './app';
import { RotaResponse } from './core/models/rota.model';
import { Doctor } from './core/models/doctor.model';
import { NotificationService } from './core/services/notification.service';
import { periodLabel, periodOf, todayIso } from './core/utils/period';

const TODAY = todayIso();
/** Periodo (año de inicio) que la aplicación muestra al arrancar: el de hoy. */
const currentPeriod = periodOf(TODAY);

const mockDoctors: Doctor[] = [
  { id: 'doc-001', name: 'Dr. Garcia', department: 'Medicina General', rota_type: 'AC' },
  { id: 'doc-002', name: 'Dr. Lopez', department: 'Pediatria', rota_type: 'AC' },
  { id: 'doc-011', name: 'Dr. Navarro', department: 'Urologia', rota_type: 'AP' },
];

const mockAcRotaResponse: RotaResponse = {
  year: 2026,
  city: 'Madrid',
  rota_type: 'AC',
  doctors_per_day: 1,
  generated_at: '2026-01-15T10:30:00Z',
  schedule: [
    {
      date: '2026-01-01',
      day_type: 'holiday',
      shift_start: '09:00',
      shift_end: '08:00+1',
      duration_hours: 23,
      doctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia' }],
    },
  ],
  stats: {
    doctors: [
      {
        doctor_id: 'doc-001',
        doctor_name: 'Dr. Garcia',
        guardia_hours: 1500,
        refuerzo_hours: 150,
        total_hours: 1650,
        monthly_hours: { 1: 140, 2: 130 },
        shifts_weekday: 20,
        shifts_saturday: 5,
        shifts_sunday_holiday: 4,
      },
      {
        doctor_id: 'doc-002',
        doctor_name: 'Dr. Lopez',
        guardia_hours: 1480,
        refuerzo_hours: 160,
        total_hours: 1640,
        monthly_hours: { 1: 138, 2: 132 },
        shifts_weekday: 19,
        shifts_saturday: 5,
        shifts_sunday_holiday: 5,
      },
    ],
  },
  warnings: [],
};

const mockApRotaResponse: RotaResponse = {
  ...mockAcRotaResponse,
  rota_type: 'AP',
  schedule: [
    {
      date: '2026-01-01',
      day_type: 'holiday',
      shift_start: '10:00',
      shift_end: '22:00',
      duration_hours: 12,
      doctors: [
        { doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia' },
        { doctor_id: 'doc-012', doctor_name: 'Dr. Torres', role: 'refuerzo' },
      ],
    },
  ],
  stats: { doctors: [] },
};

const generatedRotas = [mockAcRotaResponse, mockApRotaResponse];

describe('App', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  function flushInitRequests(options?: {
    rotaStatus?: number;
    city?: string;
    doctors?: Doctor[];
    rotas?: RotaResponse[] | null;
    holidays?: unknown[];
    /** Festivos del año natural siguiente al del periodo (enero de Y+1) */
    holidaysNext?: unknown[];
  }) {
    const city = options?.city ?? 'Madrid';
    const doctors = options?.doctors ?? mockDoctors;
    const rotaStatus = options?.rotaStatus ?? 200;
    const rotas = options?.rotas ?? [mockAcRotaResponse];

    httpTesting.expectOne('/api/v1/teams').flush([
      { id: 1, name: 'Equipo principal', doctors, shift_config: defaultShiftConfig() },
      { id: 2, name: 'Urgencias Norte', doctors: [], shift_config: defaultShiftConfig() },
    ]);

    const configReq = httpTesting.expectOne('/api/v1/config');
    configReq.flush({ city });

    const currentYear = currentPeriod;
    const rotaReq = httpTesting.expectOne(`/api/v1/rota/${currentYear}?team_id=1`);
    if (rotaStatus === 200 && rotas) {
      rotaReq.flush(rotas);
    } else {
      rotaReq.flush({ detail: 'Not found' }, { status: 404, statusText: 'Not Found' });
    }

    const holidaysReq = httpTesting.expectOne(`/api/v1/holidays/${currentYear}`);
    holidaysReq.flush({ year: currentYear, city, holidays: options?.holidays ?? [] });
    const nextHolidaysReq = httpTesting.expectOne(`/api/v1/holidays/${currentYear + 1}`);
    nextHolidaysReq.flush({ year: currentYear + 1, city, holidays: options?.holidaysNext ?? [] });
  }

  it('carga los festivos especiales de sanidad aparte de los manuales', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const year = currentPeriod;
    flushInitRequests({
      rotaStatus: 404,
      holidays: [
        { id: 1, year, city: 'Madrid', date: `${year}-12-24`, name: 'Nochebuena', source: 'api', special: true },
        { id: 2, year, city: 'Madrid', date: `${year}-03-16`, name: 'Festivo Manual', source: 'manual', special: false },
        // Enero de Y pertenece al periodo anterior: no se muestra.
        { id: 3, year, city: 'Madrid', date: `${year}-01-06`, name: 'Reyes', source: 'api', special: true },
      ],
      holidaysNext: [
        { id: 4, year: year + 1, city: 'Madrid', date: `${year + 1}-01-06`, name: 'Reyes', source: 'api', special: true },
        // Febrero de Y+1 pertenece al periodo siguiente: no se muestra.
        { id: 5, year: year + 1, city: 'Madrid', date: `${year + 1}-02-10`, name: 'Festivo Manual', source: 'manual', special: false },
      ],
    });
    fixture.detectChanges();

    const app = fixture.componentInstance;
    expect([...app.specialHolidayDates()].sort()).toEqual([`${year}-12-24`, `${year + 1}-01-06`]);
    expect([...app.manualHolidayDates()]).toEqual([`${year}-03-16`]);
    expect([...app.allHolidayDates()].sort()).toEqual([`${year}-03-16`, `${year}-12-24`, `${year + 1}-01-06`]);
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should load city and display it on init', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ city: 'Barcelona', rotaStatus: 404 });
    fixture.detectChanges();

    const cityEl = fixture.nativeElement.querySelector('.city-label');
    expect(cityEl.textContent).toContain('Barcelona');
  });

  it('should load rotas on init and populate calendar', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 200, rotas: [mockAcRotaResponse] });
    fixture.detectChanges();

    const app = fixture.componentInstance;
    expect(app['acSchedule']()).toEqual(mockAcRotaResponse.schedule);
    expect(app['acStats']()).toEqual(mockAcRotaResponse.stats.doctors);
    expect(app['hasAcRota']()).toBe(true);
  });

  it('should default to AC pool tab', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    expect(fixture.componentInstance['activePoolTab']()).toBe('AC');
  });

  it('muestra un único botón «Generar cuadrante» cuando no hay cuadrantes', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    const generateBtn = fixture.nativeElement.querySelector('.btn-generate');
    expect(generateBtn.textContent.trim()).toBe('Generar cuadrante');
  });

  it('muestra «Regenerar cuadrante» en ambas pestañas cuando ya hay cuadrantes', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 200, rotas: [mockAcRotaResponse] });
    fixture.detectChanges();

    const generateBtn = fixture.nativeElement.querySelector('.btn-generate');
    expect(generateBtn.textContent.trim()).toBe('Regenerar cuadrante');

    fixture.componentInstance['onPoolTabChange']('AP');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.btn-generate').textContent.trim()).toBe(
      'Regenerar cuadrante',
    );
  });

  it('genera AC y AP con una sola petición que lleva los dos grupos', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    const generateBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.btn-generate');
    generateBtn.click();
    fixture.detectChanges();

    const genReq = httpTesting.expectOne('/api/v1/rota/generate');
    expect(genReq.request.method).toBe('POST');
    expect(genReq.request.body.ac_pool.map((doctor: { id: string }) => doctor.id)).toEqual(['doc-001', 'doc-002']);
    expect(genReq.request.body.ap_pool.map((doctor: { id: string }) => doctor.id)).toEqual(['doc-011']);
    genReq.flush(generatedRotas);
    fixture.detectChanges();

    expect(fixture.componentInstance['hasAcRota']()).toBe(true);
    expect(fixture.componentInstance['hasApRota']()).toBe(true);
    expect(fixture.componentInstance['apSchedule']()).toEqual(mockApRotaResponse.schedule);
  });

  it('should show confirm dialog when re-generating', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 200, rotas: [mockAcRotaResponse] });
    fixture.detectChanges();

    const generateBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.btn-generate');
    generateBtn.click();
    fixture.detectChanges();

    const confirmDialog = fixture.nativeElement.querySelector('.confirm-dialog-backdrop');
    expect(confirmDialog).toBeTruthy();
    expect(confirmDialog.textContent).toContain(
      `Los cuadrantes AC y AP actuales del periodo ${periodLabel(currentPeriod)} del equipo «Equipo principal» se sustituirán por unos nuevos.`,
    );

    const confirmBtn = confirmDialog.querySelector('.btn-confirm');
    confirmBtn.click();
    fixture.detectChanges();

    const genReq = httpTesting.expectOne('/api/v1/rota/generate');
    expect(genReq.request.method).toBe('POST');
    genReq.flush(generatedRotas);
    fixture.detectChanges();

    const dialogAfter = fixture.nativeElement.querySelector('.confirm-dialog-backdrop');
    expect(dialogAfter).toBeFalsy();
  });

  describe('selector de periodo', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('se llama «Periodo:» y por defecto muestra el periodo de hoy con la etiqueta «Y-Y+1»', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 200, rotas: [mockAcRotaResponse] });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.year-label').textContent.trim()).toBe('Periodo:');
      const select: HTMLSelectElement = fixture.nativeElement.querySelector('select.year-input');
      expect(select.selectedOptions[0].textContent!.trim()).toBe(periodLabel(currentPeriod));
      expect(select.value).toBe(String(currentPeriod));
    });

    it('el 31 de enero arranca en el periodo anterior y el 1 de febrero en el del año', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2028, 0, 31, 12));
      let fixture = TestBed.createComponent(App);
      expect(fixture.componentInstance['selectedYear']()).toBe(2027);
      fixture.destroy();

      vi.setSystemTime(new Date(2028, 1, 1, 12));
      fixture = TestBed.createComponent(App);
      expect(fixture.componentInstance['selectedYear']()).toBe(2028);
    });

    it('al cambiar de periodo recarga los cuadrantes y los festivos de los dos años naturales', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 200, rotas: [mockAcRotaResponse] });
      fixture.detectChanges();

      const select: HTMLSelectElement = fixture.nativeElement.querySelector('select.year-input');
      select.value = '2025';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      const rotaReq = httpTesting.expectOne('/api/v1/rota/2025?team_id=1');
      expect(rotaReq.request.method).toBe('GET');
      rotaReq.flush({ detail: 'Not found' }, { status: 404, statusText: 'Not Found' });

      httpTesting.expectOne('/api/v1/holidays/2025').flush({ year: 2025, city: 'Madrid', holidays: [] });
      httpTesting.expectOne('/api/v1/holidays/2026').flush({ year: 2026, city: 'Madrid', holidays: [] });
      fixture.detectChanges();

      expect(fixture.componentInstance['hasAcRota']()).toBe(false);
      expect(fixture.componentInstance['acSchedule']()).toEqual([]);
      expect(fixture.componentInstance['selectedYear']()).toBe(2025);
    });

    it('el calendario va de febrero de Y a enero de Y+1', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2020, 5, 15));
      const fixture = TestBed.createComponent(App);
      fixture.componentInstance['selectedYear'].set(2027);
      fixture.detectChanges();
      httpTesting.expectOne('/api/v1/teams').flush([
        { id: 1, name: 'Equipo principal', doctors: mockDoctors, shift_config: defaultShiftConfig() },
      ]);
      httpTesting.expectOne('/api/v1/config').flush({ city: 'Madrid' });
      httpTesting.expectOne('/api/v1/rota/2027?team_id=1').flush([]);
      httpTesting.expectOne('/api/v1/holidays/2027').flush({ year: 2027, city: 'Madrid', holidays: [] });
      httpTesting.expectOne('/api/v1/holidays/2028').flush({ year: 2028, city: 'Madrid', holidays: [] });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.month-label').textContent.trim()).toBe('Febrero 2027');
      expect(fixture.nativeElement.querySelector('.nav-btn').disabled).toBe(true);
    });
  });

  describe('festivos manuales por año natural', () => {
    it('marcar y desmarcar un día de enero de Y+1 llaman a /holidays/Y+1', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 404 });
      fixture.detectChanges();
      const app = fixture.componentInstance;
      const next = currentPeriod + 1;
      const date = `${next}-01-20`;
      const holiday = { id: 9, year: next, city: 'Madrid', date, name: 'Festivo Manual', source: 'manual', special: false };

      app.onContextMenuAction({ action: 'mark', date });
      const mark = httpTesting.expectOne(`/api/v1/holidays/${next}`);
      expect(mark.request.method).toBe('POST');
      mark.flush({ year: next, city: 'Madrid', holidays: [holiday] });
      expect(app.manualHolidayDates().has(date)).toBe(true);

      app.onContextMenuAction({ action: 'unmark', date });
      const unmark = httpTesting.expectOne(`/api/v1/holidays/${next}/${date}`);
      expect(unmark.request.method).toBe('DELETE');
      unmark.flush({ year: next, city: 'Madrid', holidays: [] });
      expect(app.manualHolidayDates().has(date)).toBe(false);
    });

    it('marcar un día de diciembre de Y llama a /holidays/Y', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 404 });
      fixture.detectChanges();

      fixture.componentInstance.onContextMenuAction({ action: 'mark', date: `${currentPeriod}-12-10` });
      expect(httpTesting.expectOne(`/api/v1/holidays/${currentPeriod}`).request.method).toBe('POST');
    });
  });

  it('should show loading spinner during rota generation', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    const generateBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.btn-generate');
    generateBtn.click();
    fixture.detectChanges();

    const overlay = fixture.nativeElement.querySelector('.loading-overlay');
    expect(overlay).toBeTruthy();

    const spinner = fixture.nativeElement.querySelector('.spinner');
    expect(spinner).toBeTruthy();

    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.btn-generate');
    expect(btn.disabled).toBe(true);

    const genReq = httpTesting.expectOne('/api/v1/rota/generate');
    genReq.flush(generatedRotas);
    fixture.detectChanges();

    const overlayAfter = fixture.nativeElement.querySelector('.loading-overlay');
    expect(overlayAfter).toBeFalsy();
  });

  it('should show error notification when generation fails', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    const notificationService = TestBed.inject(NotificationService);

    const generateBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.btn-generate');
    generateBtn.click();
    fixture.detectChanges();

    const genReq = httpTesting.expectOne('/api/v1/rota/generate');
    genReq.flush(
      {
        statusCode: 400,
        message:
          'El grupo de 8 profesionales es demasiado grande para AC: el objetivo de 12960h supera la capacidad anual de cobertura de 6627h.',
        error: 'Bad Request',
      },
      { status: 400, statusText: 'Bad Request' }
    );
    fixture.detectChanges();

    const notifications = notificationService.notifications();
    expect(notifications.length).toBeGreaterThan(0);
    const errorNotif = notifications.find((n) => n.type === 'error');
    expect(errorNotif).toBeTruthy();
    expect(errorNotif!.message).toContain('No se han podido generar los cuadrantes');
    expect(errorNotif!.message).toContain('demasiado grande');
    expect(errorNotif!.message).toContain('12960h');
  });

  it('should show success notification after generation', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    const notificationService = TestBed.inject(NotificationService);

    const generateBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.btn-generate');
    generateBtn.click();
    fixture.detectChanges();

    const genReq = httpTesting.expectOne('/api/v1/rota/generate');
    genReq.flush(generatedRotas);
    fixture.detectChanges();

    const notifications = notificationService.notifications();
    expect(notifications.length).toBeGreaterThan(0);
    const successNotif = notifications.find((n) => n.type === 'success');
    expect(successNotif).toBeTruthy();
    expect(successNotif!.message).toContain('Cuadrantes AC y AP generados correctamente');
  });

  it('muestra un aviso, no un error, cuando el cuadrante se genera con advertencias', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    const notificationService = TestBed.inject(NotificationService);

    const generateBtn: HTMLButtonElement = fixture.nativeElement.querySelector('.btn-generate');
    generateBtn.click();
    fixture.detectChanges();

    const genReq = httpTesting.expectOne('/api/v1/rota/generate');
    genReq.flush([
      {
        ...mockAcRotaResponse,
        warnings: [
          'El grupo de 8 profesionales es demasiado grande para AC: el objetivo de 12960h supera la capacidad anual de cobertura de 6627h. 8 profesionales quedan por debajo del mínimo de 1620h; faltan 6333h en total.',
        ],
      },
      mockApRotaResponse,
    ]);
    fixture.detectChanges();

    const notifications = notificationService.notifications();
    expect(notifications.find((n) => n.type === 'error')).toBeFalsy();
    expect(notifications.find((n) => n.type === 'success')).toBeFalsy();
    const warningNotif = notifications.find((n) => n.type === 'warning');
    expect(warningNotif).toBeTruthy();
    expect(warningNotif!.message).toContain('Cuadrantes AC y AP generados con advertencias');
    expect(warningNotif!.message).toContain('AC: El grupo de 8 profesionales');
    expect(warningNotif!.message).toContain('faltan 6333h en total');
    expect(fixture.componentInstance['hasAcRota']()).toBe(true);
  });

  it('should show empty calendar with warning when no rota exists', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    // El calendario debería mostrarse incluso sin rota
    const monthView = fixture.nativeElement.querySelector('app-month-view');
    expect(monthView).toBeTruthy();

    // Debería haber un warning visible
    const warning = fixture.nativeElement.querySelector('.no-rota-warning');
    expect(warning).toBeTruthy();
    expect(warning.textContent).toContain('No hay ningún cuadrante generado');
  });

  it('should show pool tabs for AC and AP', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    const tabs = fixture.nativeElement.querySelectorAll('.tab-btn');
    expect(tabs.length).toBe(2);
    expect(tabs[0].textContent.trim()).toBe('AC');
    expect(tabs[1].textContent.trim()).toBe('AP');
  });

  it('should filter pool doctors by active tab', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests({ rotaStatus: 404 });
    fixture.detectChanges();

    // AC tab active by default — should show 2 AC doctors
    const cards = fixture.nativeElement.querySelectorAll('app-doctor-card');
    expect(cards.length).toBe(2); // doc-001, doc-002 are AC
  });

  describe('borrar cuadrantes', () => {
    function resetButton(fixture: { nativeElement: HTMLElement }): HTMLButtonElement {
      const button = fixture.nativeElement.querySelector<HTMLButtonElement>('.app-header .btn-reset');
      if (!button) {
        throw new Error('No se ha encontrado el botón «Borrar cuadrantes»');
      }
      return button;
    }

    function openResetDialog() {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotas: generatedRotas });
      fixture.detectChanges();
      resetButton(fixture).click();
      fixture.detectChanges();
      return fixture;
    }

    it('deshabilita el botón cuando no hay cuadrantes', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 404 });
      fixture.detectChanges();

      expect(resetButton(fixture).textContent?.trim()).toBe('Borrar cuadrantes');
      expect(resetButton(fixture).disabled).toBe(true);
    });

    it('pide confirmación antes de borrar y no lanza nada si se cancela', () => {
      const fixture = openResetDialog();

      const dialog: HTMLElement = fixture.nativeElement.querySelector('.confirm-dialog-backdrop');
      expect(dialog.querySelector('.confirm-title')?.textContent).toBe('Borrar cuadrantes');
      expect(dialog.textContent).toContain(
        `Se borrarán los cuadrantes AC y AP del periodo ${periodLabel(currentPeriod)} del equipo «Equipo principal»`,
      );
      expect(dialog.querySelector('.btn-confirm')?.textContent?.trim()).toBe('Borrar');

      (dialog.querySelector('.btn-cancel') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.confirm-dialog-backdrop')).toBeFalsy();
      expect(fixture.componentInstance['hasData']()).toBe(true);
    });

    it('al confirmar manda el DELETE, vacía el calendario y avisa del éxito', () => {
      const fixture = openResetDialog();
      const notificationService = TestBed.inject(NotificationService);

      fixture.nativeElement.querySelector('.confirm-dialog-backdrop .btn-confirm').click();
      fixture.detectChanges();

      const year = currentPeriod;
      const req = httpTesting.expectOne(`/api/v1/rota/${year}?team_id=1`);
      expect(req.request.method).toBe('DELETE');
      req.flush(null, { status: 204, statusText: 'No Content' });
      fixture.detectChanges();

      const app = fixture.componentInstance;
      expect(app['hasData']()).toBe(false);
      expect(app['mergedSchedule']()).toEqual([]);
      expect(app['acStats']()).toEqual([]);
      expect(app['apStats']()).toEqual([]);
      expect(fixture.nativeElement.querySelector('.confirm-dialog-backdrop')).toBeFalsy();
      expect(resetButton(fixture).disabled).toBe(true);
      expect(fixture.nativeElement.querySelector('.btn-generate').textContent).toContain('Generar cuadrante');
      const success = notificationService.notifications().find((n) => n.type === 'success');
      expect(success?.message).toBe(`Cuadrantes AC y AP del periodo ${periodLabel(year)} del equipo «Equipo principal» borrados`);
    });

    it('muestra el mensaje del backend si el borrado falla y conserva los cuadrantes', () => {
      const fixture = openResetDialog();
      const notificationService = TestBed.inject(NotificationService);

      fixture.nativeElement.querySelector('.confirm-dialog-backdrop .btn-confirm').click();
      fixture.detectChanges();

      const year = currentPeriod;
      httpTesting
        .expectOne(`/api/v1/rota/${year}?team_id=1`)
        .flush(
          { statusCode: 404, message: `No se ha encontrado ningún cuadrante para el periodo ${periodLabel(year)}` },
          { status: 404, statusText: 'Not Found' },
        );
      fixture.detectChanges();

      expect(fixture.componentInstance['hasData']()).toBe(true);
      const error = notificationService.notifications().find((n) => n.type === 'error');
      expect(error?.message).toBe(
        `No se han podido borrar los cuadrantes: No se ha encontrado ningún cuadrante para el periodo ${periodLabel(year)}`,
      );
    });
  });

  describe('exportar a Excel', () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    let createObjectURL: ReturnType<typeof vi.fn>;
    let revokeObjectURL: ReturnType<typeof vi.fn>;
    let anchorClick: ReturnType<typeof vi.spyOn>;
    let anchorDownloads: string[];

    beforeEach(() => {
      createObjectURL = vi.fn(() => 'blob:cuadrante');
      revokeObjectURL = vi.fn();
      URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
      URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
      anchorDownloads = [];
      anchorClick = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(function (this: HTMLAnchorElement) {
          anchorDownloads.push(this.download);
        });
    });

    afterEach(() => {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      anchorClick.mockRestore();
    });

    function exportButton(fixture: { nativeElement: HTMLElement }): HTMLButtonElement {
      const button = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.app-header button'),
      ).find((candidate) => candidate.textContent?.trim() === 'Exportar a Excel');
      if (!button) {
        throw new Error('No se ha encontrado el botón «Exportar a Excel»');
      }
      return button;
    }

    it('should disable the export button when there is no rota', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 404 });
      fixture.detectChanges();

      expect(exportButton(fixture).disabled).toBe(true);
    });

    it('should place the export button before the stats button', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests();
      fixture.detectChanges();

      const buttons = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.app-header button'),
      );
      expect(buttons.indexOf(exportButton(fixture))).toBeLessThan(
        buttons.indexOf(fixture.nativeElement.querySelector('.btn-stats')),
      );
    });

    it('should enable the export button when a rota exists', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests();
      fixture.detectChanges();

      expect(exportButton(fixture).disabled).toBe(false);
    });

    it('should request the file and trigger the download on click', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests();
      fixture.detectChanges();

      exportButton(fixture).click();
      fixture.detectChanges();
      expect(exportButton(fixture).disabled).toBe(true);

      const year = currentPeriod;
      const req = httpTesting.expectOne(`/api/v1/rota/${year}/export?team_id=1`);
      expect(req.request.responseType).toBe('blob');
      req.flush(new Blob(['xlsx']));
      fixture.detectChanges();

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(anchorDownloads).toEqual([`cuadrante-guardias-Equipo-principal-${periodLabel(year)}.xlsx`]);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:cuadrante');
      expect(exportButton(fixture).disabled).toBe(false);
    });

    it('should show the backend message in Spanish when the export fails', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests();
      fixture.detectChanges();
      const notificationService = TestBed.inject(NotificationService);

      exportButton(fixture).click();
      const year = currentPeriod;
      const body = JSON.stringify({
        message: `No se ha encontrado ningún cuadrante para el periodo ${periodLabel(year)}`,
      });
      httpTesting
        .expectOne(`/api/v1/rota/${year}/export?team_id=1`)
        .flush(new Blob([body], { type: 'application/json' }), {
          status: 404,
          statusText: 'Not Found',
        });
      await fixture.whenStable();
      fixture.detectChanges();

      const [notification] = notificationService.notifications();
      expect(notification.type).toBe('error');
      expect(notification.message).toBe(
        `No se ha podido exportar el cuadrante: No se ha encontrado ningún cuadrante para el periodo ${periodLabel(year)}`,
      );
      expect(notification.message).not.toContain('Http failure');
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(exportButton(fixture).disabled).toBe(false);
    });

    it('should fall back to the Spanish generic message when the error body is not JSON', async () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests();
      fixture.detectChanges();
      const notificationService = TestBed.inject(NotificationService);

      exportButton(fixture).click();
      const year = currentPeriod;
      httpTesting
        .expectOne(`/api/v1/rota/${year}/export?team_id=1`)
        .flush(new Blob(['<html>Bad Gateway</html>']), {
          status: 502,
          statusText: 'Bad Gateway',
        });
      await fixture.whenStable();

      const [notification] = notificationService.notifications();
      expect(notification.message).toMatch(/^No se ha podido exportar el cuadrante/);
      expect(notification.message).not.toContain('Http failure');
    });
  });

  describe('reordenar profesionales en la lista', () => {
    function setup() {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests();
      fixture.detectChanges();
      return { app: fixture.componentInstance, notifications: TestBed.inject(NotificationService) };
    }

    it('guarda el nuevo orden en la lista del equipo', () => {
      const { app } = setup();
      const acIds = mockDoctors.filter((d) => d.rota_type === 'AC').map((d) => d.id);

      app.onDoctorMoved({ previousIndex: 0, currentIndex: 1 });

      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      expect(req.request.method).toBe('PUT');
      const saved = req.request.body.doctors.filter((d: Doctor) => d.rota_type === 'AC').map((d: Doctor) => d.id);
      expect(saved.slice(0, 2)).toEqual([acIds[1], acIds[0]]);
      req.flush({ id: 1, name: 'Equipo principal', doctors: req.request.body.doctors, shift_config: defaultShiftConfig() });
    });

    it('un cuadrante cargado cuyo doctor_order difiere del orden del equipo no reordena la lista', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotas: [{ ...mockAcRotaResponse, doctor_order: ['doc-002', 'doc-001'] }] });
      fixture.detectChanges();

      expect(fixture.componentInstance['activePoolDoctors']().map((d) => d.id)).toEqual(['doc-001', 'doc-002']);
    });

    it('tras reordenar, una respuesta de sustitución con otro doctor_order no cambia el orden de la lista', () => {
      const { app } = setup();
      app.onDoctorMoved({ previousIndex: 0, currentIndex: 1 });
      const save = httpTesting.expectOne('/api/v1/teams/1/doctors');
      save.flush({ id: 1, name: 'Equipo principal', doctors: save.request.body.doctors, shift_config: defaultShiftConfig() });
      expect(app['activePoolDoctors']().map((d) => d.id)).toEqual(['doc-002', 'doc-001']);

      app.onDoctorDropped({
        date: '2026-01-01',
        newDoctor: mockDoctors[1],
        acDoctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'guardia' }],
        apDoctors: [],
      });
      app.onReplaceDoctorSelected({ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', rota_type: 'AC' });
      httpTesting
        .expectOne('/api/v1/rota/2026/AC/replace?team_id=1')
        .flush({ ...mockAcRotaResponse, doctor_order: ['doc-001', 'doc-002'] });

      expect(app['activePoolDoctors']().map((d) => d.id)).toEqual(['doc-002', 'doc-001']);
    });

    it('si falla avisa y recarga la lista guardada del equipo', () => {
      const { app, notifications } = setup();
      const firstId = mockDoctors.filter((d) => d.rota_type === 'AC')[0].id;

      app.onDoctorMoved({ previousIndex: 0, currentIndex: 1 });
      httpTesting.expectOne('/api/v1/teams/1/doctors').flush({ message: 'x' }, { status: 500, statusText: 'Error' });

      expect(notifications.notifications().at(-1)?.type).toBe('error');
      expect(notifications.notifications().at(-1)?.message).toMatch(/^No se ha podido guardar el orden de los profesionales/);
      expect(app['activePoolDoctors']()[0].id).toBe(firstId);
    });
  });

  describe('soltar un profesional sobre un día', () => {
    type Ref = { doctor_id: string; doctor_name: string; role?: 'guardia' | 'refuerzo' };
    const drop = (acDoctors: Ref[], newDoctor = mockDoctors[1], apDoctors: Ref[] = []) => ({
      date: '2026-01-01',
      newDoctor,
      acDoctors,
      apDoctors,
    });
    const garcia: Ref = { doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'guardia' };
    const apRefuerzo: Ref = { doctor_id: 'doc-012', doctor_name: 'Dr. Torres', role: 'refuerzo' };

    function setup() {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests();
      fixture.detectChanges();
      return { fixture, app: fixture.componentInstance, notifications: TestBed.inject(NotificationService) };
    }

    const optionTexts = (fixture: { nativeElement: HTMLElement }) =>
      Array.from(fixture.nativeElement.querySelectorAll('app-replace-doctor-dialog button:not(.btn-cancel)')).map(
        (b) => b.textContent?.trim(),
      );

    it('abre el diálogo con la guardia de su grupo y todos los refuerzos del día, sin lanzar nada', () => {
      const { fixture, app } = setup();

      app.onDoctorDropped(drop([garcia], mockDoctors[1], [
        { doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia' },
        apRefuerzo,
      ]));
      fixture.detectChanges();

      expect(app['pendingReplacement']()).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.dialog-title').textContent.trim()).toBe(
        'Asignar a Dr. Lopez el jueves, 1 de enero',
      );
      expect(optionTexts(fixture)).toEqual([
        'Sustituir a Dr. Garcia en la guardia AC',
        'Sustituir a Dr. Torres en el refuerzo',
        'Añadir al refuerzo',
      ]);
      httpTesting.expectNone('/api/v1/rota/2026/AC/replace');
    });

    it('con dos guardias de su grupo ofrece las dos y sustituye la elegida', () => {
      const { fixture, app } = setup();
      const second = { doctor_id: 'doc-003', doctor_name: 'Dr. Soto', role: 'guardia' as const };
      app.onDoctorDropped(drop([garcia, second]));
      fixture.detectChanges();

      expect(optionTexts(fixture)).toEqual([
        'Sustituir a Dr. Garcia en la guardia AC',
        'Sustituir a Dr. Soto en la guardia AC',
        'Añadir al refuerzo',
      ]);
      (fixture.nativeElement.querySelectorAll('[data-testid="replace-guardia-option"]')[1] as HTMLElement).click();

      const req = httpTesting.expectOne('/api/v1/rota/2026/AC/replace?team_id=1');
      expect(req.request.body.old_doctor_id).toBe('doc-003');
      req.flush(mockAcRotaResponse);
    });

    it('onAddDoctorToDay lanza el POST y aplica la rota devuelta', () => {
      const { fixture, app } = setup();
      app.onDoctorDropped(drop([garcia]));

      app.onAddDoctorToDay();

      expect(app['pendingReplacement']()).toBeNull();
      const req = httpTesting.expectOne((r) => r.url.endsWith('/AC/add'));
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ date: '2026-01-01', doctor_id: 'doc-002' });

      const updated: RotaResponse = {
        ...mockAcRotaResponse,
        schedule: [
          {
            ...mockAcRotaResponse.schedule[0],
            doctors: [garcia, { doctor_id: 'doc-002', doctor_name: 'Dr. Lopez', role: 'refuerzo' }],
          },
        ],
      };
      req.flush(updated);
      fixture.detectChanges();

      expect(app['acSchedule']()[0].doctors.length).toBe(2);
    });

    it('sustituir la guardia de su grupo manda el PATCH sin old_rota_type', () => {
      const { app } = setup();
      app.onDoctorDropped(drop([garcia]));

      app.onReplaceDoctorSelected({ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', rota_type: 'AC' });

      const req = httpTesting.expectOne('/api/v1/rota/2026/AC/replace?team_id=1');
      expect(req.request.body).toEqual({
        date: '2026-01-01',
        old_doctor_id: 'doc-001',
        new_doctor_id: 'doc-002',
      });
      req.flush(mockAcRotaResponse);
    });

    it('sustituir un refuerzo del otro grupo manda old_rota_type y recarga los dos cuadrantes', () => {
      const { app } = setup();
      app.onDoctorDropped(drop([garcia], mockDoctors[1], [apRefuerzo]));

      app.onReplaceDoctorSelected({ doctor_id: 'doc-012', doctor_name: 'Dr. Torres', rota_type: 'AP' });

      const req = httpTesting.expectOne('/api/v1/rota/2026/AC/replace?team_id=1');
      expect(req.request.body).toEqual({
        date: '2026-01-01',
        old_doctor_id: 'doc-012',
        new_doctor_id: 'doc-002',
        old_rota_type: 'AP',
      });
      req.flush(mockAcRotaResponse);

      httpTesting.expectOne('/api/v1/rota/2026?team_id=1').flush([mockAcRotaResponse, mockApRotaResponse]);
      expect(app['hasApRota']()).toBe(true);
    });

    it('en la pestaña AP ofrece sustituir a quien cubre la guardia AC y manda el PATCH sin old_rota_type', () => {
      const { fixture, app } = setup();
      app.onPoolTabChange('AP');
      const cover: Ref = { doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia_ac' as never };

      const newAp = { id: 'doc-013', name: 'Dr. Ruiz', department: 'X', rota_type: 'AP' as const };
      app.onDoctorDropped(drop([garcia], newAp, [cover, apRefuerzo]));
      fixture.detectChanges();

      expect(optionTexts(fixture)).toContain('Sustituir a Dr. Navarro en la guardia AC');
      (fixture.nativeElement.querySelector('[data-testid="replace-ac-cover-option"]') as HTMLElement).click();

      const req = httpTesting.expectOne('/api/v1/rota/2026/AP/replace?team_id=1');
      expect(req.request.body).toEqual({
        date: '2026-01-01',
        old_doctor_id: 'doc-011',
        new_doctor_id: 'doc-013',
      });
      req.flush(mockApRotaResponse);
    });

    it('en la pestaña AC, un día cubierto por AP abre el diálogo sin opción de guardia y permite añadir al refuerzo', () => {
      const { fixture, app } = setup();
      const cover: Ref = { doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia_ac' as never };

      app.onDoctorDropped(drop([], mockDoctors[1], [cover, apRefuerzo]));
      fixture.detectChanges();

      expect(app['pendingReplacement']()).not.toBeNull();
      expect(optionTexts(fixture)).toEqual(['Sustituir a Dr. Torres en el refuerzo', 'Añadir al refuerzo']);
      app.onAddDoctorToDay();

      const req = httpTesting.expectOne((r) => r.url.endsWith('/AC/add'));
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ date: '2026-01-01', doctor_id: 'doc-002' });
      req.flush(mockAcRotaResponse);
    });

    it('si el profesional ya tiene guardia o refuerzo ese día avisa y no abre el diálogo', () => {
      const { app, notifications } = setup();

      app.onDoctorDropped(drop([garcia], mockDoctors[0]));

      expect(app['pendingReplacement']()).toBeNull();
      const last = notifications.notifications().at(-1);
      expect(last?.type).toBe('warning');
      expect(last?.message).toBe('Ese profesional ya tiene una guardia o un refuerzo este día.');
    });

    it('sin profesionales de su grupo ese día mantiene el aviso actual', () => {
      const { app, notifications } = setup();

      app.onDoctorDropped(drop([]));

      expect(app['pendingReplacement']()).toBeNull();
      expect(notifications.notifications().at(-1)?.message).toBe(
        'No hay ninguna sustitución disponible para ese profesional en este día.',
      );
    });
  });


  describe('método de asignación', () => {
    function generate(fixture: { nativeElement: HTMLElement; detectChanges(): void }) {
      (fixture.nativeElement.querySelector('.btn-generate') as HTMLButtonElement).click();
      fixture.detectChanges();
    }

    it('no debe mostrar el selector de método y la petición de generar no lleva strategy', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 404 });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.pool-actions select')).toBeNull();

      generate(fixture);

      const req = httpTesting.expectOne('/api/v1/rota/generate');
      expect('strategy' in req.request.body).toBe(false);
      req.flush(generatedRotas);
    });

    it('no debe mostrar nota de método tras generar con single-wheel', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotaStatus: 404 });
      fixture.detectChanges();

      generate(fixture);
      httpTesting.expectOne('/api/v1/rota/generate').flush(generatedRotas.map((rota) => ({ ...rota, strategy: 'single-wheel' })));
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.generated-with')).toBeNull();
    });

    it('debe mostrar Ruedas (retirado) en un cuadrante cargado al iniciar generado con wheels', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotas: [{ ...mockAcRotaResponse, strategy: 'wheels' }] });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.generated-with').textContent.trim()).toBe(
        'Generado con: Ruedas (retirado)',
      );
    });

    it('debe tratar una respuesta sin strategy como Equilibrado (retirado)', () => {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotas: [mockAcRotaResponse] });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.generated-with').textContent.trim()).toBe(
        'Generado con: Equilibrado (retirado)',
      );
    });
  });

  describe('equipos', () => {
    const currentYear = currentPeriod;

    function setup() {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotas: generatedRotas });
      fixture.detectChanges();
      return { fixture, app: fixture.componentInstance, notifications: TestBed.inject(NotificationService) };
    }

    it('muestra el desplegable de equipos encima de la lista de profesionales con el primero seleccionado', () => {
      const { fixture } = setup();
      const pool: HTMLElement = fixture.nativeElement.querySelector('app-doctor-pool');
      const select: HTMLSelectElement = pool.querySelector('#team-select')!;
      expect([...select.options].map((option) => option.textContent?.trim())).toEqual([
        'Equipo principal',
        'Urgencias Norte',
      ]);
      expect(select.value).toBe('1');
      // El selector va antes que el título y la lista del grupo.
      expect(pool.querySelector('app-team-selector')!.compareDocumentPosition(pool.querySelector('.doctor-list')!)
        & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('al cambiar de equipo carga su lista (la inicial si está vacía) y sus cuadrantes', () => {
      const { fixture, app } = setup();
      const select: HTMLSelectElement = fixture.nativeElement.querySelector('#team-select');
      select.value = '2';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      httpTesting.expectOne('assets/doctors.json').flush([mockDoctors[2]]);
      httpTesting.expectOne('/api/v1/teams/2/doctors').flush({ id: 2, name: 'Urgencias Norte', doctors: [mockDoctors[2]] });
      httpTesting
        .expectOne(`/api/v1/rota/${currentYear}?team_id=2`)
        .flush({ message: 'No encontrado' }, { status: 404, statusText: 'Not Found' });
      fixture.detectChanges();

      expect(app['hasData']()).toBe(false);
      expect(app['teamName']()).toBe('Urgencias Norte');
      app.onPoolTabChange('AP');
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('app-doctor-card').length).toBe(1);
      expect(localStorage.getItem('rota.selectedTeamId')).toBe('2');
    });

    it('genera los cuadrantes del equipo activo', () => {
      const { app } = setup();
      app.onTeamSelected(2);
      httpTesting.expectOne('assets/doctors.json').flush(mockDoctors);
      httpTesting.expectOne('/api/v1/teams/2/doctors').flush({ id: 2, name: 'Urgencias Norte', doctors: mockDoctors });
      httpTesting
        .expectOne(`/api/v1/rota/${currentYear}?team_id=2`)
        .flush({ message: 'No encontrado' }, { status: 404, statusText: 'Not Found' });

      app.onGenerateRota();
      const req = httpTesting.expectOne('/api/v1/rota/generate');
      expect(req.request.body.team_id).toBe(2);
      req.flush(generatedRotas);
    });

    it('al subir un fichero pide confirmación y sustituye la lista del equipo', () => {
      const { fixture, app, notifications } = setup();
      const uploaded = [
        { id: 'doc-100', name: 'Dra. Subida', department: 'Urgencias', rota_type: 'AP' as const },
        { id: 'doc-101', name: 'Dr. Subido', department: 'Urgencias', rota_type: 'AC' as const },
      ];

      app.onDoctorsFileLoaded({ fileName: 'equipo.csv', doctors: uploaded });
      fixture.detectChanges();
      const dialog: HTMLElement = fixture.nativeElement.querySelector('.confirm-dialog-backdrop');
      expect(dialog.textContent).toContain('Cargar lista de profesionales');
      expect(dialog.textContent).toContain(
        'Se sustituirá la lista del equipo «Equipo principal» (3 profesionales) por la de «equipo.csv»: 2 profesionales, 1 AC y 1 AP. Los cuadrantes ya generados conservan sus profesionales hasta que los regenere. ¿Desea continuar?',
      );

      (dialog.querySelector('.btn-confirm') as HTMLButtonElement).click();
      fixture.detectChanges();
      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      expect(req.request.method).toBe('PUT');
      expect(req.request.body).toEqual({ doctors: uploaded });
      req.flush({ id: 1, name: 'Equipo principal', doctors: uploaded });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.confirm-dialog-backdrop')).toBeFalsy();
      expect(fixture.nativeElement.querySelectorAll('app-doctor-card').length).toBe(1);
      expect(notifications.notifications().at(-1)?.message).toBe(
        'Lista de profesionales del equipo «Equipo principal» sustituida: 2 profesionales. Regenere los cuadrantes para usarla.',
      );
    });

    it('cancelar la carga no cambia nada y un fichero inválido muestra el error', () => {
      const { fixture, app, notifications } = setup();
      app.onDoctorsFileLoaded({ fileName: 'equipo.csv', doctors: [mockDoctors[0]] });
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.btn-cancel') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.confirm-dialog-backdrop')).toBeFalsy();

      app.onDoctorsFileError('No se ha podido leer «x.csv»: El fichero no contiene ningún profesional.');
      const last = notifications.notifications().at(-1);
      expect(last?.type).toBe('error');
      expect(last?.message).toBe('No se ha podido leer «x.csv»: El fichero no contiene ningún profesional.');
    });

    it('crea un equipo desde el diálogo y pasa a él', () => {
      const { fixture } = setup();
      (fixture.nativeElement.querySelector('.btn-new-team') as HTMLButtonElement).click();
      fixture.detectChanges();
      const input: HTMLInputElement = fixture.nativeElement.querySelector('#team-name');
      expect(fixture.nativeElement.querySelector('.dialog-title').textContent).toBe('Nuevo equipo');
      input.value = 'Pediatría';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.btn-submit') as HTMLButtonElement).click();
      fixture.detectChanges();

      const createReq = httpTesting.expectOne('/api/v1/teams');
      expect(createReq.request.body).toEqual({ name: 'Pediatría' });
      createReq.flush({ id: 3, name: 'Pediatría', doctors: [] });
      fixture.detectChanges();

      httpTesting.expectOne('assets/doctors.json').flush(mockDoctors);
      httpTesting.expectOne('/api/v1/teams/3/doctors').flush({ id: 3, name: 'Pediatría', doctors: mockDoctors });
      httpTesting
        .expectOne(`/api/v1/rota/${currentYear}?team_id=3`)
        .flush({ message: 'No encontrado' }, { status: 404, statusText: 'Not Found' });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.dialog-title')).toBeFalsy();
      expect((fixture.nativeElement.querySelector('#team-select') as HTMLSelectElement).value).toBe('3');
    });

    it('muestra en el diálogo el error del servidor al crear un equipo repetido', () => {
      const { fixture } = setup();
      (fixture.nativeElement.querySelector('.btn-new-team') as HTMLButtonElement).click();
      fixture.detectChanges();
      const input: HTMLInputElement = fixture.nativeElement.querySelector('#team-name');
      input.value = 'Equipo principal';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.btn-submit') as HTMLButtonElement).click();

      httpTesting
        .expectOne('/api/v1/teams')
        .flush({ message: 'Ya existe un equipo llamado «Equipo principal».' }, { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.field-error').textContent.trim()).toBe(
        'No se ha podido crear el equipo: Ya existe un equipo llamado «Equipo principal».',
      );
    });

    it('abre los horarios del equipo activo, los guarda y avisa', () => {
      const { fixture, notifications } = setup();
      (fixture.nativeElement.querySelector('.btn-shifts-team') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.dialog-title').textContent).toBe('Horarios de Equipo principal');

      (fixture.nativeElement.querySelector(
        'app-shift-timeline-day[data-category="saturday"] .bar.refuerzos',
      ) as HTMLButtonElement).click();
      fixture.detectChanges();
      const end: HTMLSelectElement = fixture.nativeElement.querySelector('.inspector select[data-field="end"]');
      end.value = '15';
      end.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.btn-submit') as HTMLButtonElement).click();

      const req = httpTesting.expectOne('/api/v1/teams/1/shift-config');
      expect(req.request.method).toBe('PUT');
      const config = req.request.body;
      expect(config.saturday.refuerzos[0].end).toBe('15:00');
      req.flush({ id: 1, name: 'Equipo principal', doctors: mockDoctors, shift_config: config });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.dialog-title')).toBeFalsy();
      expect(notifications.notifications().at(-1)?.message).toBe('Horarios guardados.');
    });

    it('ofrece importar los horarios de los demás equipos, no del activo', () => {
      const { fixture } = setup();
      (fixture.nativeElement.querySelector('.btn-shifts-team') as HTMLButtonElement).click();
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.btn-import') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(
        Array.from(fixture.nativeElement.querySelectorAll('.import-team'), (b) => (b as HTMLElement).textContent?.trim()),
      ).toEqual(['Urgencias Norte']);
    });

    it('muestra en el diálogo el error del servidor al guardar los horarios', () => {
      const { fixture } = setup();
      (fixture.nativeElement.querySelector('.btn-shifts-team') as HTMLButtonElement).click();
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.btn-submit') as HTMLButtonElement).click();

      httpTesting
        .expectOne('/api/v1/teams/1/shift-config')
        .flush({ message: 'Falta la configuración de Sábado.' }, { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.server-error').textContent.trim()).toBe(
        'No se han podido guardar los horarios: Falta la configuración de Sábado.',
      );
      expect(fixture.nativeElement.querySelector('.dialog-title')).toBeTruthy();
    });

    it('borra el equipo activo tras confirmar y pasa al primero', () => {
      const { fixture, app } = setup();
      app.onTeamSelected(2);
      httpTesting.expectOne('assets/doctors.json').flush(mockDoctors);
      httpTesting.expectOne('/api/v1/teams/2/doctors').flush({ id: 2, name: 'Urgencias Norte', doctors: mockDoctors });
      httpTesting
        .expectOne(`/api/v1/rota/${currentYear}?team_id=2`)
        .flush({ message: 'No encontrado' }, { status: 404, statusText: 'Not Found' });
      fixture.detectChanges();

      (fixture.nativeElement.querySelector('.btn-delete-team') as HTMLButtonElement).click();
      fixture.detectChanges();
      const dialog: HTMLElement = fixture.nativeElement.querySelector('.confirm-dialog-backdrop');
      expect(dialog.textContent).toContain(
        'Se borrará el equipo «Urgencias Norte» con su lista de profesionales y todos sus cuadrantes, de todos los periodos.',
      );
      (dialog.querySelector('.btn-confirm') as HTMLButtonElement).click();
      httpTesting.expectOne('/api/v1/teams/2').flush(null, { status: 204, statusText: 'No Content' });
      httpTesting.expectOne(`/api/v1/rota/${currentYear}?team_id=1`).flush(generatedRotas);
      fixture.detectChanges();

      expect(app['teamName']()).toBe('Equipo principal');
      expect((fixture.nativeElement.querySelector('.btn-delete-team') as HTMLButtonElement).disabled).toBe(true);
    });
  });
  describe('vacaciones', () => {
    const year = currentPeriod;
    const day = (mmdd: string) => `${year}-${mmdd}`;
    const acRota: RotaResponse = {
      ...mockAcRotaResponse,
      year,
      schedule: [
        { date: day('08-05'), day_type: 'weekday', shift_start: '15:00', shift_end: '08:00+1', duration_hours: 17,
          doctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'guardia' }] },
        { date: day('08-09'), day_type: 'weekday', shift_start: '15:00', shift_end: '22:00', duration_hours: 7,
          doctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'refuerzo' }] },
      ],
    };
    const apRota: RotaResponse = {
      ...mockApRotaResponse,
      year,
      schedule: [
        { date: day('08-06'), day_type: 'weekday', shift_start: '15:00', shift_end: '08:00+1', duration_hours: 17,
          doctors: [{ doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia' }] },
        { date: day('08-07'), day_type: 'weekday', shift_start: '15:00', shift_end: '22:00', duration_hours: 7,
          doctors: [{ doctor_id: 'doc-001', doctor_name: 'Dr. Garcia', role: 'refuerzo' }] },
        { date: day('08-10'), day_type: 'weekday', shift_start: '15:00', shift_end: '08:00+1', duration_hours: 17,
          doctors: [
            { doctor_id: 'doc-012', doctor_name: 'Dr. Torres', role: 'guardia' },
            { doctor_id: 'doc-011', doctor_name: 'Dr. Navarro', role: 'guardia_ac' },
          ] },
      ],
    };

    function setup(doctors: Doctor[] = mockDoctors) {
      const fixture = TestBed.createComponent(App);
      fixture.detectChanges();
      flushInitRequests({ rotas: [acRota, apRota], doctors });
      fixture.detectChanges();
      return { fixture, el: fixture.nativeElement as HTMLElement, notifications: TestBed.inject(NotificationService) };
    }

    const openFirstCard = (fixture: { detectChanges(): void }, el: HTMLElement) => {
      (el.querySelector('app-doctor-card .vacation-btn') as HTMLButtonElement).click();
      fixture.detectChanges();
    };
    const pick = (fixture: { detectChanges(): void }, el: HTMLElement, mmdd: string) => {
      (el.querySelector(`app-vacations-dialog button.day[data-date="${day(mmdd)}"]`) as HTMLButtonElement).click();
      fixture.detectChanges();
    };

    it('el botón de la tarjeta abre la ficha del profesional con el periodo del calendario', () => {
      const { fixture, el } = setup();
      openFirstCard(fixture, el);

      const dialog = el.querySelector('app-vacations-dialog')!;
      expect(dialog.querySelector('.dialog-subtitle')?.textContent?.trim()).toBe('Dr. Garcia · AC · Medicina General');
      expect(dialog.querySelectorAll('button.day').length).toBe(year % 4 === 0 ? 366 : 365);
    });

    it('la ficha muestra de febrero de Y a enero de Y+1 y su texto vacío cita el periodo', () => {
      const { fixture, el } = setup();
      openFirstCard(fixture, el);

      const dates = Array.from(el.querySelectorAll('app-vacations-dialog button.day')).map((d) => d.getAttribute('data-date'));
      expect(dates[0]).toBe(`${year}-02-01`);
      expect(dates[dates.length - 1]).toBe(`${year + 1}-01-31`);
      expect(el.querySelector('app-vacations-dialog .periods-empty')?.textContent?.trim()).toBe(
        `Sin vacaciones en el periodo ${periodLabel(year)}.`,
      );
    });

    it('la insignia «N d» sólo cuenta los días del periodo mostrado', () => {
      const doctors: Doctor[] = [
        { ...mockDoctors[0], vacations: [{ start: `${year + 1}-01-30`, end: `${year + 1}-02-02` }, { start: `${year}-01-30`, end: `${year}-02-01` }] },
        mockDoctors[1],
        mockDoctors[2],
      ];
      const { el } = setup(doctors);

      expect(el.querySelector('app-doctor-card .vacation-days')?.textContent?.trim()).toBe('3 d');
    });

    it('marca en la ficha los turnos del profesional con su etiqueta', () => {
      const { fixture, el } = setup();
      openFirstCard(fixture, el);

      const title = (mmdd: string) => el.querySelector(`app-vacations-dialog button.day[data-date="${day(mmdd)}"]`)?.getAttribute('title');
      expect(title('08-05')).toBe('guardia AC');
      expect(title('08-09')).toBe('refuerzo (AC)');
      expect(title('08-07')).toBe('refuerzo');
      expect(title('08-06')).toBeNull();
    });

    it('etiqueta como «guardia AC» la cobertura de un AP', () => {
      const { fixture, el } = setup();
      fixture.componentInstance['onPoolTabChange']('AP');
      fixture.detectChanges();
      openFirstCard(fixture, el);

      const title = (mmdd: string) => el.querySelector(`app-vacations-dialog button.day[data-date="${day(mmdd)}"]`)?.getAttribute('title');
      expect(el.querySelector('app-vacations-dialog .dialog-subtitle')?.textContent).toContain('Dr. Navarro');
      expect(title('08-10')).toBe('guardia AC');
      expect(title('08-06')).toBe('guardia AP');
    });

    it('Guardar manda las vacaciones del profesional, cierra la ficha y avisa del éxito', () => {
      const { fixture, el, notifications } = setup();
      openFirstCard(fixture, el);
      pick(fixture, el, '08-12');
      pick(fixture, el, '08-13');
      (el.querySelector('app-vacations-dialog .btn-submit') as HTMLButtonElement).click();

      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      expect(req.request.method).toBe('PUT');
      expect(req.request.body.doctors[0].vacations).toEqual([{ start: day('08-12'), end: day('08-13') }]);
      req.flush({ id: 1, name: 'Equipo principal', doctors: req.request.body.doctors });
      fixture.detectChanges();

      expect(el.querySelector('app-vacations-dialog')).toBeNull();
      expect(notifications.notifications().at(-1)).toEqual(
        expect.objectContaining({ type: 'success', message: 'Vacaciones de Dr. Garcia guardadas.' }),
      );
      expect(el.querySelector('app-doctor-card .vacation-days')?.textContent?.trim()).toBe('2 d');
    });

    it('si hay turnos asignados en los días marcados avisa con el número de conflictos y marca la tarjeta', () => {
      const { fixture, el, notifications } = setup();
      openFirstCard(fixture, el);
      pick(fixture, el, '08-05');
      (el.querySelector('app-vacations-dialog .btn-submit') as HTMLButtonElement).click();
      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      req.flush({ id: 1, name: 'Equipo principal', doctors: req.request.body.doctors });
      fixture.detectChanges();

      expect(notifications.notifications().at(-1)).toEqual(
        expect.objectContaining({
          type: 'warning',
          message:
            'Vacaciones de Dr. Garcia guardadas. 1 turno ya asignado coincide con las vacaciones; para cubrirlos, regenere los cuadrantes o arrastre a otro profesional sobre cada día.',
        }),
      );
      expect(el.querySelector('app-doctor-card .vacation-conflict')).toBeTruthy();
      expect(el.querySelectorAll('app-doctor-card .vacation-conflict').length).toBe(1);
    });

    it('con varios conflictos usa el plural', () => {
      const { fixture, el, notifications } = setup();
      openFirstCard(fixture, el);
      pick(fixture, el, '08-05');
      pick(fixture, el, '08-09');
      (el.querySelector('app-vacations-dialog .btn-submit') as HTMLButtonElement).click();
      const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
      req.flush({ id: 1, name: 'Equipo principal', doctors: req.request.body.doctors });

      expect(notifications.notifications().at(-1)?.message).toContain('2 turnos ya asignados coinciden con las vacaciones');
    });

    it('si el servidor rechaza las vacaciones deja la ficha abierta con el mensaje', () => {
      const { fixture, el } = setup();
      openFirstCard(fixture, el);
      pick(fixture, el, '08-12');
      (el.querySelector('app-vacations-dialog .btn-submit') as HTMLButtonElement).click();
      httpTesting
        .expectOne('/api/v1/teams/1/doctors')
        .flush({ message: 'Las vacaciones de Dr. Garcia tienen una fecha que no existe: 2026-02-30.' }, { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();

      expect(el.querySelector('app-vacations-dialog .field-error')?.textContent?.trim()).toBe(
        'No se han podido guardar las vacaciones: Las vacaciones de Dr. Garcia tienen una fecha que no existe: 2026-02-30.',
      );
      expect((el.querySelector('app-vacations-dialog .btn-submit') as HTMLButtonElement).disabled).toBe(false);
    });

    it('Cancelar cierra la ficha sin llamar al servidor', () => {
      const { fixture, el } = setup();
      openFirstCard(fixture, el);
      (el.querySelector('app-vacations-dialog .btn-cancel') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(el.querySelector('app-vacations-dialog')).toBeNull();
    });

    it('marca en la tarjeta al profesional con turnos en días de vacaciones ya guardadas', () => {
      const doctors: Doctor[] = [
        { ...mockDoctors[0], vacations: [{ start: day('08-04'), end: day('08-06') }] },
        mockDoctors[1],
        mockDoctors[2],
      ];
      const { el } = setup(doctors);

      const cards = el.querySelectorAll('app-doctor-card');
      expect(cards[0].querySelector('.vacation-conflict')).toBeTruthy();
      expect(cards[1].querySelector('.vacation-conflict')).toBeNull();
    });

    describe('ausentes en el calendario y vacaciones desde el día', () => {
      const shown = (dd: string) => `${TODAY.slice(0, 7)}-${dd}`;
      const onVacation: Doctor[] = [
        { ...mockDoctors[0], vacations: [{ start: shown('10'), end: shown('12') }] },
        { ...mockDoctors[1], vacations: [{ start: shown('11'), end: shown('11') }] },
        mockDoctors[2],
      ];
      const cellOf = (el: HTMLElement, dd: string) => el.querySelectorAll('app-calendar app-day-cell')[Number(dd) - 1] as HTMLElement;

      function openDayDialog(fixture: { detectChanges(): void }, el: HTMLElement, dd: string) {
        cellOf(el, dd).querySelector('.day-cell')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }));
        fixture.detectChanges();
        const item = Array.from(el.querySelectorAll('app-day-context-menu .menu-item')).find(
          (button) => button.textContent!.trim() === 'Vacaciones…',
        ) as HTMLButtonElement;
        item.click();
        fixture.detectChanges();
      }

      it('muestra en cada día los ausentes por vacaciones del periodo mostrado', () => {
        const { el } = setup(onVacation);

        expect(cellOf(el, '10').querySelector('.absent-line')?.textContent?.trim()).toBe('Ausentes: Dr. Garcia');
        expect(cellOf(el, '11').querySelector('.absent-line')?.textContent?.trim()).toBe('Ausentes: Dr. Garcia, Dr. Lopez');
        expect(cellOf(el, '13').querySelector('.absent-line')).toBeNull();
      });

      it('el menú contextual abre el diálogo de vacaciones del día con quienes ya están ausentes marcados', () => {
        const { fixture, el } = setup(onVacation);
        openDayDialog(fixture, el, '11');

        expect(el.querySelector('app-day-context-menu')).toBeNull();
        const dialog = el.querySelector('app-day-vacations-dialog')!;
        expect(dialog.querySelector('.dialog-title')?.textContent).toContain('Vacaciones del ');
        expect((dialog.querySelector('#vac-doctor-doc-001') as HTMLInputElement).checked).toBe(true);
        expect((dialog.querySelector('#vac-doctor-doc-002') as HTMLInputElement).checked).toBe(true);
        expect((dialog.querySelector('#vac-doctor-doc-011') as HTMLInputElement).checked).toBe(false);
      });

      it('Guardar manda las vacaciones, cierra el diálogo y avisa del éxito', () => {
        const { fixture, el, notifications } = setup(mockDoctors);
        openDayDialog(fixture, el, '20');
        (el.querySelector('#vac-doctor-doc-011') as HTMLInputElement).click();
        const until = el.querySelector('#vac-until') as HTMLInputElement;
        until.value = shown('22');
        until.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        (el.querySelector('app-day-vacations-dialog .btn-submit') as HTMLButtonElement).click();

        const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
        expect(req.request.method).toBe('PUT');
        expect(req.request.body.doctors[2].vacations).toEqual([{ start: shown('20'), end: shown('22') }]);
        req.flush({ id: 1, name: 'Equipo principal', doctors: req.request.body.doctors });
        fixture.detectChanges();

        expect(el.querySelector('app-day-vacations-dialog')).toBeNull();
        expect(notifications.notifications().at(-1)).toEqual(
          expect.objectContaining({ type: 'success', message: 'Vacaciones actualizadas.' }),
        );
        expect(cellOf(el, '21').querySelector('.absent-line')?.textContent?.trim()).toBe('Ausentes: Dr. Navarro');
      });

      it('si los días marcados coinciden con turnos ya asignados avisa con el número de conflictos', () => {
        const { fixture, el, notifications } = setup(mockDoctors);
        fixture.componentInstance.onContextMenuAction({ action: 'vacations', date: day('08-05') });
        fixture.detectChanges();
        (el.querySelector('#vac-doctor-doc-001') as HTMLInputElement).click();
        const until = el.querySelector('#vac-until') as HTMLInputElement;
        until.value = day('08-09');
        until.dispatchEvent(new Event('input'));
        fixture.detectChanges();
        (el.querySelector('app-day-vacations-dialog .btn-submit') as HTMLButtonElement).click();
        const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
        req.flush({ id: 1, name: 'Equipo principal', doctors: req.request.body.doctors });
        fixture.detectChanges();

        expect(notifications.notifications().at(-1)).toEqual(
          expect.objectContaining({
            type: 'warning',
            message:
              'Vacaciones actualizadas. 3 turnos ya asignados coinciden con las vacaciones; para cubrirlos, regenere los cuadrantes o arrastre a otro profesional sobre cada día.',
          }),
        );
      });

      it('si el servidor lo rechaza deja el diálogo abierto con el mensaje', () => {
        const { fixture, el } = setup(mockDoctors);
        openDayDialog(fixture, el, '20');
        (el.querySelector('#vac-doctor-doc-001') as HTMLInputElement).click();
        (el.querySelector('app-day-vacations-dialog .btn-submit') as HTMLButtonElement).click();
        httpTesting
          .expectOne('/api/v1/teams/1/doctors')
          .flush({ message: 'Fecha no válida.' }, { status: 400, statusText: 'Bad Request' });
        fixture.detectChanges();

        expect(el.querySelector('app-day-vacations-dialog .field-error')?.textContent?.trim()).toBe(
          'No se han podido guardar las vacaciones: Fecha no válida.',
        );
      });

      it('Cancelar cierra el diálogo sin llamar al servidor', () => {
        const { fixture, el } = setup(mockDoctors);
        openDayDialog(fixture, el, '20');
        (el.querySelector('app-day-vacations-dialog .btn-cancel') as HTMLButtonElement).click();
        fixture.detectChanges();

        expect(el.querySelector('app-day-vacations-dialog')).toBeNull();
      });
    });

    describe('«Cargar lista» y vacaciones', () => {
      const vac = [{ start: day('08-04'), end: day('08-06') }];
      const current: Doctor[] = [
        { ...mockDoctors[0], vacations: vac },
        { ...mockDoctors[1], vacations: vac },
        mockDoctors[2],
      ];

      it('avisa en la confirmación de las vacaciones que se borrarán (plural y singular) y no avisa si no hay', () => {
        const { fixture, el } = setup(current);
        const app = fixture.componentInstance;

        app.onDoctorsFileLoaded({ fileName: 'a.csv', doctors: [mockDoctors[2]] });
        fixture.detectChanges();
        expect(el.querySelector('.confirm-dialog-backdrop')?.textContent).toContain(
          'conservan sus profesionales hasta que los regenere. Se borrarán las vacaciones de 2 profesionales que no están en la lista nueva. ¿Desea continuar?',
        );

        app.onDoctorsFileLoaded({ fileName: 'b.csv', doctors: [mockDoctors[0], mockDoctors[2]] });
        fixture.detectChanges();
        expect(el.querySelector('.confirm-dialog-backdrop')?.textContent).toContain(
          ' Se borrarán las vacaciones de 1 profesional que no está en la lista nueva. ¿Desea continuar?',
        );

        app.onDoctorsFileLoaded({ fileName: 'c.csv', doctors: current.map(({ vacations, ...d }) => d) });
        fixture.detectChanges();
        expect(el.querySelector('.confirm-dialog-backdrop')?.textContent).not.toContain('Se borrarán las vacaciones');
      });

      it('al confirmar conserva las vacaciones de quien coincide en id y nombre', () => {
        const { fixture, el } = setup(current);
        const uploaded: Doctor[] = [
          { id: 'doc-001', name: 'Dr. Garcia', department: 'Otro', rota_type: 'AP' },
          { id: 'doc-002', name: 'Dr. Lopez Distinto', department: 'Pediatria', rota_type: 'AC' },
        ];
        fixture.componentInstance.onDoctorsFileLoaded({ fileName: 'a.csv', doctors: uploaded });
        fixture.detectChanges();
        (el.querySelector('.confirm-dialog-backdrop .btn-confirm') as HTMLButtonElement).click();

        const req = httpTesting.expectOne('/api/v1/teams/1/doctors');
        expect(req.request.body.doctors).toEqual([{ ...uploaded[0], vacations: vac }, uploaded[1]]);
        req.flush({ id: 1, name: 'Equipo principal', doctors: req.request.body.doctors });
      });
    });
  });
});
