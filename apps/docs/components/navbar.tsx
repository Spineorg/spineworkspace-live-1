"use client";

import Link from "next/link";
import { Github, Sparkles } from "lucide-react";

export default function Navbar() {
  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/40 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-bold text-foreground">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground font-mono text-xs">
              IW
            </span>
            <span>SpineWorkspace Docs</span>
          </Link>
          <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-muted-foreground">
            <Link href="/docs" className="hover:text-foreground transition-colors">
              Documentation
            </Link>
            <Link href="/resources/api" className="hover:text-foreground transition-colors">
              API Reference
            </Link>
            <Link href="/resources/changelog" className="hover:text-foreground transition-colors">
              Changelog
            </Link>
            <Link href="/resources/community" className="hover:text-foreground transition-colors">
              Community
            </Link>
          </nav>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="https://github.com/spineworkspace"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <Github className="size-3.5" />
            GitHub
          </Link>
          <Link
            href="https://spineworkspace.com"
            className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 transition-opacity"
          >
            <Sparkles className="size-3.5" />
            Launch App
          </Link>
        </div>
      </div>
    </header>
  );
}
