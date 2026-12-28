import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "owner" | "admin" | "member" | "viewer";
export const ROLES: Role[] = ["owner", "admin", "member", "viewer"];
export const STATUSES = ["open", "in_progress", "done", "closed"] as const;

export const canManage = (role: Role) => role === "owner" || role === "admin";
export const canWrite = (role: Role) => role !== "viewer";

export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}

/**
 * Loads the organization for a workspace page together with the caller's
 * role. The role is used to decide which controls to draw; the database
 * still refuses anything the role is not allowed to do.
 */
export async function requireOrg(slug: string) {
  const { supabase, user } = await requireUser();
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug, public_board")
    .eq("slug", slug)
    .maybeSingle();
  if (!org) notFound();
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership) notFound();
  return { supabase, user, org, role: membership.role as Role };
}

export function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}
