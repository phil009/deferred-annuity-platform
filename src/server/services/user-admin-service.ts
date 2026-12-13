import type { AppRole } from "@/domain/auth/permissions";
import { assertPermission, type CurrentUser } from "../auth/guards";
import { AppError, notFound } from "../errors";
import type { UnitOfWork } from "../repositories";
import type { AppUserRecord } from "../repositories/user-repository";

export interface UserAdminService {
  listUsers(actor: CurrentUser | null): Promise<AppUserRecord[]>;
  changeRole(actor: CurrentUser | null, input: { userId: string; role: AppRole }): Promise<AppUserRecord>;
}

export function createUserAdminService(deps: { uow: UnitOfWork }): UserAdminService {
  return {
    async listUsers(actor) {
      assertPermission(actor, "user:manage");
      return deps.uow((r) => r.users.list({ take: 200 }));
    },

    async changeRole(actorInput, { userId, role }) {
      const actor = assertPermission(actorInput, "user:manage");
      if (actor.id === userId) {
        // Stops an admin locking everyone out by demoting themselves.
        throw new AppError("INVALID_STATE", "You cannot change your own role.");
      }

      return deps.uow(async (r) => {
        const target = await r.users.findById(userId);
        if (!target) throw notFound("User");
        if (target.role === role) return target;
        if (target.customerId !== null && role !== "CUSTOMER") {
          // A customer with policies cannot become staff: staff must not handle their own policies.
          throw new AppError("INVALID_STATE", "A customer account cannot be given a staff role.");
        }

        const updated = await r.users.updateRole(userId, role);
        await r.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "user.role_changed",
          entityType: "user",
          entityId: userId,
          metadata: { from: target.role, to: role },
        });
        return updated;
      });
    },
  };
}
