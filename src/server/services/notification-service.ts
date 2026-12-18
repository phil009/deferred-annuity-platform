import { assertAuthenticated, type CurrentUser } from "../auth/guards";
import type { UnitOfWork } from "../repositories";
import type { NotificationRecord } from "../repositories/notification-repository";

/** In-app notifications. Every call is scoped to the signed-in user: nobody can read or clear another's. */
export interface NotificationService {
  recent(actor: CurrentUser | null, take?: number): Promise<{ items: NotificationRecord[]; unread: number }>;
  markAllRead(actor: CurrentUser | null): Promise<number>;
}

export function createNotificationService(deps: { uow: UnitOfWork; clock: () => Date }): NotificationService {
  return {
    async recent(actorInput, take = 5) {
      const actor = assertAuthenticated(actorInput);
      return deps.uow(async (r) => ({
        items: await r.notifications.listForUser(actor.id, Math.min(take, 50)),
        unread: await r.notifications.countUnread(actor.id),
      }));
    },
    async markAllRead(actorInput) {
      const actor = assertAuthenticated(actorInput);
      return deps.uow((r) => r.notifications.markAllRead(actor.id, deps.clock()));
    },
  };
}
