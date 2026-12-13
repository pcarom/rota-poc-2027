import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ContextMenuAction, DayContextMenuComponent } from './day-context-menu.component';

describe('DayContextMenuComponent', () => {
  let fixture: ComponentFixture<DayContextMenuComponent>;
  let element: HTMLElement;
  let actions: ContextMenuAction[];

  function setup(dayType: string) {
    TestBed.configureTestingModule({ imports: [DayContextMenuComponent] });
    fixture = TestBed.createComponent(DayContextMenuComponent);
    fixture.componentRef.setInput('x', 10);
    fixture.componentRef.setInput('y', 20);
    fixture.componentRef.setInput('date', '2026-08-05');
    fixture.componentRef.setInput('dayType', dayType);
    actions = [];
    fixture.componentInstance.actionSelected.subscribe((action) => actions.push(action));
    fixture.detectChanges();
    element = fixture.nativeElement;
  }

  const labels = () => Array.from(element.querySelectorAll('.menu-item')).map((item) => item.textContent!.trim());

  it('en un día laborable ofrece marcar festivo y vacaciones', () => {
    setup('weekday');
    expect(labels()).toEqual(['Marcar como festivo', 'Vacaciones…']);
  });

  it('en un festivo manual ofrece desmarcar y vacaciones', () => {
    setup('holiday-manual');
    expect(labels()).toEqual(['Desmarcar como festivo', 'Vacaciones…']);
  });

  it('en un festivo especial sólo ofrece vacaciones y avisa de que no se puede desmarcar', () => {
    setup('holiday-special');
    expect(labels()).toEqual(['Vacaciones…']);
    expect(element.querySelector('.menu-note')?.textContent).toContain('no se puede desmarcar');
  });

  it('emite la acción «mark» con la fecha', () => {
    setup('weekday');
    (element.querySelectorAll('.menu-item')[0] as HTMLButtonElement).click();
    expect(actions).toEqual([{ action: 'mark', date: '2026-08-05' }]);
  });

  it('emite la acción «unmark» con la fecha', () => {
    setup('holiday-manual');
    (element.querySelectorAll('.menu-item')[0] as HTMLButtonElement).click();
    expect(actions).toEqual([{ action: 'unmark', date: '2026-08-05' }]);
  });

  it('emite la acción «vacations» con la fecha', () => {
    setup('weekday');
    (element.querySelectorAll('.menu-item')[1] as HTMLButtonElement).click();
    expect(actions).toEqual([{ action: 'vacations', date: '2026-08-05' }]);
  });

  it('Escape lo descarta', () => {
    setup('weekday');
    const dismissed = vi.fn();
    fixture.componentInstance.dismissed.subscribe(dismissed);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(dismissed).toHaveBeenCalled();
  });
});
