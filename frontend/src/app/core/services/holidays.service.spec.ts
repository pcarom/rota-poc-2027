import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HolidayRecord, HolidaysService } from './holidays.service';

const record = (date: string, extra: Partial<HolidayRecord> = {}): HolidayRecord => ({
  id: 1,
  year: Number(date.slice(0, 4)),
  city: 'Alicante',
  date,
  name: 'Festivo',
  source: 'api',
  ...extra,
});

describe('HolidaysService', () => {
  let service: HolidaysService;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(HolidaysService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  function loadPeriod2027() {
    service.loadHolidays(2027);
    httpTesting.expectOne('/api/v1/holidays/2027').flush({
      year: 2027,
      city: 'Alicante',
      holidays: [
        record('2027-01-06', { special: true }),
        record('2027-03-19'),
        record('2027-12-25', { special: true }),
      ],
    });
    httpTesting.expectOne('/api/v1/holidays/2028').flush({
      year: 2028,
      city: 'Alicante',
      holidays: [
        record('2028-01-01', { special: true }),
        record('2028-01-06', { special: true }),
        record('2028-01-31', { source: 'manual' }),
        record('2028-03-19'),
      ],
    });
  }

  it('pide los años naturales Y e Y+1 y muestra sólo los festivos del periodo', () => {
    loadPeriod2027();

    expect([...service.allHolidayDates()].sort()).toEqual([
      '2027-03-19',
      '2027-12-25',
      '2028-01-01',
      '2028-01-06',
      '2028-01-31',
    ]);
    expect([...service.specialHolidayDates()].sort()).toEqual(['2027-12-25', '2028-01-01', '2028-01-06']);
    expect([...service.manualHolidayDates()]).toEqual(['2028-01-31']);
  });

  it('marcar un día de enero de Y+1 llama a /holidays/Y+1 y lo añade al periodo', () => {
    loadPeriod2027();

    service.markHoliday(2028, '2028-01-20', 'Festivo Manual').subscribe();
    const req = httpTesting.expectOne('/api/v1/holidays/2028');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ date: '2028-01-20', name: 'Festivo Manual' });
    req.flush({
      year: 2028,
      city: 'Alicante',
      holidays: [
        record('2028-01-01', { special: true }),
        record('2028-01-06', { special: true }),
        record('2028-01-20', { source: 'manual' }),
        record('2028-01-31', { source: 'manual' }),
        record('2028-03-19'),
      ],
    });

    expect(service.manualHolidayDates().has('2028-01-20')).toBe(true);
    // Los festivos de Y se conservan.
    expect(service.allHolidayDates().has('2027-12-25')).toBe(true);
  });

  it('desmarcar un día de enero de Y+1 llama a /holidays/Y+1', () => {
    loadPeriod2027();

    service.unmarkHoliday(2028, '2028-01-31').subscribe();
    const req = httpTesting.expectOne('/api/v1/holidays/2028/2028-01-31');
    expect(req.request.method).toBe('DELETE');
    req.flush({
      year: 2028,
      city: 'Alicante',
      holidays: [record('2028-01-01', { special: true }), record('2028-01-06', { special: true }), record('2028-03-19')],
    });

    expect(service.manualHolidayDates().size).toBe(0);
    expect(service.allHolidayDates().has('2028-01-31')).toBe(false);
  });

  it('al cambiar de periodo los festivos de febrero a diciembre de Y+1 y de enero de Y dejan de mostrarse', () => {
    loadPeriod2027();

    service.loadHolidays(2028);
    httpTesting.expectOne('/api/v1/holidays/2028').flush({
      year: 2028,
      city: 'Alicante',
      holidays: [record('2028-01-06', { special: true }), record('2028-03-19')],
    });
    httpTesting.expectOne('/api/v1/holidays/2029').flush({ year: 2029, city: 'Alicante', holidays: [record('2029-01-01')] });

    expect([...service.allHolidayDates()].sort()).toEqual(['2028-03-19', '2029-01-01']);
  });
});
