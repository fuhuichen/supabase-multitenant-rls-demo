import Link from "next/link";
import { createRequest } from "@/app/actions";
import { Button, Card, Field, Notice, StatusBadge, Tag, formatDate, inputClass } from "@/components/ui";
import { canWrite, requireOrg } from "@/lib/org";

export default async function RequestsPage({ params, searchParams }: PageProps<"/app/[slug]">) {
  const { slug } = await params;
  const { error } = await searchParams;
  const { supabase, org, role } = await requireOrg(slug);
  const { data: requests } = await supabase
    .from("requests")
    .select("id, title, status, is_public, author_id, created_at")
    .eq("org_id", org.id)
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-6">
      <Notice kind="error">{typeof error === "string" ? error : null}</Notice>
      {requests?.length ? (
        <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
          {requests.map((r) => (
            <li key={r.id}>
              <Link href={`/app/${slug}/requests/${r.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-stone-50">
                <span className="min-w-0 flex-1 truncate font-medium">{r.title}</span>
                {!r.author_id && <Tag>from public form</Tag>}
                {r.is_public && <Tag>published</Tag>}
                <StatusBadge status={r.status} />
                <span className="text-xs text-stone-500">{formatDate(r.created_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-stone-600">No requests yet.</p>
      )}
      {canWrite(role) ? (
        <Card>
          <h2 className="font-medium">New request</h2>
          <form action={createRequest} className="mt-4 space-y-3">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="org_id" value={org.id} />
            <Field label="Title" name="title" minLength={3} maxLength={200} required />
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-stone-700">Details</span>
              <textarea name="body" rows={4} maxLength={5000} className={inputClass} />
            </label>
            <Button type="submit">Create request</Button>
          </form>
        </Card>
      ) : (
        <p className="text-sm text-stone-500">Viewers can read requests but cannot create them.</p>
      )}
    </div>
  );
}
