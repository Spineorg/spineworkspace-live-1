import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Frontend Beacon Pairing — Spine Docs",
  description:
    "Five-stage handshake a frontend follows to pair with the Spine Intelligence Platform. Discovery grants no access.",
};

const STEPS = [
  {
    n: "1",
    name: "Frontend discovery",
    detail: "GET /api/v1/platform. No credential. This call grants no access.",
  },
  {
    n: "2",
    name: "Public Platform ACK",
    detail: "GET /api/v1/platform/endpoints. No credential. This call grants no access.",
  },
  {
    n: "3",
    name: "One Auth sign-in",
    detail:
      "The served handoff is the HttpOnly iw_session cookie. The browser never reads it. A host-token handoff has no production issuer. OAuth PKCE for a workbench audience is proposed and is not served.",
  },
  {
    n: "4",
    name: "One Access resolution",
    detail: "A bearer credential is required. GET /api/v1/workbench/actor is the required read.",
  },
  {
    n: "5",
    name: "Authorized connection manifest",
    detail:
      "The frontend server composes the manifest from published operations. The field list stays in connection-manifest.schema.json.",
  },
] as const;

export default function FrontendBeaconPairingPage() {
  return (
    <article className="mx-auto max-w-3xl px-6 py-10 text-slate-700">
      <p className="text-[13px] text-slate-400">Developer Guides / Frontend Beacon Pairing</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#0B1B3A]">Frontend Beacon Pairing</h1>
      <p className="mt-3 text-base text-slate-600">
        Pair a frontend with a workspace through the five stages in pairing profile{" "}
        <span className="font-mono text-[13px]">spineworkspace-frontend-pairing.v1</span> version 1.1.0.
        The result is a connection manifest. Discovery grants no access.
      </p>
      <p className="mt-3 text-[13px] text-slate-500">
        Live discovery is{" "}
        <span className="font-mono">GET https://gateway.spineworkspace.com/api/v1/platform</span>.
        Confirm the current contract there. This page does not pin a historical commit as still current.
      </p>

      <h2 className="mb-3 mt-9 text-xl font-semibold text-[#0B1B3A]">The five-stage handshake</h2>
      <ol className="grid gap-2 sm:grid-cols-5">
        {STEPS.map((step) => (
          <li
            key={step.n}
            className={`rounded-md border p-2.5 text-[13px] ${step.n === "5" ? "border-sky-200 bg-sky-50" : "border-slate-200"}`}
          >
            <span className="font-semibold text-[#1D4ED8]">{step.n}</span>
            <p className="mt-0.5 font-medium text-[#0B1B3A]">{step.name}</p>
          </li>
        ))}
      </ol>

      <h2 className="mb-3 mt-9 text-xl font-semibold text-[#0B1B3A]">What each stage does</h2>
      <ul className="space-y-3">
        {STEPS.map((step) => (
          <li key={step.name} className="rounded-lg border border-slate-200 p-4">
            <p className="font-medium text-[#0B1B3A]">
              {step.n}. {step.name}
            </p>
            <p className="mt-1 text-[14px]">{step.detail}</p>
          </li>
        ))}
      </ul>

      <p className="mt-8 text-[13px] text-slate-500">
        Signing in to an AI host is not a Spine session. External MCP hosts follow their own authorization
        contract. They are not forced through this frontend handshake.
      </p>
      <p className="mt-4">
        <a
          href="https://platform.spineworkspace.com"
          className="inline-flex h-9 items-center rounded-md bg-[#1D4ED8] px-3 text-[13px] font-medium text-white"
        >
          Open Console
        </a>
      </p>
    </article>
  );
}
