import Link from "next/link";
import { signOut } from "@/app/actions";
import { requireUser } from "@/lib/org";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const { user } = await requireUser();
  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-3">
          <Link href="/app" className="font-semibold">RequestDesk</Link>
          <form action={signOut} className="flex items-center gap-3 text-sm text-stone-600">
            <span>{user.email}</span>
            <button type="submit" className="underline underline-offset-2 hover:text-stone-900">
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl px-6 py-8">{children}</main>
    </div>
  );
}
