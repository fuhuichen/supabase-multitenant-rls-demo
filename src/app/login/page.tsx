import { redirect } from "next/navigation";
import { signIn, signUp } from "@/app/actions";
import { Button, Card, Field, Notice } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/app");

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-16">
      <h1 className="text-2xl font-semibold">RequestDesk</h1>
      <div className="mt-4">
        <Notice kind="error">{typeof error === "string" ? error : null}</Notice>
      </div>
      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <Card>
          <h2 className="font-medium">Sign in</h2>
          <form action={signIn} className="mt-4 space-y-3">
            <Field label="Email" name="email" type="email" autoComplete="email" required />
            <Field label="Password" name="password" type="password" autoComplete="current-password" required />
            <Button type="submit">Sign in</Button>
          </form>
        </Card>
        <Card>
          <h2 className="font-medium">Create an account</h2>
          <form action={signUp} className="mt-4 space-y-3">
            <Field label="Name" name="full_name" autoComplete="name" required />
            <Field label="Email" name="email" type="email" autoComplete="email" required />
            <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={10} required />
            <Button type="submit" variant="ghost">Create account</Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
