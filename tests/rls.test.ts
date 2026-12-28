/**
 * Access-control tests. They talk to the local Supabase API exactly the way a
 * browser would (publishable key plus a user session), with no service-role
 * key anywhere, so a passing test means the database itself refused or
 * allowed the request.
 *
 * Run `npm run db:start` first, then `npm test`.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { beforeAll, describe, expect, it } from "vitest";

config({ path: ".env.local", quiet: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const run = Date.now().toString(36);

const client = () => createClient(url, key, { auth: { persistSession: false } });

async function newUser(label: string) {
  const supabase = client();
  const email = `${label}-${run}@example.test`;
  const { data, error } = await supabase.auth.signUp({
    email,
    password: `pw-${run}-${label}-Aa1!`,
    options: { data: { full_name: label } },
  });
  if (error || !data.user) throw new Error(`sign-up failed for ${label}: ${error?.message}`);
  return { supabase, id: data.user.id, email };
}

type Actor = { supabase: SupabaseClient; id: string; email: string };

let ownerA: Actor, adminA: Actor, memberA: Actor, viewerA: Actor, ownerB: Actor, outsider: Actor;
const anon = client();
let orgA: string, orgB: string;
const slugA = `acme-${run}`;
const slugB = `globex-${run}`;
let draftA: string, publishedA: string, memberRequestA: string, requestB: string;

beforeAll(async () => {
  [ownerA, adminA, memberA, viewerA, ownerB, outsider] = await Promise.all(
    ["owner-a", "admin-a", "member-a", "viewer-a", "owner-b", "outsider"].map(newUser),
  );

  const a = await ownerA.supabase.rpc("create_organization", { org_name: "Acme", org_slug: slugA });
  const b = await ownerB.supabase.rpc("create_organization", { org_name: "Globex", org_slug: slugB });
  expect(a.error).toBeNull();
  expect(b.error).toBeNull();
  orgA = a.data.id;
  orgB = b.data.id;

  for (const [actor, role] of [[adminA, "admin"], [memberA, "member"], [viewerA, "viewer"]] as const) {
    const { error } = await ownerA.supabase.rpc("add_member", {
      target_org: orgA,
      member_email: actor.email,
      member_role: role,
    });
    expect(error).toBeNull();
  }

  const insert = async (actor: Actor, org: string, row: Record<string, unknown>) => {
    const { data, error } = await actor.supabase
      .from("requests")
      .insert({ org_id: org, author_id: actor.id, ...row })
      .select("id")
      .single();
    expect(error).toBeNull();
    return data!.id as string;
  };
  draftA = await insert(ownerA, orgA, { title: "Private draft in Acme" });
  publishedA = await insert(ownerA, orgA, { title: "Published in Acme", is_public: true });
  memberRequestA = await insert(memberA, orgA, { title: "Filed by a member" });
  requestB = await insert(ownerB, orgB, { title: "Globex secret", is_public: false });

  const comments = await ownerA.supabase.from("comments").insert([
    { request_id: publishedA, org_id: orgA, author_id: ownerA.id, body: "Public reply", is_internal: false },
    { request_id: publishedA, org_id: orgA, author_id: ownerA.id, body: "Internal note", is_internal: true },
  ]);
  expect(comments.error).toBeNull();
});

describe("tenant isolation", () => {
  it("a member of one organization cannot read another organization's requests", async () => {
    const { data } = await ownerA.supabase.from("requests").select("id").eq("org_id", orgB);
    expect(data).toEqual([]);
    const direct = await ownerA.supabase.from("requests").select("id").eq("id", requestB);
    expect(direct.data).toEqual([]);
  });

  it("cannot insert a request into another organization", async () => {
    const { error } = await ownerA.supabase
      .from("requests")
      .insert({ org_id: orgB, author_id: ownerA.id, title: "Planted by Acme" });
    expect(error).not.toBeNull();
  });

  it("cannot update or delete another organization's request", async () => {
    const upd = await ownerA.supabase.from("requests").update({ title: "hacked" }).eq("id", requestB).select("id");
    const del = await ownerA.supabase.from("requests").delete().eq("id", requestB).select("id");
    expect(upd.data ?? []).toEqual([]);
    expect(del.data ?? []).toEqual([]);
    const still = await ownerB.supabase.from("requests").select("title").eq("id", requestB).single();
    expect(still.data?.title).toBe("Globex secret");
  });

  it("cannot see another organization's members, audit log or member profiles", async () => {
    const members = await ownerA.supabase.from("memberships").select("user_id").eq("org_id", orgB);
    const audit = await ownerA.supabase.from("audit_log").select("id").eq("org_id", orgB);
    const profile = await ownerA.supabase.from("profiles").select("id").eq("id", ownerB.id);
    expect(members.data).toEqual([]);
    expect(audit.data).toEqual([]);
    expect(profile.data).toEqual([]);
  });

  it("cannot add itself to another organization", async () => {
    const direct = await outsider.supabase
      .from("memberships")
      .insert({ org_id: orgA, user_id: outsider.id, role: "owner" });
    const rpc = await outsider.supabase.rpc("add_member", {
      target_org: orgA,
      member_email: outsider.email,
      member_role: "member",
    });
    expect(direct.error).not.toBeNull();
    expect(rpc.error).not.toBeNull();
  });

  it("cannot attach a comment to a request using a different organization's id", async () => {
    const { error } = await ownerA.supabase
      .from("comments")
      .insert({ request_id: requestB, org_id: orgA, author_id: ownerA.id, body: "cross-tenant" });
    expect(error).not.toBeNull();
  });
});

describe("roles inside an organization", () => {
  it("a viewer can read but not create, edit or comment", async () => {
    const read = await viewerA.supabase.from("requests").select("id").eq("org_id", orgA);
    expect(read.data?.length).toBe(3);
    const create = await viewerA.supabase
      .from("requests")
      .insert({ org_id: orgA, author_id: viewerA.id, title: "Viewer tries to write" });
    const comment = await viewerA.supabase
      .from("comments")
      .insert({ request_id: draftA, org_id: orgA, author_id: viewerA.id, body: "nope" });
    const edit = await viewerA.supabase.from("requests").update({ title: "edited" }).eq("id", draftA).select("id");
    expect(create.error).not.toBeNull();
    expect(comment.error).not.toBeNull();
    expect(edit.data ?? []).toEqual([]);
  });

  it("a member can edit the text of their own request", async () => {
    const { data, error } = await memberA.supabase
      .from("requests")
      .update({ body: "more detail" })
      .eq("id", memberRequestA)
      .select("body");
    expect(error).toBeNull();
    expect(data?.[0]?.body).toBe("more detail");
  });

  it("a member cannot change status or publish, even on their own request", async () => {
    const status = await memberA.supabase.from("requests").update({ status: "done" }).eq("id", memberRequestA);
    const publish = await memberA.supabase.from("requests").update({ is_public: true }).eq("id", memberRequestA);
    expect(status.error).not.toBeNull();
    expect(publish.error).not.toBeNull();
  });

  it("a member cannot create a request that is already published", async () => {
    const { error } = await memberA.supabase
      .from("requests")
      .insert({ org_id: orgA, author_id: memberA.id, title: "Self-published", is_public: true });
    expect(error).not.toBeNull();
  });

  it("a member cannot edit or delete someone else's request", async () => {
    const edit = await memberA.supabase.from("requests").update({ title: "mine now" }).eq("id", draftA).select("id");
    const del = await memberA.supabase.from("requests").delete().eq("id", draftA).select("id");
    expect(edit.data ?? []).toEqual([]);
    expect(del.data ?? []).toEqual([]);
  });

  it("nobody can file a request under another user's name", async () => {
    const { error } = await memberA.supabase
      .from("requests")
      .insert({ org_id: orgA, author_id: ownerA.id, title: "Forged author" });
    expect(error).not.toBeNull();
  });

  it("a member cannot promote themselves", async () => {
    const { data } = await memberA.supabase
      .from("memberships")
      .update({ role: "owner" })
      .eq("org_id", orgA)
      .eq("user_id", memberA.id)
      .select("role");
    expect(data ?? []).toEqual([]);
    const check = await ownerA.supabase
      .from("memberships")
      .select("role")
      .eq("org_id", orgA)
      .eq("user_id", memberA.id)
      .single();
    expect(check.data?.role).toBe("member");
  });

  it("an admin can change status, and the change is written to the audit log", async () => {
    const { error } = await adminA.supabase.from("requests").update({ status: "in_progress" }).eq("id", draftA);
    expect(error).toBeNull();
    const { data } = await adminA.supabase
      .from("audit_log")
      .select("action, actor_id, detail")
      .eq("entity_id", draftA)
      .eq("action", "request.status_changed");
    expect(data?.length).toBe(1);
    expect(data?.[0].actor_id).toBe(adminA.id);
    expect(data?.[0].detail).toEqual({ from: "open", to: "in_progress" });
  });

  it("an admin cannot grant, demote or remove an owner", async () => {
    const grant = await adminA.supabase
      .from("memberships")
      .update({ role: "owner" })
      .eq("org_id", orgA)
      .eq("user_id", adminA.id)
      .select("role");
    const demote = await adminA.supabase
      .from("memberships")
      .update({ role: "viewer" })
      .eq("org_id", orgA)
      .eq("user_id", ownerA.id)
      .select("role");
    const remove = await adminA.supabase
      .from("memberships")
      .delete()
      .eq("org_id", orgA)
      .eq("user_id", ownerA.id)
      .select("role");
    expect(grant.error ?? grant.data).not.toEqual([{ role: "owner" }]);
    expect(grant.data ?? []).toEqual([]);
    expect(demote.data ?? []).toEqual([]);
    expect(remove.data ?? []).toEqual([]);
  });

  it("the last owner cannot leave or demote themselves", async () => {
    const leave = await ownerA.supabase.from("memberships").delete().eq("org_id", orgA).eq("user_id", ownerA.id);
    const demote = await ownerA.supabase
      .from("memberships")
      .update({ role: "admin" })
      .eq("org_id", orgA)
      .eq("user_id", ownerA.id);
    expect(leave.error).not.toBeNull();
    expect(demote.error).not.toBeNull();
  });

  it("members and viewers cannot read the audit log, and nobody can write to it", async () => {
    const asMember = await memberA.supabase.from("audit_log").select("id").eq("org_id", orgA);
    const asViewer = await viewerA.supabase.from("audit_log").select("id").eq("org_id", orgA);
    expect(asMember.data).toEqual([]);
    expect(asViewer.data).toEqual([]);
    const forge = await ownerA.supabase
      .from("audit_log")
      .insert({ org_id: orgA, action: "forged", entity: "request" });
    const wipe = await ownerA.supabase.from("audit_log").delete().eq("org_id", orgA).select("id");
    expect(forge.error).not.toBeNull();
    expect(wipe.error ?? wipe.data).not.toBeNull();
    expect(wipe.data ?? []).toEqual([]);
    const still = await ownerA.supabase.from("audit_log").select("id").eq("org_id", orgA);
    expect(still.data!.length).toBeGreaterThan(0);
  });

  it("only an owner can delete the organization", async () => {
    const { data } = await adminA.supabase.from("organizations").delete().eq("id", orgA).select("id");
    expect(data ?? []).toEqual([]);
  });
});

describe("public board (signed-out visitor)", () => {
  it("sees published requests only", async () => {
    const { data } = await anon.from("requests").select("id").eq("org_id", orgA);
    expect(data?.map((r) => r.id)).toEqual([publishedA]);
  });

  it("never sees internal comments", async () => {
    const { data } = await anon.from("comments").select("body").eq("request_id", publishedA);
    expect(data?.map((c) => c.body)).toEqual(["Public reply"]);
  });

  it("cannot read members, profiles or the audit log", async () => {
    for (const table of ["memberships", "profiles", "audit_log"]) {
      const { data, error } = await anon.from(table).select("*");
      expect(error !== null || data?.length === 0).toBe(true);
    }
  });

  it("cannot write to tables directly", async () => {
    const { error } = await anon.from("requests").insert({ org_id: orgA, title: "Direct anonymous insert" });
    expect(error).not.toBeNull();
  });

  it("can submit through the form, and the submission stays unpublished", async () => {
    const { data: id, error } = await anon.rpc("submit_public_request", {
      org_slug: slugA,
      request_title: "Sent from the public form",
      request_body: "Hello",
      submitter_email: "visitor@example.test",
    });
    expect(error).toBeNull();
    const asAnon = await anon.from("requests").select("id").eq("id", id);
    expect(asAnon.data).toEqual([]);
    const asStaff = await memberA.supabase
      .from("requests")
      .select("is_public, status, request_contacts (contact_email)")
      .eq("id", id)
      .single();
    expect(asStaff.data).toEqual({
      is_public: false,
      status: "open",
      request_contacts: { contact_email: "visitor@example.test" },
    });
  });

  it("loses access to everything when the organization turns its board off", async () => {
    const off = await ownerA.supabase.from("organizations").update({ public_board: false }).eq("id", orgA);
    expect(off.error).toBeNull();
    const requests = await anon.from("requests").select("id").eq("org_id", orgA);
    const org = await anon.from("organizations").select("id").eq("id", orgA);
    const submit = await anon.rpc("submit_public_request", {
      org_slug: slugA,
      request_title: "Should be refused",
      request_body: "",
    });
    expect(requests.data).toEqual([]);
    expect(org.data).toEqual([]);
    expect(submit.error).not.toBeNull();
    await ownerA.supabase.from("organizations").update({ public_board: true }).eq("id", orgA);
  });
});
