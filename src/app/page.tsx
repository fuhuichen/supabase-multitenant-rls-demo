import Link from "next/link";

const points = [
  ["Tenant isolation in the database", "Every table is protected by row-level security. One organization cannot read another's data, whatever the application code does."],
  ["Four roles", "Owner, admin, member and viewer, enforced by policies and triggers rather than by hiding buttons."],
  ["Audit trail", "Status, visibility and membership changes are recorded by database triggers and cannot be edited from the app."],
  ["Public intake", "Each organization gets a public board and a submission form. New submissions stay private until staff publish them."],
];

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-20">
      <p className="text-sm font-medium text-stone-500">Next.js App Router · TypeScript · Supabase</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight">RequestDesk</h1>
      <p className="mt-4 text-lg text-stone-600">
        A multi-tenant request tracker. It is also a starting point for any back office that
        needs organizations, roles and a record of who changed what.
      </p>
      <div className="mt-8 flex gap-3">
        <Link href="/login" className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700">
          Sign in or create an account
        </Link>
      </div>
      <dl className="mt-14 grid gap-6 sm:grid-cols-2">
        {points.map(([title, body]) => (
          <div key={title} className="rounded-lg border border-stone-200 bg-white p-5">
            <dt className="font-medium">{title}</dt>
            <dd className="mt-1 text-sm text-stone-600">{body}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
