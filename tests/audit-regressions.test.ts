/**
 * Regression tests for the findings in docs/audit/2026-12-sample-audit.md.
 * Each test failed before the fix in
 * supabase/migrations/20261229000000_audit_fixes.sql and passes after it.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { beforeAll, describe, expect, it } from "vitest";

config({ path: ".env.local", quiet: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const run = `r${Date.now().toString(36)}`;
const client = () => createClient(url, key, { auth: { persistSession: false } });

type Actor = { supabase: SupabaseClient; id: string; email: string };

async function newUser(label: string): Promise<Actor> {
  const supabase = client();
  const email = `${label}-${run}@example.test`;
  const { data, error } = await supabase.auth.signUp({ email, password: `pw-${run}-${label}-Aa1!` });
  if (error || !data.user) throw new Error(`sign-up failed for ${label}: ${error?.message}`);
  return { supabase, id: data.user.id, email };
}

const anon = client();
const slug = `audit-${run}`;
const visitorEmail = `visitor-${run}@example.test`;
let owner: Actor, member: Actor, outsider: Actor;
let orgId: string, publicSubmission: string, memberRequest: string;

beforeAll(async () => {
  [owner, member, outsider] = await Promise.all(["owner", "member", "outsider"].map(newUser));
  const org = await owner.supabase.rpc("create_organization", { org_name: "Audit Co", org_slug: slug });
  expect(org.error).toBeNull();
  orgId = org.data.id;
  const added = await owner.supabase.rpc("add_member", {
    target_org: orgId,
    member_email: member.email,
    member_role: "member",
  });
  expect(added.error).toBeNull();

  // A visitor files a request with their email; staff then publish it.
  const submitted = await anon.rpc("submit_public_request", {
    org_slug: slug,
    request_title: "Please add dark mode",
    request_body: "It would help at night.",
    submitter_email: visitorEmail,
  });
  expect(submitted.error).toBeNull();
  publicSubmission = submitted.data;

  const mine = await member.supabase
    .from("requests")
    .insert({ org_id: orgId, author_id: member.id, title: "Approved wording" })
    .select("id")
    .single();
  expect(mine.error).toBeNull();
  memberRequest = mine.data!.id;

  for (const id of [publicSubmission, memberRequest]) {
    const published = await owner.supabase.from("requests").update({ is_public: true }).eq("id", id);
    expect(published.error).toBeNull();
  }
});

describe("F-01: a submitter's email must stay private after the request is published", () => {
  it("is not readable by a signed-out visitor", async () => {
    const leaked = JSON.stringify(await readEverythingAbout(anon));
    expect(leaked).not.toContain(visitorEmail);
  });

  it("is not readable by a signed-in user from outside the organization", async () => {
    const leaked = JSON.stringify(await readEverythingAbout(outsider.supabase));
    expect(leaked).not.toContain(visitorEmail);
  });

  it("is still readable by staff of the organization", async () => {
    const { data, error } = await member.supabase
      .from("request_contacts")
      .select("contact_email")
      .eq("request_id", publicSubmission)
      .single();
    expect(error).toBeNull();
    expect(data?.contact_email).toBe(visitorEmail);
  });

  async function readEverythingAbout(supabase: SupabaseClient) {
    const results = [];
    for (const table of ["requests", "request_contacts", "comments", "organizations", "profiles"]) {
      results.push((await supabase.from(table).select("*")).data);
    }
    results.push((await supabase.from("requests").select("*").eq("id", publicSubmission)).data);
    return results;
  }
});

describe("F-02: published text cannot be changed without staff review", () => {
  it("a member cannot edit their own request once it is on the public board", async () => {
    const { error } = await member.supabase
      .from("requests")
      .update({ title: "Changed after approval", body: "Unreviewed text" })
      .eq("id", memberRequest);
    expect(error).not.toBeNull();
    const seen = await anon.from("requests").select("title").eq("id", memberRequest).single();
    expect(seen.data?.title).toBe("Approved wording");
  });

  it("an owner can still edit a published request", async () => {
    const { error } = await owner.supabase
      .from("requests")
      .update({ body: "Reviewed by staff" })
      .eq("id", memberRequest);
    expect(error).toBeNull();
  });
});

describe("F-03: signed-out visitors only get the columns the public board needs", () => {
  it("cannot read internal identifiers from published rows", async () => {
    const authors = await anon.from("requests").select("author_id").eq("org_id", orgId);
    const creators = await anon.from("organizations").select("created_by").eq("id", orgId);
    const commenters = await anon.from("comments").select("author_id").eq("org_id", orgId);
    expect(authors.error).not.toBeNull();
    expect(creators.error).not.toBeNull();
    expect(commenters.error).not.toBeNull();
  });
});
