import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "./admin.functions";

const usersInputSchema = z.object({
  limit: z.number().int().min(1).max(500).default(500),
});

export const getAdminUsersOverviewFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input) => usersInputSchema.parse(input))
  .handler(async ({ context, data }) => {
    const {
      data: profiles,
      error,
      count,
    } = await context.supabase
      .from("profiles")
      .select("id,email,full_name,is_active,created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(data.limit);

    if (error) {
      throw new Error("admin_users_load_failed");
    }

    const rows = profiles ?? [];
    const userIds = rows.map((profile) => profile.id);
    let roleRows: { user_id: string; role: string }[] = [];

    if (userIds.length > 0) {
      const result = await context.supabase
        .from("user_roles")
        .select("user_id,role")
        .in("user_id", userIds)
        .limit(2000);

      if (result.error) {
        throw new Error("admin_user_roles_load_failed");
      }
      roleRows = result.data ?? [];
    }

    const rolesByUser = new Map<string, string[]>();
    for (const row of roleRows) {
      const roles = rolesByUser.get(row.user_id) ?? [];
      roles.push(row.role);
      rolesByUser.set(row.user_id, roles);
    }

    return {
      totalCount: count ?? rows.length,
      users: rows.map((profile) => ({
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        isActive: profile.is_active,
        createdAt: profile.created_at,
        roles: rolesByUser.get(profile.id) ?? [],
      })),
    };
  });
