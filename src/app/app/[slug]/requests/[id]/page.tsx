import Link from "next/link";
import { notFound } from "next/navigation";
import { addComment, deleteRequest, updateRequest } from "@/app/actions";
import { Button, Card, Notice, StatusBadge, Tag, formatDate, inputClass } from "@/components/ui";
import { STATUSES, canManage, canWrite, requireOrg } from "@/lib/org";

export default async function RequestPage({
  params,
  searchParams,
}: PageProps<"/app/[slug]/requests/[id]">) {
  const { slug, id } = await params;
  const { error } = await searchParams;
  const { supabase, org, role } = await requireOrg(slug);

  const { data: request } = await supabase
    .from("requests")
    .select("id, title, body, status, is_public, author_id, created_at")
    .eq("id", id)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!request) notFound();

  const [{ data: comments }, { data: people }, { data: contact }] = await Promise.all([
    supabase
      .from("comments")
      .select("id, body, is_internal, author_id, created_at")
      .eq("request_id", id)
      .order("created_at"),
    supabase.from("profiles").select("id, full_name, email"),
    // Kept in its own members-only table so publishing a request never exposes it.
    supabase.from("request_contacts").select("contact_email").eq("request_id", id).maybeSingle(),
  ]);
  const nameOf = (userId: string | null) => {
    const person = people?.find((p) => p.id === userId);
    return person ? person.full_name || person.email : "Public form";
  };

  return (
    <div className="space-y-6">
      <Link href={`/app/${slug}`} className="text-sm text-stone-600 underline underline-offset-2">
        Back to requests
      </Link>
      <Notice kind="error">{typeof error === "string" ? error : null}</Notice>
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex-1 text-xl font-semibold">{request.title}</h2>
          {request.is_public && <Tag>published</Tag>}
          <StatusBadge status={request.status} />
        </div>
        <p className="mt-1 text-xs text-stone-500">
          {nameOf(request.author_id)}
          {contact ? ` (${contact.contact_email})` : ""} · {formatDate(request.created_at)}
        </p>
        {request.body && <p className="mt-4 whitespace-pre-wrap text-sm">{request.body}</p>}
      </Card>

      {canManage(role) && (
        <Card>
          <h3 className="font-medium">Manage</h3>
          <form action={updateRequest} className="mt-3 flex flex-wrap items-center gap-4 text-sm">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={request.id} />
            <label className="flex items-center gap-2">
              Status
              <select name="status" defaultValue={request.status} className={`${inputClass} w-auto`}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s.replace("_", " ")}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="is_public" defaultChecked={request.is_public} />
              Show on public board
            </label>
            <Button type="submit">Save</Button>
          </form>
          <form action={deleteRequest} className="mt-4 border-t border-stone-200 pt-4">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={request.id} />
            <Button type="submit" variant="danger">Delete request</Button>
          </form>
        </Card>
      )}

      <section className="space-y-3">
        <h3 className="font-medium">Comments</h3>
        {comments?.length ? (
          <ul className="space-y-3">
            {comments.map((c) => (
              <li
                key={c.id}
                className={`rounded-lg border p-4 text-sm ${c.is_internal ? "border-amber-200 bg-amber-50" : "border-stone-200 bg-white"}`}
              >
                <p className="mb-1 flex items-center gap-2 text-xs text-stone-500">
                  {nameOf(c.author_id)} · {formatDate(c.created_at)}
                  {c.is_internal && <Tag>internal</Tag>}
                </p>
                <p className="whitespace-pre-wrap">{c.body}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-stone-600">No comments yet.</p>
        )}
        {canWrite(role) && (
          <form action={addComment} className="space-y-3">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="org_id" value={org.id} />
            <input type="hidden" name="request_id" value={request.id} />
            <textarea name="body" rows={3} maxLength={5000} required aria-label="Comment" className={inputClass} />
            <div className="flex items-center gap-4 text-sm">
              <Button type="submit">Add comment</Button>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="is_internal" />
                Internal note (never shown on the public board)
              </label>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
