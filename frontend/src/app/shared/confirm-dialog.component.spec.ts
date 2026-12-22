import { TestBed } from '@angular/core/testing';
import { ConfirmDialogComponent } from './confirm-dialog.component';

describe('ConfirmDialogComponent', () => {
  function setup() {
    TestBed.configureTestingModule({ imports: [ConfirmDialogComponent] });
    const fixture = TestBed.createComponent(ConfirmDialogComponent);
    fixture.componentRef.setInput('title', 'Descartar cambios');
    fixture.componentRef.setInput('message', '¿Desea descartarlos?');
    let confirmed = 0;
    fixture.componentInstance.confirmed.subscribe(() => (confirmed += 1));
    fixture.detectChanges();
    return { root: fixture.nativeElement as HTMLElement, confirmed: () => confirmed };
  }
  const enter = () => new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });

  it('Intro fuera de un botón confirma', () => {
    const { confirmed } = setup();
    document.dispatchEvent(enter());
    expect(confirmed()).toBe(1);
  });

  it('Intro con el foco en un botón no confirma por su cuenta: lo pulsa el navegador', () => {
    const { root, confirmed } = setup();
    document.body.appendChild(root);
    root.querySelectorAll('button').forEach((button) => button.dispatchEvent(enter()));
    expect(confirmed()).toBe(0);
    root.remove();
  });
});
