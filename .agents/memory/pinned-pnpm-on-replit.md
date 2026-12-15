---
name: Pinned pnpm on Replit
description: Reliable way to run the repository's declared toolchain in Replit.
---

The global Nix-provided pnpm 10 may try to download the package-manager version declared by the repository and loop instead of running the requested command. Run development, build, and test commands through `npx --yes --package=node@22 --package=pnpm@9.15.9 -c '<command>'`.

**Why:** the repository requires Node 22 and pnpm 9.15.9, while the global environment can expose a newer pnpm that does not honor that pin directly.

**How to apply:** use the pinned wrapper for package-manager commands in Replit; do not change the repository's declared toolchain to match the global binary.
