import { addMember, changeRole, removeMember } from "@/app/actions";
import { Button, Card, Field, Notice, Tag, inputClass } from "@/components/ui";
import { ROLES, canManage, requireOrg, type Role } from "@/lib/org";

export default async function MembersPage({
  params,
  searchParams,
}: PageProps<"/app/[slug]/members">) {
  const { slug } = await params;
  const { error } = await searchParams;
  const { supabase, user, org, role } = await requireOrg(slug);

  const [{ data: members }, { data: people }] = await Promise.all([
    supabase.from("memberships").select("user_id, role, created_at").eq("org_id", org.id).order("created_at"),
    supabase.from("profiles").select("id, full_name, email"),
  ]);
  // Admins manage everyone except owners; only owners can grant "owner".
  const grantable = ROLES.filter((r) => role === "owner" || r !== "owner");
  const editable = (target: Role) => canManage(role) && (role === "owner" || target !== "owner");

  return (
    <div className="space-y-6">
      <Notice kind="error">{typeof error === "string" ? error : null}</Notice>
      <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
        {members?.map((m) => {
          const person = people?.find((p) => p.id === m.user_id);
          return (
            <li key={m.user_id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {person?.full_name || person?.email}
                  {m.user_id === user.id && <span className="text-stone-500"> (you)</span>}
                </p>
                <p className="text-xs text-stone-500">{person?.email}</p>
              </div>
              {editable(m.role as Role) ? (
                <>
                  <form action={changeRole} className="flex items-center gap-2">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="org_id" value={org.id} />
                    <input type="hidden" name="user_id" value={m.user_id} />
                    <select name="role" defaultValue={m.role} aria-label="Role" className={`${inputClass} w-auto`}>
                      {grantable.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                    <Button type="submit" variant="ghost">Save</Button>
                  </form>
                  <form action={removeMember}>
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="org_id" value={org.id} />
                    <input type="hidden" name="user_id" value={m.user_id} />
                    <Button type="submit" variant="danger">Remove</Button>
                  </form>
                </>
              ) : (
                <Tag>{m.role}</Tag>
              )}
            </li>
          );
        })}
      </ul>
      {canManage(role) && (
        <Card>
          <h2 className="font-medium">Add a member</h2>
          <p className="mt-1 text-sm text-stone-600">The person needs an account first.</p>
          <form action={addMember} className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="org_id" value={org.id} />
            <Field label="Email" name="email" type="email" required />
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-stone-700">Role</span>
              <select name="role" defaultValue="member" className={inputClass}>
                {grantable.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>
            <Button type="submit">Add</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
