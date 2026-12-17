import { describe, expect, it, vi } from "vitest";

import type {
  ActiveContextBundle,
  ContextScope,
  EvidenceBoundOutput,
  EvidenceItem,
  FreshnessSource,
} from "@spineworkspace/context-contracts";
import type {
  Entity360FormationInput,
  EntityContext,
  LiveEntity,
  ResolvedRelatedEntity,
} from "@spineworkspace/types";

import {
  ContextFetchError,
  createContextFetchService,
  type ContextFetchPorts,
  type ContextReadSnapshot,
} from "./context-plan.js";
import type { AuthorizedContextFetchRequest, TrustedContextIdentity } from "./request-validator.js";

const NOW = "2026-08-09T10:00:00.000Z";
const EXPIRES_AT = "2026-08-09T10:15:00.000Z";

const identity: TrustedContextIdentity = {
  tenantId: "tenant-a",
  principalId: "principal-1",
  sessionId: "session-1",
  roles: ["member"],
  permissions: ["context:read", "evidence:read"],
};

const request: AuthorizedContextFetchRequest = {
  tenantId: "tenant-a",
  projection: { projectionId: "sales", viewId: "accounts" },
  selection: { entityId: "account-1", entityType: "account" },
  requestedScopes: ["entity", "relationships", "evidence", "entity360", "ai_output"],
  relationshipDepth: 2,
  returnState: {
    route: "/accounts",
    projectionId: "sales",
    selectionId: "account-1",
    scrollOffset: 240,
  },
};

function anchor(overrides: Partial<LiveEntity> = {}): LiveEntity {
  return {
    canonicalId: "account-1",
    canonicalType: "account",
    lifecycleState: "active",
    externalIdentities: [{ source: "crm", externalId: "crm-account-1" }],
    provenance: [{ sourceRef: "crm:account-1", observedAt: NOW }],
    freshness: 1,
    evidence: [{ sourceRef: "evidence-1", observedAt: NOW, summary: "Observed account" }],
    knownRelationships: [],
    unresolvedLinks: [],
    uncertainties: [],
    ...overrides,
  };
}

function related(index: number): ResolvedRelatedEntity {
  return {
    ...anchor({
      canonicalId: `contact-${index}`,
      canonicalType: "person",
      externalIdentities: [{ source: "crm", externalId: `crm-contact-${index}` }],
      provenance: [{ sourceRef: `crm:contact-${index}`, observedAt: NOW }],
      evidence: [{ sourceRef: `evidence-${index + 1}`, observedAt: NOW }],
    }),
    relationship: {
      relationshipType: "has_contact",
      relationshipGroup: "people",
      relationshipClass: "commercial",
    },
  };
}

function formationInput(
  relatedEntities: ResolvedRelatedEntity[],
  overrides: Partial<Entity360FormationInput> = {}
): Entity360FormationInput {
  return {
    anchor: anchor(),
    resolvedRelatedEntities: relatedEntities,
    coverage: relatedEntities.length >= 2 ? 1 : 0.4,
    freshness: 1,
    confidence: 0.95,
    evaluatedAt: NOW,
    policy: {
      version: "formation-v1",
      minimumResolvedRelatedEntities: 2,
      minimumEvidenceCount: 1,
      minimumCoverage: 0.8,
      minimumFreshness: 0.8,
      minimumConfidence: 0.8,
    },
    ...overrides,
  };
}

const evidence: EvidenceItem[] = [
  {
    evidenceId: "evidence-1",
    sourceRef: "crm:account-1",
    observedAt: NOW,
    freshness: "live",
    authority: "system_of_record",
    summary: "Observed account",
    redacted: false,
  },
];

const aiOutputs: EvidenceBoundOutput[] = [
  {
    outputId: "output-grounded",
    content: "Renewal timing is supported by the CRM observation.",
    evidenceIds: ["evidence-1"],
    uncertainty: [],
  },
];

const freshnessSources: FreshnessSource[] = [
  {
    sourceRef: "crm:account-1",
    observedAt: NOW,
    status: "live",
  },
];

