import { notFound } from "next/navigation";
import { formatDate } from "@/components/ui";
import { canManage, requireOrg } from "@/lib/org";

export default async function AuditPage({ params }: PageProps<"/app/[slug]/audit">) {
  const { slug } = await params;
  const { supabase, org, role } = await requireOrg(slug);
  if (!canManage(role)) notFound();

  const [{ data: entries }, { data: people }] = await Promise.all([
    supabase
      .from("audit_log")
      .select("id, actor_id, action, entity_id, detail, created_at")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("profiles").select("id, full_name, email"),
  ]);
  const nameOf = (userId: string | null) => {
    const person = people?.find((p) => p.id === userId);
    return person ? person.full_name || person.email : "System";
  };

  return (
    <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-stone-200 text-xs uppercase text-stone-500">
          <tr>
            <th className="px-4 py-2">When</th>
            <th className="px-4 py-2">Who</th>
            <th className="px-4 py-2">Action</th>
            <th className="px-4 py-2">Detail</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {entries?.map((e) => (
            <tr key={e.id}>
              <td className="whitespace-nowrap px-4 py-2 text-stone-600">{formatDate(e.created_at)}</td>
              <td className="px-4 py-2">{nameOf(e.actor_id)}</td>
              <td className="px-4 py-2 font-mono text-xs">{e.action}</td>
              <td className="px-4 py-2 font-mono text-xs text-stone-600">{JSON.stringify(e.detail)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!entries?.length && <p className="p-4 text-sm text-stone-600">Nothing recorded yet.</p>}
    </div>
  );
}
