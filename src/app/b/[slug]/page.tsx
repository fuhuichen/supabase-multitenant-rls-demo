import { notFound } from "next/navigation";
import { submitPublicRequest } from "@/app/actions";
import { Button, Card, Field, Notice, StatusBadge, formatDate, inputClass } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

// Public page. A signed-out visitor reaches the database as the "anon" role,
// so the policies only return published requests and non-internal comments.
export default async function PublicBoard({ params, searchParams }: PageProps<"/b/[slug]">) {
  const { slug } = await params;
  const { error, sent } = await searchParams;
  const supabase = await createClient();
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name")
    .eq("slug", slug)
    .eq("public_board", true)
    .maybeSingle();
  if (!org) notFound();

  const { data: requests } = await supabase
    .from("requests")
    .select("id, title, body, status, created_at, comments (id, body, created_at, is_internal)")
    .eq("org_id", org.id)
    .eq("is_public", true)
    .eq("comments.is_internal", false)
    .order("created_at", { ascending: false });

  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-6 py-12">
      <h1 className="text-2xl font-semibold">{org.name}: requests</h1>
      <Notice kind="error">{typeof error === "string" ? error : null}</Notice>
      <Notice kind="ok">{sent ? "Thanks. Your request was received and will appear here once it is reviewed." : null}</Notice>
      {requests?.length ? (
        <ul className="space-y-3">
          {requests.map((r) => (
            <li key={r.id} className="rounded-lg border border-stone-200 bg-white p-4">
              <div className="flex items-center gap-3">
                <h2 className="flex-1 font-medium">{r.title}</h2>
                <StatusBadge status={r.status} />
              </div>
              <p className="text-xs text-stone-500">{formatDate(r.created_at)}</p>
              {r.body && <p className="mt-2 whitespace-pre-wrap text-sm">{r.body}</p>}
              {r.comments.map((c) => (
                <p key={c.id} className="mt-3 border-l-2 border-stone-300 pl-3 text-sm text-stone-700">
                  {c.body}
                </p>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-stone-600">Nothing has been published yet.</p>
      )}
      <Card>
        <h2 className="font-medium">Send a request</h2>
        <form action={submitPublicRequest} className="mt-4 space-y-3">
          <input type="hidden" name="slug" value={slug} />
          <Field label="Title" name="title" minLength={3} maxLength={200} required />
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-stone-700">Details</span>
            <textarea name="body" rows={4} maxLength={5000} className={inputClass} />
          </label>
          <Field label="Email (optional, only staff can see it)" name="email" type="email" />
          <Button type="submit">Send</Button>
        </form>
      </Card>
    </main>
  );
}
