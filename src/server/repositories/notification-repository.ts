import type { DbClient } from "../db";

export interface NewNotification {
  userId: string;
  type: string;
  title: string;
  body: string;
}

export interface NotificationRepository {
  create(input: NewNotification): Promise<void>;
}

export function prismaNotificationRepository(client: DbClient): NotificationRepository {
  return {
    async create(input) {
      await client.notification.create({ data: input });
    },
  };
}
