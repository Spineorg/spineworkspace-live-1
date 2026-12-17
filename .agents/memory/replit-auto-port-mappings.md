---
name: Replit auto port mappings
description: Avoid unexpected Replit public-port entries caused by test listeners.
---

Replit may add a public external-port mapping when a test starts a local server on an undeclared port. A fixed-port health test added a second external port and broke the repository's one-public-port validation.

**Why:** the development preview configuration must keep only its approved public port; test listeners can otherwise change `.replit` outside the intended app setup.

**How to apply:** prefer in-process app-factory tests for readiness behavior, and check the external-port count after any test that opens a listener.
