import Link from "next/link";
import { Tag } from "@/components/ui";
import { canManage, requireOrg } from "@/lib/org";

export default async function OrgLayout({ children, params }: LayoutProps<"/app/[slug]">) {
  const { slug } = await params;
  const { org, role } = await requireOrg(slug);
  const links = [
    [`/app/${slug}`, "Requests"],
    [`/app/${slug}/members`, "Members"],
    [`/app/${slug}/assistant`, "Assistant"],
    ...(canManage(role) ? [[`/app/${slug}/audit`, "Audit log"]] : []),
    ...(org.public_board ? [[`/b/${slug}`, "Public board"]] : []),
  ];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{org.name}</h1>
        <Tag>your role: {role}</Tag>
      </div>
      <nav className="mt-4 flex gap-5 border-b border-stone-200 text-sm">
        {links.map(([href, label]) => (
          <Link key={href} href={href} className="pb-2 text-stone-600 hover:text-stone-900">
            {label}
          </Link>
        ))}
      </nav>
      <div className="mt-6">{children}</div>
    </div>
  );
}
