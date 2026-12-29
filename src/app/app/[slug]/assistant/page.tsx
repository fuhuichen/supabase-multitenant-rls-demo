import { Button, Card, Field, Notice, Tag, formatDate, inputClass } from "@/components/ui";
import { assistantConfigured } from "@/lib/assistant/anthropic";
import { canManage, requireOrg } from "@/lib/org";
import { addDocument, deleteDocument } from "./actions";
import { Ask } from "./ask";

export default async function AssistantPage({ params, searchParams }: PageProps<"/app/[slug]/assistant">) {
  const { slug } = await params;
  const { error } = await searchParams;
  const { supabase, org, role } = await requireOrg(slug);

  // Row-level security already hides managers-only articles and other
  // people's runs from anyone who should not see them.
  const [{ data: documents }, { data: runs }] = await Promise.all([
    supabase
      .from("documents")
      .select("id, title, visibility, created_at")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("assistant_runs")
      .select("id, question, outcome, steps, tool_calls, input_tokens, output_tokens, created_at")
      .eq("org_id", org.id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  return (
    <div className="space-y-6">
      {typeof error === "string" && <Notice kind="error">{error}</Notice>}
      <Ask slug={slug} configured={assistantConfigured()} />

      <Card>
        <h2 className="text-lg font-semibold">Knowledge base</h2>
        <ul className="mt-3 divide-y divide-stone-100 text-sm">
          {documents?.map((doc) => (
            <li key={doc.id} className="flex items-center justify-between gap-3 py-2">
              <span className="flex items-center gap-2">
                {doc.title}
                {doc.visibility === "managers" && <Tag>managers only</Tag>}
              </span>
              {canManage(role) && (
                <form action={deleteDocument.bind(null, slug)}>
                  <input type="hidden" name="id" value={doc.id} />
                  <Button variant="danger">Remove</Button>
                </form>
              )}
            </li>
          ))}
        </ul>
        {!documents?.length && <p className="mt-3 text-sm text-stone-600">No articles yet.</p>}

        {canManage(role) && (
          <form action={addDocument.bind(null, slug)} className="mt-5 space-y-3 border-t border-stone-200 pt-4">
            <Field label="Title" name="title" required minLength={3} maxLength={200} />
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-stone-700">Text</span>
              <textarea name="body" required maxLength={20000} rows={5} className={inputClass} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="managers_only" /> Visible to owners and admins only
            </label>
            <Button>Add article</Button>
          </form>
        )}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">{canManage(role) ? "Assistant activity" : "Your questions"}</h2>
        <ul className="mt-3 divide-y divide-stone-100 text-sm">
          {runs?.map((run) => (
            <li key={run.id} className="py-2">
              <p>{run.question}</p>
              <p className="mt-0.5 font-mono text-xs text-stone-500">
                {formatDate(run.created_at)} · {run.outcome} · {run.steps} steps ·{" "}
                {(run.tool_calls as { name: string }[]).map((c) => c.name).join(", ") || "no tools"} ·{" "}
                {run.input_tokens + run.output_tokens} tokens
              </p>
            </li>
          ))}
        </ul>
        {!runs?.length && <p className="mt-3 text-sm text-stone-600">Nothing asked yet.</p>}
      </Card>
    </div>
  );
}
