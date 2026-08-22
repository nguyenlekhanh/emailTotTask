import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { getCurrentSession } from "@/lib/auth/session";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "MailTask AI",
    template: "%s | MailTask AI",
  },
  description:
    "Turn forwarded emails into actionable tasks with AI. Forward an email, review the extracted task drafts, approve, and track them on your dashboard.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const session = await getCurrentSession();

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <SiteHeader
          user={
            session
              ? { name: session.user.name, email: session.user.email }
              : null
          }
        />
        <main className="flex flex-1 flex-col">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
