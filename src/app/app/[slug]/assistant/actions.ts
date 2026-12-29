"use server";

import { revalidatePath } from "next/cache";
import { assistantConfigured, claude } from "@/lib/assistant/anthropic";
import { runAssistant } from "@/lib/assistant/run";
import { applyProposal, type Proposal } from "@/lib/assistant/tools";
import { fail, requireOrg } from "@/lib/org";

// As everywhere else in this app, no action checks roles in TypeScript. The
// organization comes from the URL through requireOrg (which 404s for
// non-members), and every query runs as the signed-in user.

export type AssistantState = {
  question?: string;
  answer?: string;
  proposals?: Proposal[];
  notice?: { kind: "ok" | "error"; text: string };
};

export async function askAssistant(slug: string, _prev: AssistantState, form: FormData): Promise<AssistantState> {
  const { supabase, user, org } = await requireOrg(slug);
  const question = String(form.get("question") ?? "").trim();
  if (!question) return { notice: { kind: "error", text: "Type a question first." } };
  if (!assistantConfigured()) {
    return { question, notice: { kind: "error", text: "The assistant is not configured on this server." } };
  }
  const result = await runAssistant({
    model: claude(),
    ctx: { supabase, orgId: org.id, userId: user.id },
    question,
  });
  return { question, answer: result.answer, proposals: result.proposals };
}

export async function confirmProposal(slug: string, _prev: AssistantState, form: FormData): Promise<AssistantState> {
  const { supabase, user, org } = await requireOrg(slug);
  // The proposal has been to the browser and back, so it is untrusted input:
  // applyProposal validates it again and the database checks the user's role.
  let proposal: { tool: string; input: unknown };
  try {
    proposal = JSON.parse(String(form.get("proposal") ?? ""));
  } catch {
    return { notice: { kind: "error", text: "That proposal is not valid." } };
  }
  const outcome = await applyProposal({ supabase, orgId: org.id, userId: user.id }, proposal);
  if (outcome.ok) revalidatePath(`/app/${slug}`);
  return { notice: { kind: outcome.ok ? "ok" : "error", text: outcome.message } };
}

export async function addDocument(slug: string, form: FormData) {
  const { supabase, user, org } = await requireOrg(slug);
  const path = `/app/${slug}/assistant`;
  const { error } = await supabase.from("documents").insert({
    org_id: org.id,
    created_by: user.id,
    title: String(form.get("title") ?? "").trim(),
    body: String(form.get("body") ?? "").trim(),
    visibility: form.get("managers_only") ? "managers" : "members",
  });
  if (error) fail(path, error.message);
  revalidatePath(path);
}

export async function deleteDocument(slug: string, form: FormData) {
  const { supabase, org } = await requireOrg(slug);
  const path = `/app/${slug}/assistant`;
  const { data, error } = await supabase
    .from("documents")
    .delete()
    .eq("org_id", org.id)
    .eq("id", String(form.get("id") ?? ""))
    .select("id");
  if (error || !data?.length) fail(path, "Your role does not allow removing articles.");
  revalidatePath(path);
}
