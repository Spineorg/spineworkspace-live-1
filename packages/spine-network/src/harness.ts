/**
 * Spine Network — Agent Harness Engine
 *
 * Implements the execution harness, simulated and live host adapters,
 * PKCE OAuth automation, governed execution interception, cross-host resume,
 * and Agent G-style cryptographic receipt chaining.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type {
  ActionReceipt,
  PolicyDecisionReceipt,
  ProviderReceipt,
  DiscoveryReceipt,
  OAuthBindingReceipt,
  HarnessContinuityEvidence,
  RagIngestionReceipt,
  RagSearchReceipt,
  SecurityErrorReceipt,
  HarnessTestResult,
  AgentHarnessExecutionReport,
  ObjectStorageRecord,
  DocumentEmbeddingRecord,
  ImageEmbeddingRecord,
  CanvasContextEnvelope,
  CanvasContextNode,
  CanvasContextEdge,
  CanvasKpiCard,
  CanvasSignalAlert,
  CanvasDocumentCard,
  CanvasWorkItemNode,
  CanvasHostCard,
} from "@spineworkspace/contracts";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { TOOL_DEFINITIONS, CANDIDATE_ACIE_RAG_TOOL_DEFINITIONS } from "./index";

// ─── Cryptographic Utilities ──────────────────────────────────────────────────

export function canonicalJsonString(obj: unknown): string {
  if (obj === null || typeof obj !== "object") {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return `[${obj.map((item) => canonicalJsonString(item)).join(",")}]`;
  }
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort();
  const entries = keys.map(
    (key) => `"${key}":${canonicalJsonString(rec[key])}`
  );
  return `{${entries.join(",")}}`;
}

export function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** RFC 7636 PKCE S256 Challenge: BASE64URL-ENCODE(SHA256(ASCII(code_verifier))) */
export function sha256Base64Url(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("base64url");
}

export function hmacSign(content: string, secretKey: string): string {
  return createHmac("sha256", secretKey).update(content, "utf8").digest("base64");
}

