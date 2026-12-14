import { Injectable, signal } from '@angular/core';

export type NotificationType = 'error' | 'success' | 'info' | 'warning';

export interface Notification {
  id: number;
  message: string;
  type: NotificationType;
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private nextId = 0;
  private autoDismissMs = 5000;

  readonly notifications = signal<Notification[]>([]);

  show(message: string, type: NotificationType = 'info'): void {
    // Los avisos y los errores sólo se cierran con el botón de cerrar.
    const persistent = type === 'warning' || type === 'error';
    const id = this.nextId++;
    this.notifications.update((list) =>
      persistent && list.some((n) => n.type === type && n.message === message)
        ? list
        : [...list, { id, message, type }]
    );

    if (!persistent) {
      setTimeout(() => this.dismiss(id), this.autoDismissMs);
    }
  }

  dismiss(id: number): void {
    this.notifications.update((list) => list.filter((n) => n.id !== id));
  }

  /** Para tests: cambia el tiempo de cierre automático. */
  setAutoDismissMs(ms: number): void {
    this.autoDismissMs = ms;
  }
}
