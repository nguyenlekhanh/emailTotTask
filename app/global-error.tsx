"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import "./globals.css";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[mailtask] Critical application error:", error);
  }, [error]);

  return (
    <html lang="en">
      <body className="bg-background text-foreground flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-2xl font-semibold">Application error</h1>
        <p className="text-muted-foreground">
          A critical error occurred. Please try reloading the page.
        </p>
        <Button onClick={reset}>Try again</Button>
      </body>
    </html>
  );
}
