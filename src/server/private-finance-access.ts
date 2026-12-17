import "server-only";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { currentAdministrator, requireAdministrator } from "@/server/authorization";
import { adminApi } from "@/server/api";
import { BusinessError } from "@/lib/business-error";
import type { Actor, Transaction } from "@/services/management-shared";

export async function hasPrivateFinanceAccess(adminId: string) {
  const grant = await db.privateFinanceGrant.findUnique({ where: { adminId }, select: { active: true, admin: { select: { active: true } } } });
  return Boolean(grant?.active && grant.admin.active);
}
export async function assertPrivateFinanceAccess(reader: Pick<Transaction, "privateFinanceGrant">, actor: Actor) {
  const grant = await reader.privateFinanceGrant.findUnique({ where: { adminId: actor.id }, select: { active: true, admin: { select: { active: true } } } });
  if (!grant?.active || !grant.admin.active) throw new BusinessError("Vous n’avez pas accès à cet espace.", 403);
}
export async function requirePrivateFinance() {
  const admin = await requireAdministrator();
  if (!await hasPrivateFinanceAccess(admin.id)) notFound();
  return admin;
}
export function privateFinanceApi(request: Request, operation: (actor: Actor) => Promise<unknown>, status = 200) {
  return adminApi(request, async actor => {
    await assertPrivateFinanceAccess(db, actor);
    return operation(actor);
  }, status);
}
// Exported for explicit server-only checks; never trust a client capability or role.
export async function currentPrivateFinanceAdministrator() {
  const admin = await currentAdministrator();
  return admin && await hasPrivateFinanceAccess(admin.id) ? admin : null;
}
