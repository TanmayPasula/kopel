"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

const TABS = [
  { href: "/runs", label: "Runs" },
  { href: "/new", label: "New run" },
  { href: "/usage", label: "Usage" },
];

function Tabs({ path }: { path: string }) {
  return (
    <nav className="tabs" aria-label="Sections">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} className={path.startsWith(t.href) ? "on" : ""}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

function Live() {
  return <Tabs path={usePathname()} />;
}

/** Active tab comes from the URL, which streams in; the plain row shows until then. */
export function NavTabs() {
  return (
    <Suspense fallback={<Tabs path="" />}>
      <Live />
    </Suspense>
  );
}
