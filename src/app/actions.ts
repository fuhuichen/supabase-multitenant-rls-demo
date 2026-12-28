"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fail, ROLES, STATUSES, type Role } from "@/lib/org";

// Every action runs as the signed-in user. None of them checks roles in
// TypeScript: if the caller is not allowed, the database refuses and the
// error is shown to the user.

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export async function signIn(form: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: text(form, "email"),
    password: String(form.get("password") ?? ""),
  });
  if (error) fail("/login", error.message);
  redirect("/app");
}

export async function signUp(form: FormData) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: text(form, "email"),
    password: String(form.get("password") ?? ""),
    options: { data: { full_name: text(form, "full_name") } },
  });
  if (error) fail("/login", error.message);
  if (!data.session) fail("/login", "Check your inbox to confirm your email, then sign in.");
  redirect("/app");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export async function createOrganization(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug").toLowerCase();
  const { error } = await supabase.rpc("create_organization", {
    org_name: text(form, "name"),
    org_slug: slug,
  });
  if (error) {
    fail("/app", error.code === "23505" ? "That URL name is already taken." : error.message);
  }
  redirect(`/app/${slug}`);
}

export async function createRequest(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase.from("requests").insert({
    org_id: text(form, "org_id"),
    author_id: user?.id,
    title: text(form, "title"),
    body: text(form, "body"),
  });
  if (error) fail(`/app/${slug}`, error.message);
  revalidatePath(`/app/${slug}`);
}

export async function updateRequest(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const id = text(form, "id");
  const status = text(form, "status");
  if (!STATUSES.includes(status as (typeof STATUSES)[number])) {
    fail(`/app/${slug}/requests/${id}`, "Unknown status.");
  }
  const { data, error } = await supabase
    .from("requests")
    .update({ status, is_public: form.get("is_public") === "on" })
    .eq("id", id)
    .select("id");
  if (error) fail(`/app/${slug}/requests/${id}`, error.message);
  if (!data?.length) fail(`/app/${slug}/requests/${id}`, "You are not allowed to change this request.");
  revalidatePath(`/app/${slug}`, "layout");
}

export async function deleteRequest(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const id = text(form, "id");
  const { data, error } = await supabase.from("requests").delete().eq("id", id).select("id");
  if (error) fail(`/app/${slug}/requests/${id}`, error.message);
  if (!data?.length) fail(`/app/${slug}/requests/${id}`, "You are not allowed to delete this request.");
  redirect(`/app/${slug}`);
}

export async function addComment(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const requestId = text(form, "request_id");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase.from("comments").insert({
    request_id: requestId,
    org_id: text(form, "org_id"),
    author_id: user?.id,
    body: text(form, "body"),
    is_internal: form.get("is_internal") === "on",
  });
  if (error) fail(`/app/${slug}/requests/${requestId}`, error.message);
  revalidatePath(`/app/${slug}/requests/${requestId}`);
}

export async function addMember(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const role = text(form, "role") as Role;
  if (!ROLES.includes(role)) fail(`/app/${slug}/members`, "Unknown role.");
  const { error } = await supabase.rpc("add_member", {
    target_org: text(form, "org_id"),
    member_email: text(form, "email"),
    member_role: role,
  });
  if (error) {
    fail(
      `/app/${slug}/members`,
      error.code === "23505" ? "That person is already a member." : error.message,
    );
  }
  revalidatePath(`/app/${slug}/members`);
}

export async function changeRole(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const role = text(form, "role") as Role;
  if (!ROLES.includes(role)) fail(`/app/${slug}/members`, "Unknown role.");
  const { data, error } = await supabase
    .from("memberships")
    .update({ role })
    .eq("org_id", text(form, "org_id"))
    .eq("user_id", text(form, "user_id"))
    .select("user_id");
  if (error) fail(`/app/${slug}/members`, error.message);
  if (!data?.length) fail(`/app/${slug}/members`, "You are not allowed to change this member.");
  revalidatePath(`/app/${slug}/members`);
}

export async function removeMember(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const { data, error } = await supabase
    .from("memberships")
    .delete()
    .eq("org_id", text(form, "org_id"))
    .eq("user_id", text(form, "user_id"))
    .select("user_id");
  if (error) fail(`/app/${slug}/members`, error.message);
  if (!data?.length) fail(`/app/${slug}/members`, "You are not allowed to remove this member.");
  revalidatePath(`/app/${slug}/members`);
}

export async function submitPublicRequest(form: FormData) {
  const supabase = await createClient();
  const slug = text(form, "slug");
  const { error } = await supabase.rpc("submit_public_request", {
    org_slug: slug,
    request_title: text(form, "title"),
    request_body: text(form, "body"),
    submitter_email: text(form, "email") || null,
  });
  if (error) fail(`/b/${slug}`, error.message);
  redirect(`/b/${slug}?sent=1`);
}
