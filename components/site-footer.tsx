export function SiteFooter() {
  return (
    <footer className="border-border/60 border-t">
      <div className="text-muted-foreground mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-2 px-4 py-6 text-sm sm:flex-row sm:px-6">
        <p>© {new Date().getFullYear()} MailTask AI</p>
        <a href="/api/health" className="hover:text-foreground">
          System health
        </a>
      </div>
    </footer>
  );
}
