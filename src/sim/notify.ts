// Notification feed.
import { NOTIFICATION_LIMIT } from './constants';
import type { Notification, Severity } from './types';
import type { Ctx } from './world';

export interface NotifyTarget {
  floor?: number;
  x?: number;
  roomId?: number;
  shaftId?: number;
}

export function notify(ctx: Ctx, severity: Severity, text: string, target: NotifyTarget = {}): Notification {
  const s = ctx.s;
  const note: Notification = {
    id: s.nextId++, tick: s.tick, severity, text,
    floor: target.floor ?? null, x: target.x ?? null, roomId: target.roomId ?? -1, shaftId: target.shaftId ?? -1,
  };
  s.notifications.push(note);
  if (s.notifications.length > NOTIFICATION_LIMIT) s.notifications.splice(0, s.notifications.length - NOTIFICATION_LIMIT);
  ctx.ev.push({ type: 'notification', note });
  return note;
}
