import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NotificationComponent } from './notification.component';
import { NotificationService } from '../core/services/notification.service';
import { vi, beforeEach, afterEach, describe, it, expect } from 'vitest';

describe('NotificationComponent', () => {
  let fixture: ComponentFixture<NotificationComponent>;
  let service: NotificationService;

  beforeEach(async () => {
    vi.useFakeTimers();

    await TestBed.configureTestingModule({
      imports: [NotificationComponent],
    }).compileComponents();

    service = TestBed.inject(NotificationService);
    fixture = TestBed.createComponent(NotificationComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should display error message', () => {
    service.show('Something went wrong', 'error');
    fixture.detectChanges();

    const notification = fixture.nativeElement.querySelector('.notification-error');
    expect(notification).toBeTruthy();
    expect(notification.textContent).toContain('Something went wrong');
  });

  it('should display success message', () => {
    service.show('Rota generated successfully', 'success');
    fixture.detectChanges();

    const notification = fixture.nativeElement.querySelector('.notification-success');
    expect(notification).toBeTruthy();
    expect(notification.textContent).toContain('Rota generated successfully');
  });

  it('should auto-dismiss after timeout', () => {
    service.setAutoDismissMs(3000);
    service.show('Temporary message', 'info');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.notification')).toBeTruthy();

    vi.advanceTimersByTime(3000);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.notification')).toBeFalsy();
  });

  it('should be closable manually', () => {
    service.show('Dismissable message', 'info');
    fixture.detectChanges();

    const closeBtn = fixture.nativeElement.querySelector('.notification-close');
    expect(closeBtn).toBeTruthy();

    closeBtn.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.notification')).toBeFalsy();
  });

  it('un aviso sigue visible tras 60 s', () => {
    service.show('Aviso persistente', 'warning');
    fixture.detectChanges();

    vi.advanceTimersByTime(60_000);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.notification-warning')).toBeTruthy();
  });

  it('un aviso se cierra al pulsar el botón de cerrar', () => {
    service.show('Aviso cerrable', 'warning');
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.notification-close').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.notification-warning')).toBeFalsy();
  });

  it('no apila avisos con el mismo mensaje pero sí con mensajes distintos', () => {
    service.show('Aviso repetido', 'warning');
    service.show('Aviso repetido', 'warning');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.notification-warning').length).toBe(1);

    service.show('Otro aviso', 'warning');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.notification-warning').length).toBe(2);
  });

  it('un error sigue visible tras 60 s y no se repite', () => {
    service.show('Error persistente', 'error');
    service.show('Error persistente', 'error');
    fixture.detectChanges();

    vi.advanceTimersByTime(60_000);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.notification-error').length).toBe(1);
  });

  it('un info repetido se muestra dos veces', () => {
    service.show('Info repetida', 'info');
    service.show('Info repetida', 'info');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.notification-info').length).toBe(2);
  });
});
