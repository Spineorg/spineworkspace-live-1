# @spineworkspace/operator-auth

Operator authority for `apps/admin`, including its read-only Monitor section (ADR-2026-11-26-04 decision 5;
Monitor became a section of Admin under ADR-2026-11-26-05). It verifies operator credentials, resolves operator identity, roles and scopes,
reads tenant support-access grants, and holds the operator database pool.

Server-only and private: it is never published. Import a module by path, for example
`@spineworkspace/operator-auth/server-session`. Customer applications use One Auth through the Gateway, never this
package.
