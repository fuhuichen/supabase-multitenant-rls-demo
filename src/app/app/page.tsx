import Link from "next/link";
import { createOrganization } from "@/app/actions";
import { Button, Card, Field, Notice, Tag } from "@/components/ui";
import { requireUser } from "@/lib/org";

export default async function OrganizationsPage({ searchParams }: PageProps<"/app">) {
  const { error } = await searchParams;
  const { supabase, user } = await requireUser();
  const { data: memberships } = await supabase
    .from("memberships")
    .select("role, organizations (name, slug)")
    .eq("user_id", user.id)
    .order("created_at");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Your organizations</h1>
      <Notice kind="error">{typeof error === "string" ? error : null}</Notice>
      {memberships?.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {memberships.map((m) => {
            const org = m.organizations as unknown as { name: string; slug: string };
            return (
              <li key={org.slug}>
                <Link
                  href={`/app/${org.slug}`}
                  className="flex items-center justify-between rounded-lg border border-stone-200 bg-white p-4 hover:border-stone-400"
                >
                  <span className="font-medium">{org.name}</span>
                  <Tag>{m.role}</Tag>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-stone-600">
          You are not in an organization yet. Create one below, or ask an owner to add you by email.
        </p>
      )}
      <Card>
        <h2 className="font-medium">Create an organization</h2>
        <form action={createOrganization} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="Name" name="name" minLength={2} maxLength={80} required />
          <Field
            label="URL name"
            name="slug"
            placeholder="acme-support"
            pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]"
            title="3 to 40 lowercase letters, digits or hyphens"
            required
          />
          <Button type="submit">Create</Button>
        </form>
      </Card>
    </div>
  );
}