function snapshot(overrides: Partial<ContextReadSnapshot> = {}): ContextReadSnapshot {
  return {
    selectionFields: { name: "Account One", secret: "must-redact" },
    entityInput: formationInput([]),
    knowledge: { items: [], completeness: "partial", missingSources: [] },
    memory: { session: [], user: [], work: [], entity: [], organization: [] },
    evidence: { items: evidence, aiOutputs },
    capabilities: [],
    freshnessSources,
    uncertainties: [],
    ...overrides,
  };
}

function ports(
  readSnapshot: ContextReadSnapshot = snapshot(),
  overrides: Partial<ContextFetchPorts> = {}
): ContextFetchPorts {
  return {
    authorize: vi.fn(async () => ({
      policyId: "policy-1",
      version: "1",
      evaluatedAt: NOW,
      maximumRelationshipDepth: 2,
      redactedFields: ["secret"],
      allowDegradedEntity360: false,
      allowedScopes: [...request.requestedScopes],
    })),
    read: vi.fn(async () => readSnapshot),
    readLastFormedEntity360: vi.fn(async () => null),
    persist: vi.fn(async (_bundle: ActiveContextBundle) => undefined),
    now: () => new Date(NOW),
    newContextId: () => "context-1",
    expiresAt: () => EXPIRES_AT,
    readConfigPin: () => ({ configSha: null, configAuthority: "unknown" as const }),
    ...overrides,
  };
}

async function expectContextError(
  promise: Promise<unknown>,
  code: string
): Promise<ContextFetchError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ContextFetchError);
    expect((error as ContextFetchError).code).toBe(code);
    return error as ContextFetchError;
  }
  throw new Error(`Expected ${code}`);
}