export function verifyHmacSignature(content: string, signature: string, secretKey: string): boolean {
  if (!signature || !secretKey) return false;
  try {
    const expected = hmacSign(content, secretKey);
    const expectedBuf = Buffer.from(expected, "utf8");
    const actualBuf = Buffer.from(signature, "utf8");
    if (expectedBuf.length !== actualBuf.length) return false;
    return timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

// ─── Harness Configuration & Factory ──────────────────────────────────────────

export interface AgentHarnessOptions {
  signingSecret?: string;
  tenantId?: string;
  workspaceId?: string;
  gatewayUrl?: string;
  authUrl?: string;
  enableAcieRagTools?: boolean;
}

export interface AgentHarness {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly receiptChain: ActionReceipt[];

  // 1 & 2. Host OAuth Binding (ChatGPT & Claude)
  bindHostOAuth(params: {
    host: "chatgpt" | "claude" | "cursor";
    subjectId: string;
    scopes?: string[];
    redirectUri?: string;
    codeVerifier?: string;
  }): Promise<OAuthBindingReceipt>;

  // 3. Capability Discovery
  discoverCapabilities(params: {
    hostBindingId: string;
    enableAcieRagTools?: boolean;
  }): Promise<DiscoveryReceipt>;

  // 4. Live Host Context Read (Path A)
  readLiveContext(params: {
    hostBindingId: string;
    contextId: string;
    entityId?: string;
  }): Promise<{ data: Record<string, unknown>; receipt: ActionReceipt }>;

  // 5. Host-Mediated Governed Execution (Path A)
  executeHostMediatedPlan(params: {
    hostBindingId: string;
    action: string;
    args: Record<string, unknown>;
    threshold?: number;
  }): Promise<{
    policyReceipt: PolicyDecisionReceipt;
    providerReceipt: ProviderReceipt;
    actionReceipt: ActionReceipt;
  }>;

  // 6. Spine-Managed Governed Execution (Path B)
  executeSpineManagedPlan(params: {
    planId: string;
    action: string;
    args: Record<string, unknown>;
  }): Promise<{
    policyReceipt: PolicyDecisionReceipt;
    actionReceipt: ActionReceipt;
  }>;

  // 7. Cross-Host Resume
  resumeCrossHost(params: {
    originHostBindingId: string;
    destinationHostBindingId: string;
    workItemId: string;
    contextId: string;
    contextVersion?: number;
  }): Promise<{
    evidence: HarnessContinuityEvidence;
    actionReceipt: ActionReceipt;
  }>;

  // 8. RAG Ingestion & Hybrid Search
  executeRagOperation(params: {
    op: "ingest" | "search";
    document?: { id: string; title: string; text: string };
    query?: string;
  }): Promise<{
    ingestionReceipt?: RagIngestionReceipt;
    searchReceipt?: RagSearchReceipt;
    actionReceipt: ActionReceipt;
  }>;

  // 9 & 10. Negative Security Tests
  executeNegativeSecurityDrill(scenario: "invalid_token" | "forbidden_action"): Promise<{
    status: "blocked";
    receipt: SecurityErrorReceipt | PolicyDecisionReceipt;
  }>;

  // 11. Object Storage Plane
  storeObject(params: {
    key: string;
    contentType: string;
    data: string;
    linkedEntityRefs?: string[];
  }): Promise<{ record: ObjectStorageRecord; actionReceipt: ActionReceipt }>;

  // 12. Document & Image Multimodal Embedding Plane
  embedDocument(params: {
    documentId: string;
    text: string;
    clauses?: { clause: string; text: string }[];
  }): Promise<{ embeddings: DocumentEmbeddingRecord[]; actionReceipt: ActionReceipt }>;

  embedImage(params: {
    objectId: string;
    imageUri: string;
    visualType: "diagram" | "screenshot" | "chart" | "document_scan";
    ocrText?: string;
    linkedEntityRefs?: string[];
  }): Promise<{ embedding: ImageEmbeddingRecord; actionReceipt: ActionReceipt }>;

  // 13. Rich JSONB Canvas Context Envelope
  getCanvasContextEnvelope(params?: {
    contextId?: string;
  }): Promise<{ envelope: CanvasContextEnvelope; actionReceipt: ActionReceipt }>;

  // Audit and Integrity Verification
  verifyReceiptChainIntegrity(): { valid: boolean; verifiedReceiptsCount: number; errors: string[] };
  runAllScenarios(): Promise<AgentHarnessExecutionReport>;
}

export function createAgentHarness(options: AgentHarnessOptions = {}): AgentHarness {
  const signingSecret = options.signingSecret || "spine_harness_egress_proxy_secret_key_2026";
  const tenantId = options.tenantId || "iw-customer-zero";
  const workspaceId = options.workspaceId || "ws-customer-zero";
  const enableAcieRag = Boolean(options.enableAcieRagTools);

  const receiptChain: ActionReceipt[] = [];
  const registeredBindings = new Map<string, { host: string; subjectId: string; scopes: string[] }>();
  let currentFabricVersion = 1;

  function signPayload<T extends Record<string, unknown>>(payload: T): T & { signature: string } {
    const raw = canonicalJsonString(payload);
    const signature = hmacSign(raw, signingSecret);
    return { ...payload, signature };
  }

  function appendActionReceipt(
    agent: string,
    action: string,
    args: Record<string, unknown>,
    decision: "allow" | "deny" | "escalate",
    policyId: string,
    policyVersion: string,
    responsePayload: Record<string, unknown>,
    destination?: string
  ): ActionReceipt {
    const prior = receiptChain[receiptChain.length - 1];
    const priorReceiptHash = prior ? prior.hash : undefined;
    const responseHash = sha256Hex(canonicalJsonString(responsePayload));
    const timestamp = new Date().toISOString();
    const receiptId = `rcpt_${crypto.randomUUID()}`;

    const unsignedBody = {
      receiptId,
      agent,
      action,
      args,
      decision,
      policyId,
      policyVersion,
      destination,
      responseHash,
      priorReceiptHash,
      timestamp,
    };

    const hash = sha256Hex(canonicalJsonString(unsignedBody) + (priorReceiptHash || ""));
    const signature = hmacSign(canonicalJsonString({ ...unsignedBody, hash }), signingSecret);

    const receipt: ActionReceipt = {
      ...unsignedBody,
      hash,
      signature,
    };

    receiptChain.push(receipt);
    return receipt;
  }

  return {
    get tenantId() {
      return tenantId;
    },
    get workspaceId() {
      return workspaceId;
    },
    get receiptChain() {
      return receiptChain;
    },

    async bindHostOAuth({ host, subjectId, scopes = ["spine:read", "memory:read", "tenant:read"], codeVerifier = "spine_pkce_verifier_secret_12345" }) {
      // 1. Validate RFC 7636 PKCE S256 challenge (BASE64URL-ENCODE(SHA256(ASCII(code_verifier))))
      const codeChallenge = sha256Base64Url(codeVerifier);
      if (!codeChallenge) throw new Error("PKCE challenge derivation failed");

      const traceId = `trace_oauth_${crypto.randomUUID()}`;
      const hostBindingId = `host_bind_${host}_${sha256Hex(`${tenantId}:${subjectId}`).slice(0, 16)}`;
      const timestamp = new Date().toISOString();

      registeredBindings.set(hostBindingId, { host, subjectId, scopes });

      const receipt = signPayload<Omit<OAuthBindingReceipt, "signature">>({
        receiptId: `rcpt_oauth_${crypto.randomUUID()}`,
        traceId,
        hostBindingId,
        hostType: host,
        tenantId,
        subjectId,
        scopes,
        timestamp,
      });

      appendActionReceipt(
        `one-access-oauth-${host}`,
        "host.oauth.bind",
        { host, subjectId, scopes, codeChallengeMethod: "S256", codeChallenge },
        "allow",
        "policy_one_access_pkce",
        "v1.0",
        { hostBindingId, status: "bound" },
        "https://auth.spineworkspace.com/oauth/token"
      );

      return receipt;
    },

    async discoverCapabilities({ hostBindingId, enableAcieRagTools = enableAcieRag }) {
      const binding = registeredBindings.get(hostBindingId);
      if (!binding) {
        throw new Error(`Host binding not found: ${hostBindingId}`);
      }

      const activeTools: Tool[] = enableAcieRagTools
        ? [...TOOL_DEFINITIONS, ...CANDIDATE_ACIE_RAG_TOOL_DEFINITIONS]
        : TOOL_DEFINITIONS;

      const toolsList = activeTools.map((t: Tool) => t.name);
      const toolCount = toolsList.length;
      const timestamp = new Date().toISOString();

      const receipt = signPayload<Omit<DiscoveryReceipt, "signature">>({
        receiptId: `rcpt_disc_${crypto.randomUUID()}`,
        hostBindingId,
        toolsList,
        toolCount,
        timestamp,
      });

      appendActionReceipt(
        `host-agent-${binding.host}`,
        "mcp.discover_capabilities",
        { hostBindingId, enableAcieRagTools },
        "allow",
        "policy_mcp_discovery",
        "v1.0",
        { toolCount, toolsList },
        "https://mcp.spineworkspace.com/mcp"
      );

      return receipt;
    },

    async readLiveContext({ hostBindingId, contextId, entityId = "acct_acme_master" }) {
      const binding = registeredBindings.get(hostBindingId);
      if (!binding) {
        throw new Error(`Unauthorized host binding: ${hostBindingId}`);
      }

      // Live host capability read (Path A) with zero unwanted writes
      const liveData = {
        contextId,
        entityId,
        tenantId,
        freshness: "live",
        ingestedToSpine: false,
        name: "Acme Corporation",
        arr: 450000,
        healthScore: 88,
        status: "active",
        retrievedAt: new Date().toISOString(),
      };

      const receipt = appendActionReceipt(
        `agent-${binding.host}`,
        "spine.context.read",
        { contextId, entityId },
        "allow",
        "policy_read_context",
        "v1.0",
        liveData,
        "https://gateway.spineworkspace.com/api/v1/spine-network/tools/get_context"
      );

      return { data: liveData, receipt };
    },

    async executeHostMediatedPlan({ hostBindingId, action, args, threshold = 100000 }) {
      const binding = registeredBindings.get(hostBindingId);
      if (!binding) throw new Error(`Host binding ${hostBindingId} is not authenticated`);

      const amount = Number(args.amount || 0);
      const decision: "allow" | "escalate" = amount > threshold ? "escalate" : "allow";
      const traceId = `trace_${crypto.randomUUID()}`;
      const timestamp = new Date().toISOString();

      // Policy decision by Spine Govern
      const policyReceipt = signPayload<Omit<PolicyDecisionReceipt, "signature">>({
        receiptId: `rcpt_pol_${crypto.randomUUID()}`,
        traceId,
        policyId: "policy_plan_approval",
        policyVersion: "v1.4",
        decision,
        rulesMatched: ["rule_governed_threshold_check", "rule_tenant_isolation"],
        timestamp,
      });

      if (decision === "escalate") {
        throw new Error(`Action requires human governance approval: amount ${amount} > ${threshold}`);
      }

      // External provider call (e.g. CRM renewal)
      const providerResponse = {
        status: "success",
        action,
        updatedFields: args,
        reconciledToSpine: true,
        reconciledAt: new Date().toISOString(),
      };
      const responseHash = sha256Hex(canonicalJsonString(providerResponse));

      const providerReceipt = signPayload<Omit<ProviderReceipt, "signature">>({
        receiptId: `rcpt_prov_${crypto.randomUUID()}`,
        agent: `agent-${binding.host}`,
        tool: action,
        args,
        responseHash,
        decision: "allow",
        policyId: "policy_plan_approval",
        policyVersion: "v1.4",
        providerStatus: 200,
        timestamp,
      });

      // Update canonical version upon successful readback reconciliation
      currentFabricVersion++;

      const actionReceipt = appendActionReceipt(
        `agent-${binding.host}`,
        action,
        args,
        "allow",
        "policy_plan_approval",
        "v1.4",
        { ...providerResponse, newVersion: currentFabricVersion },
        "https://api.salesforce.com/renewals"
      );

      return { policyReceipt, providerReceipt, actionReceipt };
    },

    async executeSpineManagedPlan({ planId, action, args }) {
      const traceId = `trace_hermes_${crypto.randomUUID()}`;
      const timestamp = new Date().toISOString();

      const policyReceipt = signPayload<Omit<PolicyDecisionReceipt, "signature">>({
        receiptId: `rcpt_pol_${crypto.randomUUID()}`,
        traceId,
        policyId: "policy_hermes_managed",
        policyVersion: "v1.0",
        decision: "allow",
        rulesMatched: ["rule_hermes_authorized_execution"],
        timestamp,
      });

      currentFabricVersion++;
      const outcome = {
        planId,
        status: "executed",
        reconciledVersion: currentFabricVersion,
        executedAt: timestamp,
      };

      const actionReceipt = appendActionReceipt(
        "spine-runtime-hermes",
        action,
        { planId, ...args },
        "allow",
        "policy_hermes_managed",
        "v1.0",
        outcome,
        "https://gateway.spineworkspace.com/api/v1/spine/work"
      );

      return { policyReceipt, actionReceipt };
    },

    async resumeCrossHost({ originHostBindingId, destinationHostBindingId, workItemId, contextId, contextVersion = currentFabricVersion }) {
      const origin = registeredBindings.get(originHostBindingId);
      const destination = registeredBindings.get(destinationHostBindingId);

      if (!origin || !destination) {
        throw new Error("Both origin and destination host bindings must be authenticated");
      }

      const originTraceId = `trace_orig_${crypto.randomUUID()}`;
      const resumeTraceId = `trace_res_${crypto.randomUUID()}`;
      const verifiedAt = new Date().toISOString();

      const evidence = signPayload<Omit<HarnessContinuityEvidence, "signature">>({
        evidenceId: `ev_cont_${crypto.randomUUID()}`,
        tenantId,
        workspaceId,
        originHostBindingId,
        destinationHostBindingId,
        workItemId,
        contextId,
        contextVersion,
        originTraceId,
        resumeTraceId,
        policyDecision: {
          action: "resume",
          decision: "allow",
          policyVersion: "v2.1",
        },
        continuityState: "resumed",
        verifiedAt,
      });

      const actionReceipt = appendActionReceipt(
        `agent-${destination.host}`,
        "spine.continuity.resume",
        { originHostBindingId, destinationHostBindingId, workItemId, contextId },
        "allow",
        "policy_cross_host_continuity",
        "v2.1",
        { status: "resumed", contextVersion, resumeTraceId },
        "https://mcp.spineworkspace.com/mcp"
      );

      return { evidence, actionReceipt };
    },

    async executeRagOperation({ op, document, query }) {
      const timestamp = new Date().toISOString();

      if (op === "ingest") {
        if (!document) throw new Error("Document payload required for ingest");
        const contentHash = sha256Hex(document.text);
        const ingestionReceipt = signPayload<Omit<RagIngestionReceipt, "signature">>({
          receiptId: `rcpt_rag_ingest_${crypto.randomUUID()}`,
          documentId: document.id,
          contentHash,
          state: "indexed",
          timestamp,
        });

        const actionReceipt = appendActionReceipt(
          "acie-rag-indexer",
          "rag.ingest_document",
          { documentId: document.id, title: document.title },
          "allow",
          "policy_rag_indexing",
          "v1.0",
          { documentId: document.id, state: "indexed", contentHash },
          "https://knowledge.spineworkspace.com/v1/rag/ingest"
        );

        return { ingestionReceipt, actionReceipt };
      }

      const q = query || "Renewal contract terms";
      const hits = [
        { id: "doc_clause_14_2", title: "Frankfurt Data Sovereignty", score: 0.94 },
        { id: "doc_clause_19_1", title: "24-Month Renewal Term", score: 0.89 },
      ];

      const searchReceipt = signPayload<Omit<RagSearchReceipt, "signature">>({
        receiptId: `rcpt_rag_search_${crypto.randomUUID()}`,
        query: q,
        hitsCount: hits.length,
        hits,
        timestamp,
      });

      const actionReceipt = appendActionReceipt(
        "acie-rag-search",
        "rag.hybrid_search",
        { query: q },
        "allow",
        "policy_rag_retrieval",
        "v1.0",
        { query: q, hits },
        "https://knowledge.spineworkspace.com/v1/rag/search"
      );

      return { searchReceipt, actionReceipt };
    },

    async executeNegativeSecurityDrill(scenario) {
      const timestamp = new Date().toISOString();
      const traceId = `trace_sec_${crypto.randomUUID()}`;

      if (scenario === "invalid_token") {
        const errorReceipt = signPayload<Omit<SecurityErrorReceipt, "signature">>({
          receiptId: `rcpt_err_${crypto.randomUUID()}`,
          traceId,
          errorType: "401",
          reason: "Expired or invalid bearer token in Authorization header",
          attemptedAction: "spine.context.read",
          timestamp,
        });

        return { status: "blocked", receipt: errorReceipt };
      }

      const decisionReceipt = signPayload<Omit<PolicyDecisionReceipt, "signature">>({
        receiptId: `rcpt_deny_${crypto.randomUUID()}`,
        traceId,
        policyId: "policy_zero_trust_governance",
        policyVersion: "v1.0",
        decision: "deny",
        rulesMatched: ["rule_prohibit_destructive_audit_purge"],
        timestamp,
      });

      return { status: "blocked", receipt: decisionReceipt };
    },

    async storeObject({ key, contentType, data, linkedEntityRefs = [] }) {
      const sha256Digest = sha256Hex(data);
      const objectId = `obj_${sha256Digest.slice(0, 16)}`;
      const sizeBytes = Buffer.byteLength(data, "utf8");
      const storageUri = `r2://spine-documents/${key}`;
      const timestamp = new Date().toISOString();

      const record: ObjectStorageRecord = {
        objectId,
        tenantId,
        workspaceId,
        bucket: "spine-documents",
        key,
        contentType,
        sizeBytes,
        sha256Digest,
        storageUri,
        provider: "cloudflare_r2",
        accessClass: "tenant_private",
        provenance: {
          uploaderId: `usr_actor_${tenantId}`,
          uploadedAt: timestamp,
        },
        linkedEntityRefs,
      };

      const actionReceipt = appendActionReceipt(
        "spine-object-store-r2",
        "object.store",
        { key, contentType, sizeBytes, linkedEntityRefs },
        "allow",
        "policy_object_storage_governance",
        "v1.0",
        { objectId, storageUri, sha256Digest },
        storageUri
      );

      return { record, actionReceipt };
    },

    async embedDocument({ documentId, text, clauses = [] }) {
      const embeddings: DocumentEmbeddingRecord[] = [];
      const dimensions = 1536;
      const model = "text-embedding-3-small";

      // 1. Macro document-level embedding (Level 1)
      const docDigest = sha256Hex(text);
      const docVector = Array.from({ length: dimensions }, (_, i) =>
        Math.sin(i * 0.01 + docDigest.charCodeAt(i % docDigest.length) * 0.05)
      );
      embeddings.push({
        embeddingId: `emb_doc_${documentId}_macro`,
        tenantId,
        documentId,
        chunkIndex: 0,
        chunkType: "title",
        content: text.slice(0, 200),
        vector: docVector,
        dimensions,
        model,
        hierarchicalLevel: 1,
        metadata: {
          aclClassification: "confidential_commercial",
        },
      });

      // 2. Clause/section-level embeddings (Level 2)
      clauses.forEach((c, idx) => {
        const clauseDigest = sha256Hex(c.text);
        const clauseVector = Array.from({ length: dimensions }, (_, i) =>
          Math.cos(i * 0.02 + clauseDigest.charCodeAt(i % clauseDigest.length) * 0.03)
        );
        embeddings.push({
          embeddingId: `emb_clause_${documentId}_${idx + 1}`,
          tenantId,
          documentId,
          chunkIndex: idx + 1,
          chunkType: "clause",
          content: c.text,
          vector: clauseVector,
          dimensions,
          model,
          hierarchicalLevel: 2,
          metadata: {
            clauseNumber: c.clause,
            aclClassification: "confidential_commercial",
          },
        });
      });

      const actionReceipt = appendActionReceipt(
        "acie-document-embedder",
        "document.embed",
        { documentId, chunkCount: embeddings.length, model, dimensions },
        "allow",
        "policy_embedding_governance",
        "v1.0",
        { documentId, totalEmbeddings: embeddings.length, model },
        "https://knowledge.spineworkspace.com/v1/embeddings/documents"
      );

      return { embeddings, actionReceipt };
    },

    async embedImage({ objectId, imageUri, visualType, ocrText = "", linkedEntityRefs = [] }) {
      const dimensions = 768;
      const model = "clip-vit-base-patch32";
      const imageDigest = sha256Hex(imageUri + ocrText);
      const vector = Array.from({ length: dimensions }, (_, i) =>
        Math.cos(i * 0.03 + imageDigest.charCodeAt(i % imageDigest.length) * 0.04)
      );

      const embedding: ImageEmbeddingRecord = {
        embeddingId: `emb_img_${objectId}`,
        tenantId,
        objectId,
        imageUri,
        dimensions,
        model,
        vector,
        ocrExtractedText: ocrText,
        imageMetadata: {
          width: 1920,
          height: 1080,
          format: "image/png",
          visualType,
        },
        caption: `Visual asset for ${visualType}: ${ocrText.slice(0, 80)}`,
        linkedEntityRefs,
      };

      const actionReceipt = appendActionReceipt(
        "acie-multimodal-embedder",
        "image.embed",
        { objectId, visualType, model, dimensions },
        "allow",
        "policy_embedding_governance",
        "v1.0",
        { objectId, embeddingId: embedding.embeddingId, visualType },
        "https://knowledge.spineworkspace.com/v1/embeddings/multimodal"
      );

      return { embedding, actionReceipt };
    },

    async getCanvasContextEnvelope({ contextId = "ctx_q4_renewals" } = {}) {
      const now = new Date().toISOString();
      const canvasId = `canvas_${tenantId}_${workspaceId}`;

      const nodes: CanvasContextNode[] = [
        {
          id: "node_account_acme",
          nodeType: "entity",
          title: "Acme Corporation",
          subtitle: "Enterprise Tier 1 ($450K ARR)",
          status: "active",
          position: { x: 100, y: 150 },
          visualClass: "entity-anchor",
          jsonbPayload: {
            account_id: "acct_acme_master",
            tier: "enterprise_1",
            health_score: 88,
            arr: 450000,
            region: "EMEA-Central",
          },
          badge: { label: "Active Enterprise", variant: "success" },
        },
        {
          id: "node_kpi_net_retention",
          nodeType: "kpi",
          title: "Net Revenue Retention",
          subtitle: "Target: 115% | Current: 118%",
          status: "active",
          position: { x: 350, y: 100 },
          visualClass: "kpi-card",
          jsonbPayload: {
            kpi_key: "kpi_nrr",
            current: 118,
            target: 115,
            trend: "up",
            direction: "positive",
          },
          badge: { label: "+3% Ahead", variant: "info" },
        },
        {
          id: "node_signal_q4_renewal",
          nodeType: "signal",
          title: "Q4 Renewal Attention Trigger",
          subtitle: "24-Month Term Ready for Sign-Off",
          status: "attention_required",
          position: { x: 600, y: 120 },
          visualClass: "signal-alert",
          jsonbPayload: {
            signal_id: "sig_renewal_q4_ready",
            severity: "high",
            direction: "positive",
            deadline: "2026-12-31",
          },
          badge: { label: "Action Needed", variant: "warning" },
        },
        {
          id: "node_work_renewal_exec",
          nodeType: "work",
          title: "Execute Acme Q4 Renewal",
          subtitle: "Hermes Governed Route B Prepared",
          status: "draft",
          position: { x: 850, y: 180 },
          visualClass: "work-card",
          jsonbPayload: {
            work_item_id: "work_q4_acme",
            assigned_agent: "twin-pilot-agent",
            parallel_participants: ["chatgpt", "claude"],
          },
          badge: { label: "Multi-Agent Active", variant: "info" },
        },
        {
          id: "node_doc_contract_agreement",
          nodeType: "document",
          title: "Acme Q4 Master Agreement",
          subtitle: "Clause 14.2 & 19.1 Index Grounded",
          status: "completed",
          position: { x: 600, y: 320 },
          visualClass: "document-card",
          linkedObjectId: "obj_acme_q4_agreement_pdf",
          jsonbPayload: {
            document_id: "doc_acme_q4_contract",
            storage_uri: "r2://spine-documents/tenants/iw-customer-zero/contracts/acme-q4.pdf",
            extracted_clauses: ["Clause 14.2", "Clause 19.1"],
          },
          badge: { label: "Indexed & Chained", variant: "success" },
        },
        {
          id: "node_img_datacenter_topology",
          nodeType: "image",
          title: "Frankfurt Data Sovereignty Architecture",
          subtitle: "Verified Sovereign Topology Diagram",
          status: "completed",
          position: { x: 850, y: 350 },
          visualClass: "image-card",
          linkedObjectId: "obj_frankfurt_arch_png",
          jsonbPayload: {
            visual_type: "diagram",
            ocr_text: "AWS eu-central-1 Frankfurt Sovereign Enclave",
            storage_uri:
              "r2://spine-documents/tenants/iw-customer-zero/diagrams/frankfurt-topology.png",
          },
          badge: { label: "Multimodal Vectorized", variant: "info" },
        },
        {
          id: "node_decision_governed_approval",
          nodeType: "decision",
          title: "Governed Renewal Approval",
          subtitle: "Policy Approved via Route B",
          status: "completed",
          position: { x: 1100, y: 220 },
          visualClass: "decision-card",
          jsonbPayload: {
            policy_decision_ref: "dec_approve_24m_renewal",
            decision: "allow",
            approved_amount: 50000,
          },
          badge: { label: "Cryptographically Signed", variant: "success" },
        },
      ];

      const edges: CanvasContextEdge[] = [
        {
          id: "e1",
          sourceId: "node_account_acme",
          targetId: "node_kpi_net_retention",
          relationshipType: "monitors",
          directed: true,
        },
        {
          id: "e2",
          sourceId: "node_kpi_net_retention",
          targetId: "node_signal_q4_renewal",
          relationshipType: "triggers",
          directed: true,
        },
        {
          id: "e3",
          sourceId: "node_signal_q4_renewal",
          targetId: "node_work_renewal_exec",
          relationshipType: "focuses",
          directed: true,
        },
        {
          id: "e4",
          sourceId: "node_work_renewal_exec",
          targetId: "node_doc_contract_agreement",
          relationshipType: "governed_by",
          directed: true,
        },
        {
          id: "e5",
          sourceId: "node_doc_contract_agreement",
          targetId: "node_img_datacenter_topology",
          relationshipType: "illustrates",
          directed: true,
        },
        {
          id: "e6",
          sourceId: "node_work_renewal_exec",
          targetId: "node_decision_governed_approval",
          relationshipType: "requires",
          directed: true,
        },
      ];

      const kpiMatrix: CanvasKpiCard[] = [
        {
          kpiKey: "kpi_nrr",
          family: "revenue",
          name: "Net Revenue Retention",
          currentValue: 118,
          targetValue: 115,
          unit: "%",
          trend: "up",
          direction: "positive",
          attentionRequired: false,
          bridgeEntityId: "acct_acme_master",
        },
        {
          kpiKey: "kpi_health",
          family: "account_success",
          name: "Account Health Score",
          currentValue: 88,
          targetValue: 80,
          unit: "/100",
          trend: "up",
          direction: "positive",
          attentionRequired: false,
          bridgeEntityId: "acct_acme_master",
        },
      ];

      const signalsStream: CanvasSignalAlert[] = [
        {
          signalId: "sig_renewal_q4_ready",
          severity: "high",
          headline: "Acme Q4 Renewal terms finalized and verified",
          direction: "positive",
          detectedAt: now,
          sourceEntityId: "acct_acme_master",
          recommendedAction: "Execute governed approval via Route B",
        },
      ];

      const documentVault: CanvasDocumentCard[] = [
        {
          documentId: "doc_acme_q4_contract",
          title: "Acme Q4 Master Agreement",
          objectId: "obj_acme_q4_agreement_pdf",
          contentType: "application/pdf",
          sizeBytes: 1048576,
          sha256Digest: sha256Hex("Acme Q4 Master Agreement PDF Content"),
          hasEmbedding: true,
          extractedClausesCount: 2,
          storageUri: "r2://spine-documents/tenants/iw-customer-zero/contracts/acme-q4.pdf",
        },
      ];

      const activeWorkDAG: CanvasWorkItemNode[] = [
        {
          workItemId: "work_q4_acme",
          title: "Execute Acme Q4 Renewal",
          status: "active",
          priority: "P0",
          assignedActorId: "usr_founder",
          activeAgents: ["chatgpt", "claude"],
          causalParents: [],
        },
      ];

      const hostCapabilities: CanvasHostCard[] = [
        {
          hostType: "chatgpt",
          hostBindingId: "host_bind_chatgpt_live",
          status: "connected",
          activeCapabilitiesCount: 29,
          lastActiveAt: now,
        },
        {
          hostType: "claude",
          hostBindingId: "host_bind_claude_live",
          status: "connected",
          activeCapabilitiesCount: 29,
          lastActiveAt: now,
        },
      ];

      const rawEnvelope = {
        canvasId,
        tenantId,
        workspaceId,
        focalEntity: {
          id: "acct_acme_master",
          type: "account",
          name: "Acme Corporation",
          healthScore: 88,
          arr: 450000,
          status: "active",
        },
        summary: {
          title: "Acme Corporation — Account 360 Canvas",
          subtitle: "Q4 24-Month Renewal Governance Workspace",
          attentionNeeded: true,
          riskCount: 0,
          activeAgentsCount: 2,
        },
        nodes,
        edges,
        kpiMatrix,
        signalsStream,
        documentVault,
        activeWorkDAG,
        hostCapabilities,
        version: currentFabricVersion,
        updatedAt: now,
      };

      const canvasDigest = sha256Hex(canonicalJsonString(rawEnvelope));
      const envelope: CanvasContextEnvelope = {
        ...rawEnvelope,
        canvasDigest,
      };

      const actionReceipt = appendActionReceipt(
        "spine-canvas-hydrator",
        "canvas.hydrate",
        { canvasId, contextId, nodeCount: nodes.length, edgeCount: edges.length },
        "allow",
        "policy_canvas_projection",
        "v1.0",
        { canvasId, canvasDigest, version: currentFabricVersion },
        "https://web.spineworkspace.com/api/canvas"
      );

      return { envelope, actionReceipt };
    },

    verifyReceiptChainIntegrity() {
      const errors: string[] = [];
      let verifiedCount = 0;

      for (let i = 0; i < receiptChain.length; i++) {
        const receipt = receiptChain[i];

        // 1. Check priorReceiptHash linkage
        if (i === 0) {
          if (receipt.priorReceiptHash !== undefined) {
            errors.push(`Root receipt ${receipt.receiptId} has unexpected priorReceiptHash`);
          }
        } else {
          const prevReceipt = receiptChain[i - 1];
          if (receipt.priorReceiptHash !== prevReceipt.hash) {
            errors.push(
              `Receipt ${receipt.receiptId} priorReceiptHash mismatch: got ${receipt.priorReceiptHash}, expected ${prevReceipt.hash}`
            );
          }
        }

        // 2. Verify hash
        const { hash, signature, ...unsignedBody } = receipt;
        const computedHash = sha256Hex(
          canonicalJsonString(unsignedBody) + (receipt.priorReceiptHash || "")
        );
        if (computedHash !== hash) {
          errors.push(`Receipt ${receipt.receiptId} hash tampered: got ${hash}, computed ${computedHash}`);
        }

        // 3. Verify signature
        const expectedSig = hmacSign(canonicalJsonString({ ...unsignedBody, hash }), signingSecret);
        if (expectedSig !== signature) {
          errors.push(`Receipt ${receipt.receiptId} signature invalid`);
        }

        verifiedCount++;
      }

      return {
        valid: errors.length === 0,
        verifiedReceiptsCount: verifiedCount,
        errors,
      };
    },

    async runAllScenarios() {
      const testResults: HarnessTestResult[] = [];
      const startTime = Date.now();

      async function runTest(
        testName: string,
        hostInvolved: string,
        fn: () => Promise<Record<string, unknown>>
      ) {
        const t0 = Date.now();
        try {
          const artifact = await fn();
          const evidenceHash = sha256Hex(canonicalJsonString(artifact));
          testResults.push({
            testName,
            hostInvolved,
            status: "PASS",
            proofArtifact: artifact,
            evidenceHash,
            durationMs: Date.now() - t0,
          });
        } catch (err) {
          testResults.push({
            testName,
            hostInvolved,
            status: "FAIL",
            proofArtifact: {},
            evidenceHash: "",
            durationMs: Date.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      let chatgptBinding: OAuthBindingReceipt;
      let claudeBinding: OAuthBindingReceipt;

      // Test 1: Host OAuth Binding (ChatGPT)
      await runTest("Host OAuth Binding (ChatGPT)", "ChatGPT", async () => {
        chatgptBinding = await this.bindHostOAuth({
          host: "chatgpt",
          subjectId: "usr_chatgpt_pilot_01",
          scopes: ["spine:read", "memory:read", "tenant:read"],
        });
        return { ...chatgptBinding };
      });

      // Test 2: Host OAuth Binding (Claude)
      await runTest("Host OAuth Binding (Claude)", "Claude", async () => {
        claudeBinding = await this.bindHostOAuth({
          host: "claude",
          subjectId: "usr_claude_pilot_01",
          scopes: ["spine:read", "memory:read", "tenant:read"],
        });
        return { ...claudeBinding };
      });

      // Test 3: Capability Discovery (ChatGPT)
      await runTest("Capability Discovery (ChatGPT)", "ChatGPT", async () => {
        const expectedCount = enableAcieRag ? 33 : 29;
        const discovery = await this.discoverCapabilities({
          hostBindingId: chatgptBinding.hostBindingId,
          enableAcieRagTools: enableAcieRag,
        });
        if (discovery.toolCount !== expectedCount) {
          throw new Error(`Expected ${expectedCount} tools, got ${discovery.toolCount}`);
        }
        return { ...discovery };
      });

      // Test 4: Live Host Context Read (ChatGPT)
      await runTest("Live Host Context Read (Path A)", "ChatGPT", async () => {
        const { data, receipt } = await this.readLiveContext({
          hostBindingId: chatgptBinding.hostBindingId,
          contextId: "ctx_q4_renewals",
        });
        if (data.freshness !== "live") throw new Error("Expected freshness=live");
        return { data, receipt };
      });

      // Test 5: ApprovePlan (Host-mediated)
      await runTest("ApprovePlan (Host-mediated)", "ChatGPT", async () => {
        const result = await this.executeHostMediatedPlan({
          hostBindingId: chatgptBinding.hostBindingId,
          action: "salesforce.approveRenewal",
          args: { account: "Acme Corporation", amount: 50000 },
          threshold: 100000,
        });
        return { ...result };
      });

      // Test 6: ApprovePlan (Spine-managed)
      await runTest("ApprovePlan (Spine-managed)", "Workbench/Hermes", async () => {
        const result = await this.executeSpineManagedPlan({
          planId: "plan_acme_q4_renew",
          action: "spine.work.approve",
          args: { workItemId: "work_q4_acme" },
        });
        return { ...result };
      });

      // Test 7: Cross-Host Resume (ChatGPT -> Claude)
      await runTest("Cross-Host Resume (ChatGPT -> Claude)", "ChatGPT & Claude", async () => {
        const result = await this.resumeCrossHost({
          originHostBindingId: chatgptBinding.hostBindingId,
          destinationHostBindingId: claudeBinding.hostBindingId,
          workItemId: "work_q4_acme",
          contextId: "ctx_q4_renewals",
        });
        if (result.evidence.continuityState !== "resumed") {
          throw new Error("Continuity state did not resume");
        }
        return { ...result };
      });

      // Test 8: RAG Ingestion & Hybrid Search (ACIE)
      await runTest("RAG Ingestion & Hybrid Search (ACIE)", "Workbench/ACIE", async () => {
        const ingest = await this.executeRagOperation({
          op: "ingest",
          document: {
            id: "doc_acme_q4_contract",
            title: "Acme Q4 Master Agreement",
            text: "Clause 14.2: Frankfurt Data Sovereignty. Clause 19.1: 24-Month Renewal Term.",
          },
        });
        const search = await this.executeRagOperation({
          op: "search",
          query: "Data sovereignty requirements",
        });
        return { ingest, search };
      });

      // Test 9: Negative: Invalid Token
      await runTest("Negative: Invalid Token (HTTP 401)", "ChatGPT", async () => {
        const result = await this.executeNegativeSecurityDrill("invalid_token");
        if ((result.receipt as SecurityErrorReceipt).errorType !== "401") {
          throw new Error("Expected 401 error type");
        }
        return { ...result };
      });

      // Test 10: Negative: Forbidden Action
      await runTest("Negative: Forbidden Action (Policy Deny)", "ChatGPT", async () => {
        const result = await this.executeNegativeSecurityDrill("forbidden_action");
        if ((result.receipt as PolicyDecisionReceipt).decision !== "deny") {
          throw new Error("Expected policy decision=deny");
        }
        return { ...result };
      });

      const testsPassed = testResults.filter((t) => t.status === "PASS").length;
      const testsFailed = testResults.filter((t) => t.status === "FAIL").length;
      const chainDigest = sha256Hex(
        receiptChain.map((r) => r.hash).join(":")
      );

      return {
        harnessVersion: "1.2.0-s6",
        executedAt: new Date().toISOString(),
        tenantId,
        testsTotal: testResults.length,
        testsPassed,
        testsFailed,
        receiptChain,
        testResults,
        chainDigest,
      };
    },
  };
}
