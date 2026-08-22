"use client";

import { useState } from "react";
import Link from "next/link";
import { Inbox, Menu, X } from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { buttonVariants } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type HeaderUser = { name: string; email: string } | null;

const navLinks = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#status", label: "Status" },
];

export function SiteHeader({ user }: { user: HeaderUser }) {
  const [menuOpen, setMenuOpen] = useState(false);

  const links = user
    ? [...navLinks, { href: "/dashboard", label: "Dashboard" }]
    : navLinks;

  return (
    <header className="border-border/60 bg-background/80 sticky top-0 z-50 border-b backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2"
          onClick={() => setMenuOpen(false)}
        >
          <Inbox className="size-5" aria-hidden="true" />
          <span className="text-base font-semibold">MailTask AI</span>
        </Link>

        <nav
          className="hidden items-center gap-1 sm:flex"
          aria-label="Main navigation"
        >
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2 sm:flex">
          {user ? (
            <>
              <span
                className="text-muted-foreground max-w-48 truncate text-sm"
                title={user.email}
              >
                {user.email}
              </span>
              <SignOutButton variant="ghost" />
            </>
          ) : (
            <>
              <Link
                href="/login"
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                )}
              >
                Log in
              </Link>
              <Link
                href="/register"
                className={cn(buttonVariants({ size: "sm" }))}
              >
                Sign up
              </Link>
            </>
          )}
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="sm:hidden"
          aria-expanded={menuOpen}
          aria-controls="mobile-navigation"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </Button>
      </div>

      {menuOpen && (
        <nav
          id="mobile-navigation"
          className="border-border/60 border-t sm:hidden"
          aria-label="Mobile navigation"
        >
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-2">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className={cn(
                  buttonVariants({ variant: "ghost" }),
                  "justify-start",
                )}
                onClick={() => setMenuOpen(false)}
              >
                {link.label}
              </a>
            ))}
            {user ? (
              <div className="border-border/60 flex flex-col gap-1 border-t pt-2">
                <span className="text-muted-foreground truncate px-2 py-1 text-sm">
                  {user.email}
                </span>
                <SignOutButton variant="ghost" />
              </div>
            ) : (
              <div className="border-border/60 flex flex-col gap-1 border-t pt-2">
                <Link
                  href="/login"
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "justify-start",
                  )}
                  onClick={() => setMenuOpen(false)}
                >
                  Log in
                </Link>
                <Link
                  href="/register"
                  className={cn(
                    buttonVariants({ variant: "ghost" }),
                    "justify-start",
                  )}
                  onClick={() => setMenuOpen(false)}
                >
                  Sign up
                </Link>
              </div>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}