describe("bounded context fetch", () => {
  it("rejects a tenant in the request body that differs from trusted Gateway identity", async () => {
    const service = createContextFetchService(ports());

    const error = await expectContextError(
      service.fetch(identity, { ...request, tenantId: "tenant-b" }),
      "TENANT_MISMATCH"
    );

    expect(error.status).toBe(403);
  });

  it("rejects direct store, SQL, cache, vector, and provider access instructions", async () => {
    const service = createContextFetchService(ports());
    const hostileRequest = {
      ...request,
      store: { binding: "DB", sql: "SELECT * FROM entity_spine" },
      provider: { name: "crm", token: "browser-token" },
    } as AuthorizedContextFetchRequest;

    const error = await expectContextError(
      service.fetch(identity, hostileRequest),
      "DIRECT_STORE_ACCESS_REJECTED"
    );

    expect(error.status).toBe(400);
  });

  it("stamps first-class assembly intent onto every bundle", async () => {
    const service = createContextFetchService(ports());

    const bundle = await service.fetch(identity, {
      ...request,
      purpose: "workbench_view",
      workId: "work-renewal-1",
      intendedCapability: "crm.account.update",
      temporalScope: { lookbackDays: 14 },
    });

    expect(bundle.assemblyIntent).toEqual({
      purpose: "workbench_view",
      workId: "work-renewal-1",
      intendedCapability: "crm.account.update",
      temporalScope: { lookbackDays: 14 },
    });
  });

  it("defaults assembly purpose when the caller omitted it", async () => {
    const service = createContextFetchService(ports());
    const bundle = await service.fetch(identity, request);
    expect(bundle.assemblyIntent).toEqual({ purpose: "context_assembly" });
  });

  it("stamps a context receipt with null config SHA when the pin is unknown", async () => {
    const service = createContextFetchService(ports());
    const bundle = await service.fetch(identity, request);
    expect(bundle.receipt).toEqual({
      configSha: null,
      configAuthority: "unknown",
      policyId: "policy-1",
      policyVersion: "1",
      assembledAt: NOW,
      sourceRefs: ["crm:account-1"],
    });
    expect(bundle.workRoot).toBeNull();
  });

  it("stamps the EffectiveConfig SHA from the pin and never invents one", async () => {
    const sha = "a".repeat(64);
    const service = createContextFetchService(
      ports(snapshot(), {
        readConfigPin: () => ({ configSha: sha, configAuthority: "compiled" }),
      })
    );
    const bundle = await service.fetch(identity, request);
    expect(bundle.receipt.configSha).toBe(sha);
    expect(bundle.receipt.configAuthority).toBe("compiled");
  });

  it("loads Work as the graph root when the read snapshot resolved workId", async () => {
    const dueAt = "2026-08-10T00:00:00.000Z";
    const service = createContextFetchService(
      ports(
        snapshot({
          workRoot: {
            workId: "work-renewal-1",
            title: "Renewal recovery",
            status: "open",
            priority: "high",
            dueAt,
            linkedEntityId: "account-1",
            updatedAt: NOW,
            neighborhood: { entityIds: ["account-1"] },
            source: "spine_work_item",
          },
        })
      )
    );
    const bundle = await service.fetch(identity, {
      ...request,
      purpose: "workbench_view",
      workId: "work-renewal-1",
    });
    expect(bundle.workRoot?.workId).toBe("work-renewal-1");
    expect(bundle.workRoot?.source).toBe("spine_work_item");
    expect(bundle.workRoot?.neighborhood.entityIds).toEqual(["account-1"]);
    expect(bundle.workRoot?.priority).toBe("high");
    expect(bundle.workRoot?.dueAt).toBe(dueAt);
    expect(bundle.workRoot?.priorityRank).toBeDefined();
    expect(bundle.workRoot?.priorityRank).not.toBe(bundle.workRoot?.priority);
    expect(
      bundle.uncertainty.items.some((item) => item.code === "work_root_unresolved")
    ).toBe(false);
    expect(bundle.ranking).toBeDefined();
    expect(bundle.ranking?.workId).toBe("work-renewal-1");
    expect(bundle.ranking?.rank).toBe(bundle.workRoot?.priorityRank);
    expect(bundle.ranking?.contributions.some((item) => item.key === "work_priority_label")).toBe(
      true
    );
    expect(bundle.ranking?.contributions.find((item) => item.key === "work_priority_label")?.detail).toBe(
      "high"
    );
  });

  it("does not rank unauthorized Work and records work_root as missing", async () => {
    const service = createContextFetchService(ports());
    const bundle = await service.fetch(identity, {
      ...request,
      workId: "work-missing",
    });
    expect(bundle.workRoot).toBeNull();
    expect(bundle.ranking?.missing).toContain("work_root");
    expect(bundle.ranking?.contributions.some((item) => item.key === "work_priority_label")).toBe(
      false
    );
  });

  it("combines Work, signals, evidence and freshness into an explained rank", async () => {
    const dueAt = "2026-08-10T00:00:00.000Z";
    const service = createContextFetchService(
      ports(
        snapshot({
          workRoot: {
            workId: "work-renewal-1",
            title: "Renewal recovery",
            status: "open",
            priority: "high",
            dueAt,
            linkedEntityId: "account-1",
            updatedAt: NOW,
            neighborhood: { entityIds: ["account-1"] },
            source: "spine_work_item",
          },
          signals: [
            {
              signalId: "sig-renewal",
              type: "renewal_risk",
              severity: "high",
              origin: "pipeline",
              evidenceRefs: ["evidence-1"],
            },
          ],
        })
      )
    );
    const first = await service.fetch(identity, {
      ...request,
      purpose: "workbench_view",
      workId: "work-renewal-1",
    });
    const second = await service.fetch(identity, {
      ...request,
      purpose: "workbench_view",
      workId: "work-renewal-1",
    });
    expect(first.ranking?.rank).toBeDefined();
    expect(JSON.stringify(first.ranking)).toBe(JSON.stringify(second.ranking));
    expect(first.ranking?.contributions.some((item) => item.key === "signal_severity")).toBe(true);
    expect(first.ranking?.contributions.some((item) => item.key === "evidence_support")).toBe(true);
    expect(first.workRoot?.priority).toBe("high");
    expect(first.workRoot?.dueAt).toBe(dueAt);
    expect(first.workRoot?.priorityRank).not.toBe(first.workRoot?.priority);
  });

  it("does not let AI signals silently replace Work authority", async () => {
    const service = createContextFetchService(
      ports(
        snapshot({
          workRoot: {
            workId: "work-renewal-1",
            title: "Renewal recovery",
            status: "open",
            priority: "low",
            dueAt: "2026-09-09T00:00:00.000Z",
            linkedEntityId: "account-1",
            updatedAt: NOW,
            neighborhood: { entityIds: ["account-1"] },
            source: "spine_work_item",
          },
          signals: [
            {
              signalId: "sig-ai",
              type: "churn",
              severity: "critical",
              origin: "ai",
            },
          ],
        })
      )
    );
    const bundle = await service.fetch(identity, {
      ...request,
      workId: "work-renewal-1",
    });
    const work = bundle.ranking?.contributions.find((item) => item.key === "work_priority_label");
    const interpreted = bundle.ranking?.contributions.find(
      (item) => item.key === "interpreted_signals"
    );
    expect(work?.detail).toBe("low");
    expect(work?.authority).toBe("work");
    expect(interpreted?.authority).toBe("interpreted");
    expect(interpreted?.points).toBeLessThanOrEqual(8);
    expect(
      bundle.ranking?.conflicts.some((item) => item.code === "interpreted_signal_conflicts_with_work")
    ).toBe(true);
  });

  it("does not let missing or fabricated signal origins determine rank", async () => {
    const service = createContextFetchService(
      ports(
        snapshot({
          signals: [
            {
              signalId: "sig-missing",
              type: "churn",
              severity: "critical",
              origin: "uncertain",
            },
            {
              signalId: "sig-fake",
              type: "risk",
              severity: "critical",
              origin: "uncertain",
            },
          ],
        })
      )
    );
    const bundle = await service.fetch(identity, request);
    expect(bundle.ranking?.rank).toBeUndefined();
    expect(bundle.ranking?.missing).toContain("signal_origin_uncertain");
    expect(bundle.ranking?.contributions.some((item) => item.key === "signal_severity")).toBe(
      false
    );
  });

  it("scores trusted pipeline signals and excludes untrusted origins from authority", async () => {
    const service = createContextFetchService(
      ports(
        snapshot({
          signals: [
            {
              signalId: "sig-pipe",
              type: "renewal_risk",
              severity: "high",
              origin: "pipeline",
              evidenceRefs: ["evidence-1"],
            },
            {
              signalId: "sig-fake",
              type: "renewal_risk",
              severity: "critical",
              origin: "uncertain",
            },
          ],
        })
      )
    );
    const bundle = await service.fetch(identity, request);
    expect(bundle.ranking?.rank).toBeDefined();
    expect(bundle.ranking?.missing).toContain("signal_origin_uncertain");
    const severity = bundle.ranking?.contributions.find((item) => item.key === "signal_severity");
    expect(severity?.evidenceRefs).toContain("signal:sig-pipe");
    expect(severity?.evidenceRefs).not.toContain("signal:sig-fake");
  });

  it("redacts policy-protected field names from ranking explanations", async () => {
    const service = createContextFetchService(
      ports(
        snapshot({
          signals: [
            {
              signalId: "sig-pipe",
              type: "renewal_risk",
              severity: "high",
              origin: "pipeline",
              evidenceRefs: ["secret", "evidence-1"],
            },
          ],
        })
      )
    );
    const bundle = await service.fetch(identity, request);
    const rankingJson = JSON.stringify(bundle.ranking);
    expect(rankingJson).not.toContain("secret");
    const severity = bundle.ranking?.contributions.find((item) => item.key === "signal_severity");
    expect(severity?.evidenceRefs).toContain("evidence-1");
    expect(severity?.evidenceRefs).not.toContain("secret");
    expect(bundle.selection.fields).toEqual({ name: "Account One" });
  });

  it("records explicit uncertainty when workId is requested but Work is unavailable", async () => {
    const service = createContextFetchService(ports());
    const bundle = await service.fetch(identity, {
      ...request,
      workId: "work-missing",
    });
    expect(bundle.workRoot).toBeNull();
    expect(bundle.uncertainty.items).toContainEqual(
      expect.objectContaining({
        code: "work_root_unresolved",
        sourceRefs: ["work:work-missing"],
      })
    );
  });

  it("caps relationship traversal at the authorized policy depth", async () => {
    const service = createContextFetchService(ports());

    const bundle = await service.fetch(identity, { ...request, relationshipDepth: 9 });

    expect(bundle.projection.relationshipTraversal).toEqual({
      requested: 9,
      applied: 2,
      maximum: 2,
    });
  });

  it("redacts policy-protected selection fields", async () => {
    const service = createContextFetchService(ports());

    const bundle = await service.fetch(identity, request);

    expect(bundle.selection.fields).toEqual({ name: "Account One" });
    expect(bundle.policy.redactedFields).toEqual(["secret"]);
  });

  it("redacts policy-protected nested selection fields by path", async () => {
    const nestedPorts = ports(
      snapshot({
        selectionFields: {
          name: "Account One",
          attributes: { region: "APAC", secret: "must-redact" },
        },
      }),
      {
        authorize: vi.fn(async () => ({
          policyId: "policy-1",
          version: "1",
          evaluatedAt: NOW,
          maximumRelationshipDepth: 2,
          redactedFields: ["attributes.secret"],
          allowDegradedEntity360: false,
          allowedScopes: [...request.requestedScopes],
        })),
      }
    );

    const bundle = await createContextFetchService(nestedPorts).fetch(identity, request);

    expect(bundle.selection.fields).toEqual({
      name: "Account One",
      attributes: { region: "APAC" },
    });
  });

  it("preserves stale source disclosure instead of claiming live completeness", async () => {
    const staleSource: FreshnessSource = {
      sourceRef: "crm:account-1",
      observedAt: "2026-07-01T00:00:00.000Z",
      status: "stale",
    };
    const service = createContextFetchService(ports(snapshot({ freshnessSources: [staleSource] })));

    const bundle = await service.fetch(identity, request);

    expect(bundle.freshness.status).toBe("stale");
    expect(bundle.freshness.sources).toEqual([staleSource]);
  });

  it("preserves unresolved links and uncertainty in always-available Entity Context", async () => {
    const entityInput = formationInput([], {
      anchor: anchor({ unresolvedLinks: [{ sourceRef: "crm:unknown", reason: "ambiguous" }] }),
      uncertainties: [{ code: "relationship_ambiguous", summary: "A relationship is unresolved" }],
    });
    const service = createContextFetchService(ports(snapshot({ entityInput })));

    const bundle = await service.fetch(identity, request);

    expect(bundle.entityContext.unresolvedLinks).toEqual([
      { sourceRef: "crm:unknown", reason: "ambiguous" },
    ]);
    expect(bundle.uncertainty.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "relationship_ambiguous" })])
    );
  });

  it.each(["not_formed", "forming", "partial"] as const)(
    "returns Entity Context and null Entity 360 while formation is %s",
    async (state) => {
      const input =
        state === "not_formed"
          ? formationInput([])
          : state === "forming"
            ? formationInput([related(1)])
            : formationInput([related(1), related(2)], { coverage: 0.5 });
      const service = createContextFetchService(ports(snapshot({ entityInput: input })));

      const bundle = await service.fetch(identity, request);

      expect(bundle.formation.state).toBe(state);
      expect(bundle.entity360).toBeNull();
      expect(bundle.entityContext.anchor.canonicalId).toBe("account-1");
    }
  );

  it("returns a formed Entity 360 only when formation thresholds are met", async () => {
    const service = createContextFetchService(
      ports(snapshot({ entityInput: formationInput([related(1), related(2)]) }))
    );

    const bundle = await service.fetch(identity, request);

    expect(bundle.formation.state).toBe("formed");
    expect(bundle.entity360?.formation.state).toBe("formed");
    expect(bundle.entity360?.entityContext.resolvedRelatedEntities).toHaveLength(2);
  });

  it("returns the last formed projection for degraded context only when policy permits it", async () => {
    const formedContext: EntityContext = {
      anchor: anchor(),
      resolvedRelatedEntities: [related(1), related(2)],
      coverage: 1,
      freshness: 1,
      confidence: 0.95,
      evidence: [anchor().evidence[0]],
      provenance: [anchor().provenance[0]],
      knownRelationships: [],
      unresolvedLinks: [],
      uncertainties: [],
    };
    const formedProjection = {
      entityContext: formedContext,
      formation: {
        state: "formed" as const,
        anchorEntityId: "account-1",
        resolvedRelatedEntityCount: 2,
        requiredRelationshipGroups: [],
        satisfiedRelationshipGroups: ["people"],
        missingRelationshipGroups: [],
        requiredRelationshipClasses: [],
        satisfiedRelationshipClasses: ["commercial"],
        missingRelationshipClasses: [],
        unresolvedLinks: [],
        uncertainties: [],
        coverage: 1,
        freshness: 1,
        confidence: 0.95,
        evidenceCount: 1,
        evaluatedAt: "2026-08-08T10:00:00.000Z",
        policyVersion: "formation-v1",
      },
    };
    const degradedInput = formationInput([], { previouslyFormed: true, freshness: 0.2 });
    const lastFormedSnapshot = {
      projection: formedProjection,
      formedAt: "2026-08-08T10:00:00.000Z",
      expiresAt: "2026-08-10T10:00:00.000Z",
      freshness: {
        status: "stale" as const,
        sources: [
          { sourceRef: "crm:account-1", observedAt: NOW, status: "stale" as const },
          { sourceRef: "crm:contact-1", observedAt: NOW, status: "stale" as const },
          { sourceRef: "crm:contact-2", observedAt: NOW, status: "stale" as const },
        ],
      },
    };
    const permittedPorts = ports(snapshot({ entityInput: degradedInput }), {
      authorize: vi.fn(async () => ({
        policyId: "policy-1",
        version: "1",
        evaluatedAt: NOW,
        maximumRelationshipDepth: 2,
        redactedFields: [],
        allowDegradedEntity360: true,
        allowedScopes: [...request.requestedScopes],
      })),
      readLastFormedEntity360: vi.fn(async () => lastFormedSnapshot),
    });

    const permitted = await createContextFetchService(permittedPorts).fetch(identity, request);
    const denied = await createContextFetchService(
      ports(snapshot({ entityInput: degradedInput }), {
        readLastFormedEntity360: vi.fn(async () => lastFormedSnapshot),
      })
    ).fetch(identity, request);
    const inconsistent = await createContextFetchService(
      ports(snapshot({ entityInput: degradedInput }), {
        authorize: permittedPorts.authorize,
        readLastFormedEntity360: vi.fn(async () => ({
          ...lastFormedSnapshot,
          freshness: { status: "stale" as const, sources: [] },
        })),
      })
    ).fetch(identity, request);

    expect(permitted.formation.state).toBe("degraded");
    expect(permitted.entity360).toEqual(formedProjection);
    expect(permitted.freshness.degradedEntity360).toEqual({
      returned: true,
      lastFormedAt: "2026-08-08T10:00:00.000Z",
      snapshotAgeSeconds: 86400,
      expiresAt: "2026-08-10T10:00:00.000Z",
      storedFreshness: lastFormedSnapshot.freshness,
    });
    expect(denied.entity360).toBeNull();
    expect(denied.freshness.degradedEntity360).toEqual({ returned: false });
    expect(inconsistent.entity360).toBeNull();
    expect(inconsistent.freshness.degradedEntity360).toEqual({ returned: false });
  });

  it("keeps only AI output whose evidence references are present in the bundle", async () => {
    const unsupported: EvidenceBoundOutput = {
      outputId: "output-unsupported",
      content: "This conclusion has no evidence in the bounded response.",
      evidenceIds: ["missing-evidence"],
      uncertainty: [],
    };
    const unbound: EvidenceBoundOutput = {
      outputId: "output-unbound",
      content: "This conclusion references no evidence.",
      evidenceIds: [],
      uncertainty: [],
    };
    const service = createContextFetchService(
      ports(
        snapshot({
          evidence: { items: evidence, aiOutputs: [...aiOutputs, unsupported, unbound] },
        })
      )
    );

    const bundle = await service.fetch(identity, request);

    expect(bundle.evidence.aiOutputs).toEqual(aiOutputs);
    expect(bundle.uncertainty.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "ai_output_missing_evidence" })])
    );
  });

  it("preserves the caller return state without deriving navigation from context data", async () => {
    const service = createContextFetchService(ports());

    const bundle = await service.fetch(identity, request);

    expect(bundle.returnState).toEqual(request.returnState);
  });

  it("strips evidence and Entity 360 when their scopes were not requested", async () => {
    const entityOnlyRequest: AuthorizedContextFetchRequest = {
      ...request,
      requestedScopes: ["entity"],
    };
    const formedInput = formationInput([related(1), related(2)]);
    const entityOnlyPorts = ports(snapshot({ entityInput: formedInput }), {
      authorize: vi.fn(async () => ({
        policyId: "policy-1",
        version: "1",
        evaluatedAt: NOW,
        maximumRelationshipDepth: 2,
        redactedFields: [],
        allowDegradedEntity360: true,
        allowedScopes: ["entity"] as ContextScope[],
      })),
    });

    const bundle = await createContextFetchService(entityOnlyPorts).fetch(
      identity,
      entityOnlyRequest
    );

    expect(bundle.entityContext.evidence).toEqual([]);
    expect(bundle.entityContext.anchor.evidence).toEqual([]);
    expect(
      bundle.entityContext.resolvedRelatedEntities.every((entity) => !entity.evidence.length)
    ).toBe(true);
    expect(bundle.entity360).toBeNull();
    expect(bundle.evidence).toEqual({ items: [], aiOutputs: [] });
  });

  it("redacts array members and every outbound truth-bearing section", async () => {
    const allScopes: AuthorizedContextFetchRequest = {
      ...request,
      requestedScopes: [
        "entity",
        "relationships",
        "knowledge",
        "memory",
        "evidence",
        "entity360",
        "ai_output",
      ],
    };
    const secretAnchor = anchor({
      externalIdentities: [{ source: "crm", externalId: "secret-external-id" }],
      evidence: [{ sourceRef: "evidence-1", observedAt: NOW, summary: "secret entity evidence" }],
    });
    const redactionSnapshot = snapshot({
      selectionFields: {
        contacts: [{ public: "visible", secret: "secret array value" }],
      },
      entityInput: formationInput([related(1), related(2)], { anchor: secretAnchor }),
      knowledge: {
        items: [
          {
            knowledgeId: "knowledge-1",
            summary: "secret knowledge",
            sourceRefs: ["evidence-1"],
          },
        ],
        completeness: "partial",
        missingSources: [],
      },
      memory: {
        session: [],
        user: [
          {
            memoryId: "memory-1",
            summary: "secret memory",
            sourceRefs: ["evidence-1"],
            observedAt: NOW,
          },
        ],
        work: [],
        entity: [],
        organization: [],
      },
      evidence: {
        items: [{ ...evidence[0], summary: "secret evidence summary" }],
        aiOutputs: [{ ...aiOutputs[0], content: "secret AI conclusion" }],
      },
    });
    const redactionPorts = ports(redactionSnapshot, {
      authorize: vi.fn(async () => ({
        policyId: "policy-1",
        version: "1",
        evaluatedAt: NOW,
        maximumRelationshipDepth: 2,
        redactedFields: [
          "selection.fields.contacts.secret",
          "entityContext.anchor.externalIdentities.externalId",
          "entity360.entityContext.anchor.externalIdentities.externalId",
          "knowledge.items.summary",
          "memory.user.summary",
          "evidence.items.summary",
          "evidence.aiOutputs.content",
        ],
        allowDegradedEntity360: false,
        allowedScopes: [...allScopes.requestedScopes],
      })),
    });

    const bundle = await createContextFetchService(redactionPorts).fetch(identity, allScopes);

    expect(bundle.selection.fields.contacts).toEqual([{ public: "visible" }]);
    expect(bundle.entityContext.anchor.externalIdentities[0].externalId).toBe("[REDACTED]");
    expect(bundle.entity360?.entityContext.anchor.externalIdentities[0].externalId).toBe(
      "[REDACTED]"
    );
    expect(bundle.knowledge.items[0].summary).toBe("[REDACTED]");
    expect(bundle.memory.user[0].summary).toBe("[REDACTED]");
    expect(bundle.evidence.items[0].summary).toBeUndefined();
    expect(bundle.evidence.items[0].redacted).toBe(true);
    expect(bundle.evidence.aiOutputs[0].content).toBe("[REDACTED]");
  });
});
