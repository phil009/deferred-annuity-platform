import type { DbClient } from "../db";

export interface NewNotification {
  userId: string;
  type: string;
  title: string;
  body: string;
}

export interface NotificationRecord extends NewNotification {
  id: string;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationRepository {
  create(input: NewNotification): Promise<void>;
  listForUser(userId: string, take: number): Promise<NotificationRecord[]>;
  countUnread(userId: string): Promise<number>;
  /** Scoped to the user, so nobody can mark someone else's notifications. */
  markAllRead(userId: string, at: Date): Promise<number>;
}

const select = { id: true, userId: true, type: true, title: true, body: true, readAt: true, createdAt: true } as const;

export function prismaNotificationRepository(client: DbClient): NotificationRepository {
  return {
    async create(input) {
      await client.notification.create({ data: input });
    },
    async listForUser(userId, take) {
      return client.notification.findMany({ where: { userId }, select, orderBy: { createdAt: "desc" }, take });
    },
    async countUnread(userId) {
      return client.notification.count({ where: { userId, readAt: null } });
    },
    async markAllRead(userId, at) {
      const { count } = await client.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: at } });
      return count;
    },
  };
}
