import fs from "node:fs";
import path from "node:path";
import {
  AlignmentType, Document, Footer, Header, HeadingLevel, ImageRun,
  ImportedXmlComponent, LevelFormat, PageBreak, PageNumber, Packer,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
} from "docx";

const outputPath = process.argv[2];
if (!outputPath) throw new Error("Usage: node create_plan.js /absolute/path/output.docx");
const assetDir = "/mnt/agents/output/spine_gtm_work/assets";
const C = { navy: "232D42", blue: "4356A9", pink: "EB4F72", emerald: "10B981", muted: "667085", line: "DDE2EA", fill: "F4F6FA", ice: "EEF4FF", white: "FFFFFF" };
const font = { ascii: "Arial", hAnsi: "Arial", cs: "Arial", eastAsia: "Arial" };
const mono = { ascii: "Courier New", hAnsi: "Courier New", cs: "Courier New", eastAsia: "Courier New" };
const CONTENT = 9360;
const children = [];

const run = (text, options = {}) => new TextRun({ text: String(text), font, size: 21, color: C.navy, ...options });
const para = (content, options = {}) => new Paragraph({
  spacing: { after: 120, line: 280 },
  ...options,
  children: Array.isArray(content) ? content : [content],
});
const body = (text, options = {}) => para(run(text), options);
const small = (text, options = {}) => para(run(text, { size: 18, color: C.muted, ...options }), { spacing: { after: 100, line: 250 }, ...options });
const h1 = (text) => para(run(text, { bold: true, size: 32, color: C.navy }), {
  heading: HeadingLevel.HEADING_1,
  spacing: { before: 360, after: 200 }, keepNext: true,
  border: { bottom: { style: "single", color: C.blue, size: 12, space: 8 } },
});
const h2 = (text) => para(run(text, { bold: true, size: 26, color: C.blue }), {
  heading: HeadingLevel.HEADING_2, spacing: { before: 300, after: 130 }, keepNext: true,
});
const h3 = (text) => para(run(text, { bold: true, size: 22, color: C.navy }), {
  heading: HeadingLevel.HEADING_3, spacing: { before: 220, after: 100 }, keepNext: true,
});
const bullet = (text, boldLead = "") => para([
  ...(boldLead ? [run(boldLead, { bold: true })] : []), run(text),
], { numbering: { reference: "spine-bullets", level: 0 }, spacing: { after: 90, line: 280 } });
const spacer = (height = 60) => para(run("", { size: 2 }), { spacing: { after: height, line: 40 } });
const pageBreak = () => new Paragraph({ children: [new PageBreak()] });

function table(headers, rows, widths, options = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  if (total !== CONTENT) throw new Error(`Table widths must total ${CONTENT}: ${headers.join("/")} = ${total}`);
  const cell = (value, i, header = false) => new TableCell({
    width: { size: widths[i], type: WidthType.DXA },
    shading: header ? { type: ShadingType.CLEAR, fill: C.navy } : (options.stripe && options.stripe(i)) ? { type: ShadingType.CLEAR, fill: C.fill } : undefined,
    margins: { top: 80, bottom: 80, left: 110, right: 110 },
    children: [para(run(value, { bold: header, color: header ? C.white : C.navy, size: options.fontSize || 17 }), {
      spacing: { after: 0, line: 225 },
    })],
  });
  return new Table({
    width: { size: CONTENT, type: WidthType.DXA }, columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((v, i) => cell(v, i, true)) }),
      ...rows.map((row, r) => new TableRow({
        cantSplit: true,
        children: row.map((v, i) => cell(v, i, false)),
      })),
    ],
    borders: {
      top: { style: "single", size: 4, color: C.line }, bottom: { style: "single", size: 4, color: C.line },
      left: { style: "single", size: 4, color: C.line }, right: { style: "single", size: 4, color: C.line },
      insideHorizontal: { style: "single", size: 4, color: C.line }, insideVertical: { style: "single", size: 4, color: C.line },
    },
  });
}
function addTable(headers, rows, widths, options) { children.push(table(headers, rows, widths, options), spacer(60)); }
function callout(title, text, fill = C.ice) {
  children.push(new Table({
    width: { size: CONTENT, type: WidthType.DXA }, columnWidths: [CONTENT],
    rows: [new TableRow({ cantSplit: true, children: [new TableCell({
      width: { size: CONTENT, type: WidthType.DXA },
      shading: { type: ShadingType.CLEAR, fill },
      margins: { top: 180, bottom: 180, left: 220, right: 220 },
      children: [
        para(run(title, { bold: true, size: 21, color: C.blue }), { spacing: { after: 70 } }),
        para(run(text, { size: 20 }), { spacing: { after: 0, line: 290 } }),
      ],
    })] })],
    borders: { top: { style: "single", size: 4, color: C.line }, bottom: { style: "single", size: 4, color: C.line }, left: { style: "single", size: 18, color: C.blue }, right: { style: "single", size: 4, color: C.line }, insideHorizontal: { style: "nil" }, insideVertical: { style: "nil" } },
  }), spacer(80));
}
function chart(filename, width, caption) {
  const file = path.join(assetDir, filename);
  const data = fs.readFileSync(file);
  const naturalWidth = data.readUInt32BE(16);
  const naturalHeight = data.readUInt32BE(20);
  children.push(para(new ImageRun({ type: "png", data, transformation: { width, height: Math.round(width * naturalHeight / naturalWidth) } }), { alignment: AlignmentType.CENTER, spacing: { before: 100, after: 60 } }));
  children.push(para(run(caption, { size: 17, italics: true, color: C.muted }), { alignment: AlignmentType.CENTER, spacing: { after: 180 } }));
}
const xmlEscape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function toc(entries) {
  const cached = entries.map(({ title, page }) => `<w:p><w:pPr><w:pStyle w:val="TOC1"/><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs></w:pPr><w:r><w:t>${xmlEscape(title)}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>${page}</w:t></w:r></w:p>`).join("");
  return ImportedXmlComponent.fromXmlString(`<w:sdt xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:sdtPr><w:alias w:val="Contents"/></w:sdtPr><w:sdtContent><w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/><w:instrText xml:space="preserve"> TOC \\o &quot;1-1&quot; \\h \\z \\u </w:instrText><w:fldChar w:fldCharType="separate"/></w:r></w:p>${cached}<w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:sdtContent></w:sdt>`).root[0];
}

// Cover
children.push(
  para(run("SPINE INNOVTECH", { bold: true, size: 20, color: C.blue, font: mono }), { spacing: { before: 1050, after: 500 } }),
  para(run("Business, Marketing &", { bold: true, size: 54, color: C.navy }), { spacing: { after: 20, line: 560 } }),
  para(run("Go-to-Market Plan", { bold: true, size: 54, color: C.navy }), { spacing: { after: 280, line: 560 } }),
  para(run("Spine Intelligence Platform + SpineWorkspace", { size: 28, color: C.blue }), { spacing: { after: 500 } }),
  para(run("Repository-aligned operating plan", { bold: true, size: 23 }), { spacing: { after: 100 } }),
  para(run("Planning horizon: January–December 2027", { size: 21, color: C.muted }), { spacing: { after: 70 } }),
  para(run("Version 1.0  |  11 December 2026", { size: 19, color: C.muted, font: mono }), { spacing: { after: 70 } }),
  para(run("Repository basis: SpineWorkspace-Live, main, commit 85430ae24b3fa59634b4898482e54d6cb0382da8", { size: 17, color: C.muted, font: mono }), { spacing: { after: 480 } }),
);
callout("Commercial thesis", "Customers keep their existing applications. Spine connects authorized sources, produces meaningful business-model- and role-aware KPIs, and delivers them through a Spine Workbench, the customer's own frontend, APIs, SDKs or supported MCP surfaces. Prove this complete Platform value through Account Success and Technical Account Success before scaling acquisition.");
children.push(
  small("Internal planning document. Financial figures are planning targets, not forecasts or current performance. No customer, certification, availability, or outcome claim is created by this plan."),
  pageBreak(),
);

const tocEntries = [
  ["1. Executive decision", 3], ["2. Repository-aligned business baseline", 3], ["3. Strategic thesis and business objectives", 4],
  ["4. Product and offer architecture", 5], ["5. Market focus and ideal customer profile", 6], ["6. Positioning and message system", 7],
  ["7. Business and revenue model", 8], ["8. Packaging, pricing and billing strategy", 9], ["9. GTM architecture and launch gates", 11],
  ["10. Demand generation and marketing plan", 12], ["11. Founder-led sales and evaluation motion", 14], ["12. Product-led and self-serve motion", 15],
  ["13. Partnerships, hosts and marketplace", 16], ["14. Customer success, retention and expansion", 16], ["15. Twelve-week launch campaign", 17],
  ["16. 2027 operating roadmap", 18], ["17. Funnel, ARR scenarios and unit economics", 20], ["18. Budget, team and operating cadence", 22],
  ["19. Risks, controls and decision register", 23], ["20. Immediate action plan", 24], ["Appendix A. Discovery and qualification scorecard", 25],
  ["Appendix B. Supported evaluation charter", 26], ["Appendix C. KPI dictionary and instrumentation", 27], ["Appendix D. Repository sources and assumptions", 27],
].map(([title, page]) => ({ title, page }));
children.push(
  para(run("Contents", { bold: true, size: 34 }), { spacing: { after: 100 } }),
  small("Page numbers are cached estimates. Update fields in Word or WPS to refresh the table of contents."),
  toc(tocEntries),
  pageBreak(),
);

// 1
children.push(h1("1. Executive decision"));
callout("Recommendation", "Lead with integration and meaningful KPIs from the applications customers already use—not adoption of a new product destination. Run a sequenced two-engine GTM: founder-led, evidence-heavy Account Success and Technical Account Success evaluations first; Free, User Pro and Team self-serve only after activation and claims gates pass. Do not launch thirteen domains as thirteen simultaneous businesses.");
body("Spine InnovTech should sell trustworthy operational intelligence from existing systems. The Platform connects authorized sources, preserves provenance, computes business-model- and role-aware KPIs, and exposes the same results through a Spine Workbench, customer-built frontend, APIs, SDKs or supported MCP surfaces. The Workbench is optional; the Platform serves the complete need. The initial commercial unit is one consequential KPI-driven account or technical workflow, not the entire platform estate.");
addTable(["2027 base outcome", "Target", "Commercial meaning"], [
  ["Organization agreements", "6", "Custom annual agreements; proof of high-value, supported evaluations."],
  ["Team customers", "60", "Repeatable domain Workbench adoption and expansion."],
  ["User Pro customers", "120", "Individual value converting into team demand."],
  ["Supported Organization evaluations", "24", "Qualified, scoped evaluations with explicit evidence requirements."],
  ["Exit ARR", "$423,888", "Bottom-up target from ending customer mix; not recognized revenue."],
  ["Initial workflow focus", "Account Success + Technical Account Success", "Sales, Finance and Operations remain evaluation conversations until released."],
], [2500, 2100, 4760]);
h2("1.1 The seven decisions that unlock execution");
addTable(["Decision", "Required resolution", "Owner", "Deadline"], [
  ["Public canon", "Resolve workspace-first versus platform-first source drift; keep SpineWorkspace one word in current public code.", "Founder", "14 Dec 2026"],
  ["Pricing canon", "Reconcile the frozen no-public-prices rule with the implemented Free / $19 / $249 pricing UI.", "Founder + Product", "16 Dec 2026"],
  ["Claim matrix", "Classify each capability as verified, limited, preview, or not demonstrated using current evidence.", "Engineering + Marketing", "18 Dec 2026"],
  ["Beachhead", "Commit to Account Success and Technical Account Success; freeze broad domain campaign work.", "Founder + GTM", "14 Dec 2026"],
  ["Evaluation offer", "Approve an Integration & KPI Assessment leading to one account / one decision, with participant roles, evidence and subscription conversion path.", "Founder + Product", "21 Dec 2026"],
  ["Platform Services", "Approve the productized integration and KPI service catalog, fixed-scope acceptance criteria, delivery owner and services margin model.", "Founder + Solutions", "21 Dec 2026"],
  ["Budget release", "Approve a $30k lean tranche first; release the $90k base envelope only after launch gates.", "Founder + Finance", "22 Dec 2026"],
], [1750, 4650, 1600, 1360]);
h2("1.2 What not to do");
bullet("Do not market universal connectivity, autonomous execution, cross-host continuity, certifications, customer outcomes, or service levels without current evidence.");
bullet("Do not compete on connector count, generic AI chat, a flat feature inventory, or a claim that every tool can be replaced.");
bullet("Do not publish fabricated metrics, testimonials, customer logos, default connected states, or illustrative data without visible qualification.");
bullet("Do not create separate pricing logic for thirteen domains before domain-level willingness-to-pay and cost data exist.");
bullet("Do not scale paid media before the evaluation CTA, source onboarding, activation event, and attribution pipeline work end to end.");

// 2
children.push(h1("2. Repository-aligned business baseline"));
body("This plan uses the committed SpineWorkspace-Live main tree at the stated commit. The working checkout was not used as evidence; the committed repository content was inspected directly. Product architecture, current marketing code, pricing contracts, roadmap state, and claim controls were reconciled before setting the GTM model.");
addTable(["Dimension", "Repository-backed baseline", "GTM consequence"], [
  ["Identity", "Company: Spine InnovTech. Legal entity: Spine InnovTech Private Limited. Product: SpineWorkspace.", "Use one company and one product ecosystem; avoid legacy IntegrateWise naming in launch material."],
  ["Platform", "Spine Intelligence Platform connects tools, assembles permitted context, and exposes explicit contracts.", "Sell authorized context and work outcomes, not infrastructure complexity."],
  ["Products", "Human Workbench and thirteen domain Workbenches sit on the shared Platform; adoption of any one is optional.", "Land with one domain and expand only after verified value."],
  ["Initial focus", "Account Success and Technical Account Success are the initial workflow focus.", "Concentrate founder sales, proof, content, and evaluation design here."],
  ["Public journey", "The product site has a controlled route contract and a focused Get started evaluation flow.", "Use existing routes; do not create campaign pages outside the canon process."],
  ["Commercial code", "Free, User Pro, Team and Organization presentation exists; deterministic pricing uses seats, sources, streams and proposals.", "Treat this as an implemented commercial hypothesis requiring canon and market validation."],
  ["Roadmap", "Business Context ingestion/synthesis remains active; host ecosystem and marketplace phases follow core work-loop proof.", "Lead with controlled evaluations, not a broad ecosystem availability claim."],
], [1700, 4140, 3520]);
h2("2.1 Commercial drift that must be resolved");
addTable(["Conflict", "Evidence in repository", "Required action"], [
  ["Pricing policy versus UI", "Marketing canon says pricing establishes no plans or prices; the pricing page and domain pricing contract display specific tiers and rates.", "Founder chooses the governing policy. Update canon, tests, UI, billing configuration and campaign claims together."],
  ["Workspace-first versus Platform-first", "Frozen marketing canon introduces the shared workspace first; current positioning code leads with Spine Intelligence Platform and Workbenches.", "Select one narrative hierarchy and propagate it through metadata, pages, tests and sales material."],
  ["Public spelling drift", "Some older marketing guidance uses Spine Workspace; current canon and positioning code use SpineWorkspace.", "Use SpineWorkspace in new public material and record the supersession explicitly."],
  ["Evidence freshness", "Readiness and gap documents span multiple dates and statuses; architectural definition is not production proof.", "Generate a dated claim matrix at release time. Do not reuse a stale readiness status as a launch claim."],
], [2000, 4040, 3320]);
callout("Operating rule", "The commercial plan can propose experiments and targets. It cannot override frozen public copy, make an unsupported availability claim, or turn a pricing constant into an approved market price.", "FFF4F6");

// 3
children.push(h1("3. Strategic thesis and business objectives"));
h2("3.1 Category and strategic wedge");
body("SpineWorkspace should occupy the category of a governed business-context and operational-KPI Platform with optional domain Workbenches. The demand thesis is integration-first: customers keep their existing applications and receive meaningful KPIs in a Spine Workbench or their own frontend. The product is not another mandatory destination, system of record, generic assistant, universal integration service, or autonomous-agent framework. It coordinates authorized source data, KPI semantics, permitted context, human work, AI preparation, decisions, execution evidence and continuity around the tools the organization already uses.");
addTable(["Market alternative", "Why customers choose it", "SpineWorkspace response", "Proof required"], [
  ["Manual meetings, spreadsheets and handoffs", "Flexible, familiar, no procurement", "Show one account decision with its context, evidence and outcome carried forward.", "Time saved, fewer missing facts, verified decision history."],
  ["Integration and workflow automation", "Moves data and triggers actions", "Lead with shared business context and role-aware work; integrations remain enabling infrastructure.", "A complete work loop, not a connector demonstration."],
  ["Suite copilots and AI assistants", "Embedded and easy to try", "Show cross-system context with human authority and separate continuity scopes.", "Permitted context parity and reviewable AI proposals."],
  ["Enterprise search and knowledge tools", "Find information across repositories", "Demonstrate work, decisions, outcomes and continuity—not only retrieval.", "Decision-to-outcome trace and later context reuse."],
  ["Custom internal dashboards", "Tailored to the business", "Offer domain Workbenches plus explicit APIs, SDKs and supported MCP surfaces.", "Faster evaluation and less custom context plumbing."],
  ["Customer-success point solutions", "Packaged workflows and benchmarks", "Win on continuity across account and technical work without forcing system replacement.", "Account and technical handoff with shared evidence."],
], [1900, 2100, 3020, 2340]);
h2("3.2 Business objectives");
addTable(["Horizon", "Business objective", "Evidence of success"], [
  ["First 90 days", "Prove a safe, useful evaluation around one account or technical decision.", "Six controlled evaluations; current claim matrix; activation and outcome traces; referenceable learning."],
  ["2027", "Establish a mixed but coherent revenue engine.", "Base target: 120 User Pro, 60 Team, six Organization customers and $423,888 exit ARR."],
  ["2028", "Make acquisition and expansion repeatable.", "Base scenario: approximately $1.993M exit ARR; positive retention cohorts; partner-sourced pipeline."],
  ["2029", "Scale the platform ecosystem without losing evidence discipline.", "Base scenario: approximately $5.822M exit ARR; multiple proven domains; controlled publisher ecosystem."],
], [1400, 3960, 4000]);
h2("3.3 North-star and guardrail metrics");
callout("North-star product metric", "Verified Work Loops per Weekly Active Organization: a business need or goal becomes contextual work, a reviewable decision or proposal, an authorized action where applicable, and a verified outcome that is re-ingested into continuity. Count only observed loops; never count a proposal, API success, or illustrative demo as a verified outcome.");
bullet("Commercial north star: net recurring revenue retained and expanded from activated customer cohorts.");
bullet("Trust guardrail: percentage of public claims linked to current release evidence; target 100%.");
bullet("Activation guardrail: no workspace is counted active from account creation alone.");
bullet("Delivery guardrail: implementation effort and third-party runtime cost are measured per customer before pricing scale-up.");

// 4
children.push(h1("4. Product and offer architecture"));
h2("4.1 What is sold");
addTable(["Offer layer", "Customer job", "Commercial role", "Boundary"], [
  ["Spine Intelligence Platform", "Connect authorized systems, assemble context, expose explicit contracts.", "Foundation for every offer; direct developer/platform sale when justified.", "Do not lead with internal modules or claim every interface is available."],
  ["Human Workbench", "Work across applications and canvases with shared context and a Twin.", "Core first-party experience and Team value surface.", "A Workbench consumes Platform services; it does not own a parallel backend."],
  ["Domain Workbenches", "Package role-aware work for a specific function.", "Land-and-expand product line; start with Account Success and Technical Account Success.", "Thirteen domains are an architecture, not thirteen immediate launch motions."],
  ["AI Workbench / Twin", "Investigate, explain, prepare work and surface proposals.", "Activation and frequency driver; supports human decisions.", "AI is not independent authority and does not auto-promote output into organizational truth."],
  ["Platform APIs, SDKs and supported MCP", "Consume context and capabilities in customer or host surfaces.", "Developer adoption and Organization expansion.", "Supported hosts, permissions and continuity require current proof."],
  ["Marketplace", "Discover and distribute connectors, plugins and capabilities.", "Later ecosystem leverage and partner distribution.", "A listing never grants installation, execution or production trust."],
], [1900, 2540, 2400, 2520]);
h2("4.2 Initial workflow packages");
addTable(["Package", "Starting situation", "Evaluation deliverable", "Conversion destination"], [
  ["Account Review Continuity", "An account review depends on fragmented CRM, support, documents and prior decisions.", "One account, authorized evidence, assembled review context, AI-prepared next step, human decision and outcome record.", "Account Success Team; Organization when multiple roles, controls or domains are required."],
  ["Renewal Decision", "A renewal or risk decision lacks a reliable shared history.", "A decision-centered evaluation with goals, stakeholders, evidence, proposal, approval where needed, and follow-through.", "Account Success Team with expansion into Sales or RevOps only after release."],
  ["Technical Escalation", "A technical account issue crosses support, engineering, contracts and customer history.", "One escalation with permitted context, ownership, prepared action and verification requirements.", "Technical Account Success Team; Organization for broader technical operations."],
  ["Continuity Handoff", "Account or technical ownership changes and the story must be rebuilt.", "A handoff that preserves authorized context, decisions, open work and outcome history.", "Cross-functional Team expansion after verified use."],
], [1900, 2540, 2880, 2040]);
h2("4.3 Offer ladder");
bullet("Start: a focused Get started evaluation around one account and a decision that matters.");
bullet("Individual: User Pro for a personal workspace and Twin, only when self-serve identity and source access are released.");
bullet("Team: shared work, approvals and continuity for a domain team, with included capacity and transparent expansion.");
bullet("Organization: custom annual agreement for security, integration, scale, administration and support requirements that are actually supported.");
bullet("Platform: explicit contracts for customer-built frontends and supported hosts, sold against a technical outcome rather than module count.");
bullet("Ecosystem: partner and publisher distribution after installation, evidence, compatibility and settlement controls are proven.");
h2("4.4 Productized Platform Services led by integration expertise");
body("The founder's integration background becomes a visible delivery advantage, not a hidden implementation dependency. Platform Services give buyers a clear path from disconnected applications to meaningful KPIs in the consumption surface they choose. Every service ends with a reusable Platform configuration and a subscription conversion decision, rather than a permanent bespoke project.");
addTable(["Service", "Scope and deliverable", "Acceptance evidence", "Subscription conversion"], [
  ["Integration & KPI Assessment", "Two-week fixed-scope source inventory, role and business-model discovery, KPI definitions, lineage map, feasibility and value baseline.", "Approved source matrix; KPI formulas; owner; refresh need; current capability classification; implementation plan.", "Recommended User Pro, Team, Organization or Platform path."],
  ["Source Integration Sprint", "Authorize and activate the agreed sources; normalize and link the records required by the initial workflow.", "Observed source read; tenant scope; provenance; freshness; failure behavior; independent readback where applicable.", "Activates the sources included in the target subscription."],
  ["KPI Activation Sprint", "Configure business-model- and role-aware KPIs such as renewal coverage, adoption, integration health, utilization or delivery margin.", "Formula, source lineage, sample reconciliation, owner, threshold and operating cadence.", "Team or Organization recurring operational intelligence."],
  ["Workbench or Frontend Enablement", "Expose the same authorized KPI and context contract through a Spine Workbench or the customer's own frontend using released APIs / SDKs / MCP.", "Reader parity, permission behavior, empty and stale states, responsive acceptance and no duplicate backend.", "Platform consumption plus optional Workbench subscription."],
  ["Managed KPI & Continuity Operations", "Recurring source-health review, KPI reconciliation, schema change handling, model-cost review and outcome reporting.", "Monthly evidence pack, incident history, freshness, usage and value review.", "Organization renewal and expansion; separately priced managed service."],
], [1850, 3200, 2630, 1680]);
callout("Service boundary", "Sell a reusable integration and KPI system, not undocumented custom labor. Fixed scope, named source owners, explicit KPI formulas, acceptance evidence and a subscription handoff are mandatory. Any unsupported source, frontend or execution requirement is disclosed before the statement of work is signed.");

// 5
children.push(h1("5. Market focus and ideal customer profile"));
h2("5.1 Beachhead segment");
body("The beachhead is English-speaking B2B SaaS and technology-enabled service organizations with approximately 50–500 employees, active account or technical-success teams, and consequential work spread across CRM, support, project, document and communication systems. Initial design-partner sourcing should use the founder's Salesforce, integration and customer-success network in India and globally before broad outbound.");
addTable(["ICP attribute", "Strong fit", "Weak fit / disqualifier"], [
  ["Workflow", "Recurring account reviews, renewal decisions, escalations or handoffs with measurable business impact.", "One-off ETL, generic chat, or a request for autonomous writes without review."],
  ["System landscape", "At least three relevant source systems and an existing host or connector estate.", "No accessible source system, no owner, or data access cannot be authorized."],
  ["Champion", "Head of Account Success, VP Customer Success, Technical Account leader, COO, RevOps or integration leader.", "An interested user with no operational owner or path to an economic buyer."],
  ["Technical readiness", "A named technical owner can authorize sources and participate in verification.", "Security or platform dependencies make an evaluation impossible within the agreed window."],
  ["Value hypothesis", "A decision, renewal, escalation or handoff has visible time, revenue or risk value.", "No baseline, no success criterion, or value depends on unsupported capabilities."],
  ["Buying path", "Team purchase or Organization agreement can be scoped after evaluation.", "Procurement requires unavailable certifications, residency, hosting or service levels."],
], [1850, 3970, 3540]);
h2("5.2 Priority segments");
addTable(["Priority", "Segment", "Entry workflow", "Why now"], [
  ["P1", "B2B SaaS with dedicated Account Success", "Renewal decision and account review", "Recurring value, clear champion, measurable account context and expansion path."],
  ["P1", "Technology services with Technical Account Success", "Technical escalation and continuity handoff", "Founder-market credibility and complex cross-system evidence."],
  ["P2", "Salesforce-centric, integration-heavy organizations", "Account and technical work across existing tools", "Strong founder network and host-controlled / host-connected relevance."],
  ["P2", "AI-forward teams already using supported hosts", "Shared context and reviewable proposals", "Shorter education cycle; continuity and authority are immediate concerns."],
  ["Later", "Sales, Finance, Operations and other domains", "Specific evaluation only", "Repository canon treats these as evaluation conversations, not general availability."],
], [900, 2900, 2600, 2960]);
h2("5.3 Buying committee");
addTable(["Participant", "Primary concern", "Message", "Required asset"], [
  ["Economic buyer: COO, CEO, VP CS", "Revenue, retention, delivery risk and operating leverage", "Start with one consequential decision and prove a repeatable operating loop.", "One-page value case and commercial scope."],
  ["Champion: Account or Technical Success leader", "Prepared work, account history, handoffs and adoption", "Keep the business story and the next step together without replacing source systems.", "Workflow demo and evaluation charter."],
  ["Technical owner: CTO, IT, architect", "Identity, authorization, source control, reliability and integration effort", "Use explicit contracts and tenant-scoped authority; distinguish discovery from execution.", "Architecture brief, security FAQ and evidence trace."],
  ["End user: CSM, TAM, operations lead", "Less assembly work and fewer lost decisions", "Open a role-aware workspace with prepared context and reviewable AI assistance.", "Role-based walkthrough and activation checklist."],
  ["Security / legal / procurement", "Data handling, terms, liability, subprocessors and exit", "State only verified controls and limitations; make unsupported requirements visible early.", "Current control matrix, DPA set and procurement FAQ."],
], [1850, 2400, 3050, 2060]);
h2("5.4 Market-sizing discipline");
body("Do not use a top-down AI or integration TAM as an operating substitute. Build a named serviceable account universe from real account data: geography, business model, domain team, source stack, host usage, champion accessibility, technical fit and procurement feasibility. The 2027 sales target requires 240 named accounts worked through the year, not an unverified claim about a multi-billion-dollar market.");
bullet("Universe build: 500 candidate accounts researched; 240 accepted into the annual named-account plan.");
bullet("Evidence fields: source URL or internal observation, account owner, last verification date, workflow hypothesis and disqualification reason.");
bullet("Segment review: monthly for the first two quarters, then quarterly; no vertical expansion until the first wedge has repeatable activation and conversion.");

// 6
children.push(h1("6. Positioning and message system"));
callout("Canonical principle", "Source systems stay authoritative. Authority stays with people. Context stays with the work.");
body("The current positioning code leads with: “One platform for governed business context. Workbenches built on top of it.” The frozen marketing canon also protects: “Humans govern the business. AI helps the work.” This plan does not rewrite either statement. The founder decision in Section 2 determines which hierarchy governs campaign execution.");
h2("6.1 Message hierarchy for the initial wedge");
addTable(["Level", "Message", "Proof / qualification"], [
  ["Why care", "Keep your applications. Get the operational KPIs your team cannot reliably see across them today.", "Start with a KPI gap and its current manual assembly cost; no measured outcome implied."],
  ["What changes", "The Platform connects authorized sources and computes business-model- and role-aware KPIs for a Spine Workbench or the customer's own frontend.", "Show actual authorized source access, KPI lineage and the resulting projection or API response."],
  ["Why SpineWorkspace", "One Platform serves integration, KPI semantics, context, optional Workbenches, AI preparation, human authority and continuity.", "Demonstrate context parity, reviewable proposals and a later handoff using the same context."],
  ["How it works", "Connect, assemble context, reason and prepare, approve where required, execute, verify and continue.", "Name the current release state for every step; omit unavailable steps from live claims."],
  ["What to do", "Get started with a focused evaluation; walk through the illustrative example first.", "The demo remains visibly labeled as fictional or illustrative."],
], [1500, 4780, 3080]);
h2("6.2 Message by audience");
addTable(["Audience", "Lead", "Supporting points", "CTA"], [
  ["Account Success", "Keep the account story, decision and next step together.", "Renewal context; evidence-backed preparation; continuity across ownership changes.", "Evaluate one account review."],
  ["Technical Account Success", "Carry technical context from escalation through verified resolution.", "Customer history; architecture evidence; bounded next action; handoff continuity.", "Evaluate one technical escalation."],
  ["Founder / COO", "Turn existing application data into meaningful operating KPIs and continuous work.", "Business-model-aware metrics; no forced system replacement; any authorized frontend; domain expansion.", "Book an Integration & KPI Assessment."],
  ["CTO / Architect", "Integrate once and serve the same authorized KPIs and context to every permitted surface.", "Tenant scope; source authority; KPI lineage; APIs / SDKs / supported MCP; no duplicate backend.", "Request a Platform Services assessment."],
  ["Individual operator", "Prepare work with your tools, context and Twin in one personal workspace.", "User Pro value; personal continuity; controlled sharing.", "Start only when self-serve is released."],
], [1650, 2900, 3250, 1560]);
h2("6.3 Proof strategy");
bullet("Customer Zero is the first proof environment. Publish the workflow, evidence and limitations—not an implied external customer result.");
bullet("Use the founder's $8 million renewal story only as founder experience, never as a SpineWorkspace customer case study.");
bullet("Create three evidence assets before scale: an Account Success loop, a Technical Account Success loop, and a continuity handoff with before/after baseline.");
bullet("Every case study records baseline, scope, time window, sources, human effort, observed result and unresolved limitations.");
bullet("Illustrative interfaces retain the approved fictional-account qualification. Product screenshots must reflect shipped behavior and contain no sensitive data.");
h2("6.4 Objection handling");
addTable(["Objection", "Response", "Do not say"], [
  ["“We already have AI in our tools.”", "The evaluation tests shared context, decisions and continuity across the workflow—not another isolated assistant.", "“Other AI has no context.”"],
  ["“We already have integrations.”", "SpineWorkspace uses authorized connections as inputs to business work; the differentiator is the continuous work loop.", "“We replace your integration stack.”"],
  ["“Is this another system of record?”", "No. Existing source systems retain their records; the Platform assembles permitted context and work evidence.", "“Spine becomes the universal source of truth.”"],
  ["“Can the AI act autonomously?”", "Consequential actions follow policy, required human approval and verification. Availability depends on current release evidence.", "“Fully autonomous execution is generally available.”"],
  ["“Will this work with our host?”", "Check the supported route, permissions and current evidence before committing.", "“Any host, connector or model is supported.”"],
], [2200, 4720, 2440]);

// 7
children.push(h1("7. Business and revenue model"));
h2("7.1 Revenue architecture");
addTable(["Revenue stream", "Buyer and motion", "Value metric", "2027 role"], [
  ["User Pro subscription", "Individual operator; self-serve", "Per user with included sources, streams and proposals", "Product-led entry and individual proof; target 120 customers."],
  ["Team subscription", "Domain team; self-serve or sales-assisted", "Workspace base + included seats + controlled capacity expansion", "Core recurring engine; target 60 customers."],
  ["Organization agreement", "Cross-functional or higher-control organization; founder-led", "Custom annual scope based on seats, domains, deployment, support and verified requirements", "High-trust revenue and proof; target six agreements."],
  ["Platform consumption", "Developer, platform owner or customer-built frontend", "Explicit contracted usage and operational work where released", "Expansion path; no broad usage claim before metering and cost attribution."],
  ["Platform Services", "Buyers needing integration, KPI modeling or frontend enablement", "Fixed-scope assessment, source activation, KPI sprint, frontend delivery and managed operations", "Founder-led services wedge and subscription conversion; prevent unpriced delivery from hiding in SaaS."],
  ["Marketplace economics", "Partners and publishers", "Revenue share only after distribution and settlement controls", "Later option, not a 2027 dependency."],
], [1800, 2320, 2750, 2490]);
h2("7.2 Land-and-expand logic");
addTable(["Stage", "Commercial event", "Product evidence", "Expansion trigger"], [
  ["Land individual", "User Pro", "Personal context assembly and repeated prepared work", "User invites collaborators or requires shared approvals."],
  ["Land team", "Team domain subscription", "Five-person shared workflow, activated sources and recurring use", "Additional seats, streams, proposal packs or a second domain."],
  ["Land Organization", "Custom annual agreement", "Multiple roles, controls, integration needs and a verified high-value loop", "More domains, business units, hosts, environments or support scope."],
  ["Expand platform", "Contracted APIs / SDKs / supported MCP use", "Customer-built or host-based consumption with tenant evidence", "Operational work volume and additional frontends."],
], [1700, 2300, 3000, 2360]);
h2("7.3 Gross-margin model");
body("Margin is calculated per customer cohort, not assumed from a SaaS benchmark. Subscription gross profit excludes product engineering and acquisition spend but includes the cost to serve: hosting, database, model inference, connector/OAuth providers, execution infrastructure, observability, support and recurring customer-specific delivery.");
addTable(["Cost line", "Required attribution", "Pricing decision it informs"], [
  ["Model inference", "Per workspace, Twin proposal, agent run and model route", "Included proposal pool and pack price."],
  ["Sync and source access", "Per source, stream, frequency, data volume and third-party charge", "Included sources, stream overage and real-time delta."],
  ["Execution and verification", "Per governed action, readback, reconciliation and retry", "Organization scope and operational-work metering."],
  ["Support and solutions", "Hours per activation, month and workflow", "Team versus Organization boundary and services fee."],
  ["Infrastructure", "Tenant, workspace, environment and deployment profile", "Minimum viable subscription and hosting surcharge."],
], [2000, 3880, 3480]);
callout("Scale rule", "Do not scale a tier until realized gross margin and support effort are visible by cohort. Target at least 70% subscription gross margin during controlled rollout and at least 80% at scale; these are management targets, not current results.");

// 8
children.push(h1("8. Packaging, pricing and billing strategy"));
h2("8.1 Implemented commercial architecture");
body("The repository contains deterministic USD pricing logic and public React pricing components. The following records what is implemented, not a new recommendation or confirmation that the prices are canon-approved for publication.");
addTable(["Tier", "Implemented price", "Included capacity", "Commercial purpose"], [
  ["Free", "$0 / month", "1 seat; 2 sources; 1 stream; 25 Twin proposals / month", "Low-friction evaluation and individual activation, if released."],
  ["User Pro", "$19 / month; $15.20 monthly equivalent annually", "1 seat; 5 sources; 3 streams; 250 Twin proposals / month", "Personal workspace and Twin."],
  ["Team", "$249 / month; $199.20 monthly equivalent annually", "5 seats; 15 sources; 10 streams; 1,500 Twin proposals / month", "Shared work, approvals and continuity."],
  ["Team expansion", "$29 / additional seat / month; annual rate $23.20", "Standard stream $8; real-time stream $10; real-time upgrade delta $2; 1,000-proposal pack $20; annual rates discounted 20%", "Transparent capacity expansion after included allowances."],
  ["Design Partner preview", "$149 / month for six months, eligibility approval", "Team preview; monthly terms; annual discount does not stack", "Controlled cohort learning; not a generally available promise."],
  ["Organization", "Custom annual agreement", "Custom seat, volume, security and integration scope", "High-control and multi-team requirements, subject to evidence."],
], [1500, 2200, 3320, 2340]);
h2("8.2 Pricing decision required before launch");
callout("Blocking conflict", "The frozen Marketing Canon states that the pricing page does not establish plans, prices, trials, discounts or billing metrics. The current pricing page and solution panels display Free, User Pro, Team and specific prices. The founder must either approve the public pricing architecture and update the canon and tests, or restore evaluation-only presentation. The plan must not silently choose for the business.", "FFF4F6");
addTable(["Decision option", "Use when", "Advantages", "Costs / controls"], [
  ["A. Publish implemented tiers", "Self-serve identity, activation, billing, support and claim evidence are ready", "Transparent conversion; enables product-led growth and price testing", "Canon update; billing reconciliation; honest availability; support and margin controls."],
  ["B. Evaluation-only pricing", "External evidence and activation remain controlled", "Matches controlled beta; allows value discovery before price commitment", "Slower self-serve learning; every deal needs commercial handling."],
  ["C. Hybrid", "User Pro / Team are released in limited cohorts but Organization remains scoped", "Supports learning while limiting delivery risk", "Eligibility and availability must be explicit; no hidden gate or false CTA."],
], [1900, 2660, 2350, 2450]);
h2("8.3 Packaging recommendations");
bullet("Keep one pricing kernel across domains. Domain Workbenches change workflow, content and included templates—not the underlying arithmetic—until domain economics justify a difference.");
bullet("Present base subscription and seats first. Show sources, streams and proposals as included capacity with a calculator; avoid making buyers decode five meters before understanding the offer.");
bullet("Deduplicate connected sources by stable workspace, provider and external instance identity, as the implemented contract already does.");
bullet("Make included usage, overage, real-time upgrades, annual discount and proposal packs deterministic and testable. Never introduce an unbounded bill without a customer-visible threshold.");
bullet("Keep Organization custom. Build its price floor from delivery effort, runtime cost, support, deployment and risk—not an arbitrary enterprise multiplier.");
bullet("Do not offer Free broadly until activation, support cost, abuse controls and upgrade paths are measured. Free is a distribution decision, not a default tier requirement.");
h2("8.4 Pricing research plan");
addTable(["Experiment", "Sample / window", "Method", "Decision output"], [
  ["Problem and alternative interviews", "20 qualified buyers; weeks 1–4", "Document current workflow cost, next-best alternative and value of a verified result", "Value hypothesis and must-have proof."],
  ["Van Westendorp", "At least 30 qualified respondents after problem interviews", "Too cheap, bargain, expensive and too expensive questions by motion", "Acceptable range for User Pro and Team; do not mix Organization responses."],
  ["MaxDiff packaging", "Same qualified research cohort", "Rank seats, sources, sync frequency, proposals, approvals, APIs, support and administration", "Feature placement and included-capacity design."],
  ["Design Partner cohort", "Up to six eligible teams; six months", "Test the implemented $149 preview only after canon approval", "Activation, conversion, support burden and willingness to convert."],
  ["Team price test", "Two matched cohorts after release", "Test presentation and annual commitment before frequent price changes", "Conversion, realized ARR, discount sensitivity and gross margin."],
  ["Organization cost floor", "Every supported evaluation", "Measure engineering, solutions, runtime, support and procurement effort", "Minimum annual agreement and services boundary."],
], [1900, 1900, 3360, 2200]);
h2("8.5 Billing and revenue operations");
bullet("Reconcile public pricing, billing plan records, entitlement enforcement, usage metering, invoices and customer-facing receipts before accepting payment.");
bullet("Use one provider-neutral billing boundary. Provider selection is an implementation decision after geography, tax, recurring collection, usage and invoicing requirements are confirmed.");
bullet("Separate subscription entitlements from evidence that a capability is usable. Payment must never make an unavailable connector or unsupported execution path appear active.");
bullet("Track credits, included allowances, overage and annual discounts in integer minor currency units; preserve idempotent webhooks and auditable entitlement changes.");
bullet("Offer annual Organization invoices and fixed-scope services only with explicit acceptance, renewal, cancellation, tax and support terms.");
h2("8.6 Internal Platform Services price hypotheses");
body("These ranges are for controlled customer testing and delivery modeling only. They are not approved website prices. Final rates require source complexity, founder delivery capacity, partner alternatives and willingness-to-pay evidence.");
addTable(["Service", "Internal test range", "Scope control", "Target delivery gross margin"], [
  ["Integration & KPI Assessment", "$3,000–$7,500 fixed fee", "Two weeks; up to three source families; three KPI definitions; one consumption-surface recommendation.", "At least 50% while founder-led; credit no more than 50% against a later annual agreement."],
  ["Source Integration Sprint", "$7,500–$20,000 fixed fee", "Named sources and objects; no unlimited connector work; change requests priced separately.", "At least 55% with reusable mappings and acceptance evidence."],
  ["KPI Activation Sprint", "$10,000–$25,000 fixed fee", "Four to six weeks; agreed KPI formulas, lineage, reconciliation and one role workflow.", "At least 60% after the first two repeatable implementations."],
  ["Customer Frontend Enablement", "$8,000–$20,000 fixed fee", "Released contract consumption and acceptance tests; no custom backend or duplicate memory.", "At least 60%; partner-delivered where possible."],
  ["Managed KPI & Continuity Operations", "$2,000–$10,000 / month", "Named sources, KPIs, response window, monthly evidence and excluded incident scope.", "At least 65%; reprice when source or support scope changes."],
], [2200, 1800, 3560, 1800]);

// 9
children.push(h1("9. GTM architecture and launch gates"));
h2("9.1 Sequenced motions");
addTable(["Motion", "Audience", "Primary CTA", "Release condition"], [
  ["Customer Zero proof", "Internal operating team", "Complete and evidence the work loop", "Current claim matrix and reproducible traces."],
  ["Controlled evaluation", "Account Success and Technical Account Success teams", "Get started with one account / decision", "Real identity, authorized sources, supported projection and human review path."],
  ["Sales-assisted Team", "Five-person domain teams", "Activate a Team domain Workbench", "Repeatable onboarding, support, billing and included-capacity controls."],
  ["Organization", "Multi-role and higher-control buyers", "Scope an annual Organization agreement", "Security, deployment, support and outcome evidence matched to the contract."],
  ["Self-serve Free / User Pro", "Individual operators", "Start free or start User Pro", "Public pricing decision, reliable signup, source activation, billing and lifecycle instrumentation."],
  ["Marketplace / partner scale", "Developers, hosts, service partners and publishers", "Discover, install or publish", "Installable listings, trust tiers, compatibility, authorization, readback and settlement controls."],
], [1900, 2360, 2350, 2750]);
h2("9.2 Launch gate register");
addTable(["Gate", "Required evidence", "Owner", "Spend / claim released"], [
  ["G0. Canon", "Naming, narrative hierarchy, pricing policy, routes and campaign copy approved; guard tests updated.", "Founder + Marketing", "Internal preparation only."],
  ["G1. Runtime", "Current identity, tenant scope, authorized source access, projection, proposal, approval, execution and verification states classified.", "Engineering", "Only verified or explicitly limited claims."],
  ["G2. Customer Zero", "One Account Success and one Technical Account Success loop reproduced with evidence and limitations.", "Product + Customer Zero", "Controlled outbound and founder content."],
  ["G3. Evaluation", "Six external evaluations completed; activation, effort, conversion and objections recorded.", "Founder + Solutions", "Case-study development and small partner tests."],
  ["G4. Controlled beta", "Billing, entitlement, support, incident response, cancellation and customer acceptance proven for released tiers.", "Product + Operations", "Team sales and limited design-partner cohort."],
  ["G5. Self-serve", "Reliable signup-to-activation, lifecycle email, attribution, abuse controls and support economics.", "Growth + Engineering", "Free / User Pro launch and capped paid tests."],
  ["G6. Scale", "Three consecutive cohorts meet activation, conversion, retention and gross-margin thresholds.", "Founder + Finance + GTM", "Base budget tranches and expanded channels."],
], [1350, 4310, 1650, 2050]);
h2("9.3 2027 channel allocation by sourced pipeline");
addTable(["Source", "Target share", "Role", "Scale rule"], [
  ["Founder network and direct outbound", "40%", "Initial evaluations, discovery and Organization agreements", "Continue while meeting and qualification rates hold; document every sequence."],
  ["Partners and ecosystem", "25%", "Trusted referral, host-connected evaluations and implementation capacity", "Scale only with sourced pipeline and partner activation evidence."],
  ["Owned content and organic", "20%", "Education, proof, search and nurture", "Tie content to evaluations and activation, not traffic alone."],
  ["Community and focused events", "10%", "Account / technical-success peer trust and live workflow reviews", "Small repeated formats before sponsorships."],
  ["Paid validation", "5%", "High-intent message and conversion testing", "Capped tests after G5; no broad awareness spend."],
], [2200, 1300, 3300, 2560]);

// 10
children.push(h1("10. Demand generation and marketing plan"));
h2("10.1 Marketing objective and campaign idea");
callout("Campaign platform", "Existing apps. Meaningful KPIs. Your surface. Lead every campaign with the operational gap between the applications a customer already owns and the KPI or decision they need. Then show that Spine Platform can serve the complete integration, KPI, context and consumption requirement without forcing a frontend migration.");
addTable(["Objective", "2027 target", "Measurement"], [
  ["Create qualified evaluation demand", "96 first meetings and 48 qualified opportunities for Account Success / Technical Account Success", "CRM source, meeting outcome and qualification score."],
  ["Create Organization pipeline", "24 supported evaluations and six Organization agreements", "Signed evaluation charter, activation evidence and agreement date."],
  ["Build Team demand", "240 Team starts, 120 activated Team workspaces and 60 paying Team customers", "Product analytics, entitlement and billing reconciliation."],
  ["Build individual demand", "1,200 Free workspaces, 360 activated and 120 User Pro customers after G5", "Self-serve cohort funnel; exclude internal and test accounts."],
  ["Establish founder authority", "Two substantial integration / KPI assets per month and three founder posts per week", "Qualified replies, evaluation attribution and assisted pipeline—not impressions alone."],
], [2350, 3650, 3360]);
h2("10.2 Channel strategy");
addTable(["Channel", "Why it fits", "Cadence / format", "Effort", "Budget logic"], [
  ["Founder-led LinkedIn", "Integration and account operators trust specific operating experience.", "Three posts weekly: KPI teardown, integration pattern, evaluation learning.", "Medium", "Primarily founder time; design support only after message fit."],
  ["Existing website and insights", "The controlled route system already supports Platform, Integration, Intelligence, Solutions and evaluation.", "Two deep assets monthly; improve existing routes before adding pages.", "High", "20% of base budget with website and core content."],
  ["Technical and operator newsletters", "Nurture complex purchases over a longer evaluation cycle.", "Biweekly: one KPI problem, one source pattern, one proof or limitation.", "Medium", "Owned distribution; measure replies and evaluation conversion."],
  ["Live workflow clinics", "Buyers need to see source lineage, KPI logic and consumption options.", "Monthly small-group Account Review or Technical Escalation clinic after G2.", "High", "Community / events allocation; no large sponsorship initially."],
  ["Partner referral and co-content", "Integration consultants, RevOps agencies and host communities already own trust.", "One co-hosted clinic or teardown per partner per quarter.", "Medium", "10% partner development; pay for sourced outcomes only under agreed terms."],
  ["High-intent search", "Capture integration, KPI and cross-system workflow demand after message fit.", "Two capped landing-message tests using existing approved routes.", "Medium", "10% paid validation, released only after G5."],
  ["Communities", "Salesforce, customer success, RevOps, MCP and integration groups contain concentrated expertise.", "Answer problems weekly; contribute patterns without product-first posting.", "Medium", "Time and small event costs; no undisclosed promotion."],
], [1600, 2680, 2420, 850, 1810]);
h2("10.3 Content pillars");
addTable(["Pillar", "Buyer question", "Example assets", "Conversion path"], [
  ["Meaningful KPI systems", "Which KPI matters, how is it defined and can we trust it?", "Renewal-coverage teardown; utilization formula guide; KPI lineage checklist.", "Integration & KPI Assessment."],
  ["Integration without replacement", "Can we keep our systems and still get one operating view?", "Salesforce + support + document architecture; source-authority patterns; build-versus-buy analysis.", "Platform Services evaluation."],
  ["Any authorized frontend", "Can our own application consume the result?", "KPI API walkthrough; Workbench versus customer-frontend decision guide; reader-parity checklist.", "Technical evaluation."],
  ["Account and technical continuity", "Can context survive a review, escalation or handoff?", "Account Review example; Technical Escalation example; continuity-handoff field guide.", "Account / Technical Success evaluation."],
  ["Evidence-led AI operations", "Can AI prepare work without becoming authority?", "Proposal anatomy; approval and verification states; memory-scope explainer.", "Controlled demo and technical review."],
], [1850, 2400, 3150, 1960]);
h2("10.4 Website and route plan");
bullet("Use the existing homepage and Platform pages to explain integration, business context, intelligence, Workbench and consumption choices within the approved narrative.");
bullet("Use /platform/integration and /platform/intelligence as the initial destinations for Platform Services campaigns, with /get-started as the focused evaluation CTA.");
bullet("If a dedicated /platform/services page is approved, update the canonical route contract, route content, navigation, sitemap, redirects, metadata and marketing guard tests in the same change.");
bullet("Keep /demo visibly illustrative. Use authentic release screenshots only when they match shipped behavior and contain no sensitive data.");
bullet("Build service pages around deliverables, acceptance evidence and customer ownership of source systems; avoid vague “digital transformation” language.");
bullet("Measure CTA submission acceptance at the monitored destination. A network or CORS failure must never display false success.");
h2("10.5 Platform Services site architecture");
addTable(["Page / module", "Required content", "Proof standard"], [
  ["Services overview", "Assessment, Source Integration, KPI Activation, Frontend Enablement and Managed Operations; who each is for; expected outputs.", "No route addition until canon approval; service availability and scope must be operationally true."],
  ["Integration & KPI Assessment", "Two-week process, required inputs, source and KPI matrix, value baseline and next-step decision.", "Show a sanitized sample assessment labeled as such."],
  ["Consumption options", "Spine Workbench, customer frontend, APIs, SDKs and supported MCP; when to choose each.", "Publish only released interfaces and supported host routes."],
  ["Founder delivery credibility", "Integration architecture and customer-success experience, relevant patterns and point of view.", "Personal experience is not presented as a SpineWorkspace customer result."],
  ["Evaluation form", "Business model, role, KPI gap, source systems, desired consumption surface, timeline and technical owner.", "Monitored destination, durable acceptance result and honest failure state."],
], [2050, 4460, 2850]);
h2("10.6 Nurture sequence");
addTable(["Touch", "Timing", "Subject / purpose", "CTA"], [
  ["1. Diagnostic", "Immediately after opt-in", "The five inputs required to define a trustworthy cross-system KPI", "Reply with the KPI and sources."],
  ["2. Lineage", "Day 3", "Why a KPI without source, owner and freshness is only a number", "Use the KPI definition checklist."],
  ["3. Surface choice", "Day 7", "Workbench or your own frontend: choose the consumption surface after the contract", "Review the decision guide."],
  ["4. Workflow proof", "Day 12", "One account review or technical escalation, with evidence and limitations", "Walk through the example."],
  ["5. Commercial scope", "Day 18", "What a fixed-scope Integration & KPI Assessment includes", "Request an assessment."],
  ["6. Close the loop", "Day 30", "Outcome, reconciliation and the next operating review", "Book a 30-minute working session."],
], [900, 1300, 4960, 2200]);

// 11
children.push(h1("11. Founder-led sales and evaluation motion"));
h2("11.1 Sales thesis");
body("The founder sells integration clarity and operational KPI outcomes before selling a broad platform vision. The first conversation starts with the customer's existing applications and the KPI or decision that is slow, disputed or invisible. The proposal then selects the smallest complete service and subscription path that can prove value.");
h2("11.2 Pipeline stages and exit criteria");
addTable(["Stage", "Exit criterion", "Required record", "Target conversion"], [
  ["Named account", "ICP fit and workflow hypothesis recorded; owner assigned.", "Account evidence, source stack, champion hypothesis and last verification.", "240 accounts worked in 2027."],
  ["Discovery complete", "Current KPI assembly, source systems, decision owner and value baseline documented.", "Discovery scorecard and quantified current process.", "96 first meetings."],
  ["Qualified opportunity", "Score at least 70 / 100, economic path and technical owner present.", "Qualification score, pain, timing, procurement constraints and disqualifiers.", "48 qualified opportunities."],
  ["Scoped evaluation", "One workflow, KPI definitions, sources, consumption surface and acceptance evidence agreed.", "Signed evaluation charter and commercial scope.", "24 supported evaluations."],
  ["Evaluation active", "Real identity and authorized source path established; no fixture presented as live.", "Activation log, source evidence, issues and weekly success review.", "Target at least 75% of scoped evaluations activate."],
  ["Value review", "Acceptance criteria reviewed; baseline versus observed result and limitations documented.", "Value report, delivery cost, customer decision and reference permission.", "Six Organization agreements; Team conversions tracked separately."],
  ["Subscription / expansion", "Billing, entitlement, support and success plan match the released scope.", "Agreement, invoice, entitlement and onboarding handoff.", "Renewal and expansion by cohort."],
], [1650, 3330, 2900, 1480]);
h2("11.3 Discovery questions");
bullet("Which five applications hold the records for this account, escalation or operating KPI?");
bullet("Which KPI is currently disputed, delayed or manually assembled? Who owns its formula and who acts on it?");
bullet("How is the KPI produced today, how often, by whom, and what decision is delayed when it is wrong?");
bullet("Would the result be more useful in a Spine Workbench, your existing frontend, an AI host, or several surfaces? Why?");
bullet("Which source permissions, host connections and tenant boundaries already exist? Who can authorize them?");
bullet("What must be observed for you to call an evaluation useful: source lineage, KPI reconciliation, a proposal, an approval, an action, or a verified outcome?");
bullet("What security, procurement, deployment and support requirements could prevent purchase even if the workflow works?");
h2("11.4 Founder-led outbound sequence");
addTable(["Timing", "Touch", "Content", "Success signal"], [
  ["Day 1", "Account research + email", "A specific KPI or handoff hypothesis tied to the recipient's systems and role.", "Reply with correction or current process."],
  ["Day 3", "LinkedIn connection", "No pitch; reference the integration / KPI pattern.", "Connection and profile engagement."],
  ["Day 5", "Value asset", "Send a relevant KPI lineage checklist or account-review teardown.", "Asset use or question."],
  ["Day 8", "Working hypothesis", "Sketch source → KPI → Workbench / customer frontend flow in five lines.", "Technical or operational reply."],
  ["Day 12", "Founder experience", "Share a relevant integration lesson without claiming a product result.", "Peer-to-peer discussion."],
  ["Day 16", "Evaluation invitation", "Offer a fixed-scope assessment with named outputs and no migration requirement.", "Assessment call booked."],
  ["Day 22", "Close file", "Ask whether to close, revisit at a dated trigger, or route to another owner.", "Clear status and next trigger."],
], [1100, 1900, 4300, 2060]);
h2("11.5 Services-to-subscription bridge");
addTable(["Step", "Commercial action", "Customer outcome", "SpineWorkspace asset retained"], [
  ["Assess", "Fixed-scope Integration & KPI Assessment", "Agreed KPI definitions, sources, value baseline and delivery plan", "Qualified requirements and reusable discovery template."],
  ["Activate", "Source Integration and KPI Activation Sprints", "Observed source reads and reconciled KPI output", "Reusable mappings, KPI contract and evidence."],
  ["Render", "Workbench or Frontend Enablement", "The same authorized result in the chosen surface", "Versioned contract and reader-parity checks."],
  ["Operate", "Team / Organization subscription plus optional managed service", "Recurring KPI use, operating review and outcome continuity", "Subscription revenue, telemetry and retention baseline."],
  ["Expand", "Additional role, KPI, source, domain or frontend", "Broader operational intelligence without rebuilding the backend", "Net revenue expansion and partner-repeatable package."],
], [1200, 2500, 2960, 2700]);

// 12
children.push(h1("12. Product-led and self-serve motion"));
h2("12.1 Self-serve role");
body("Self-serve is a later accelerator, not a workaround for incomplete runtime proof. Free and User Pro should help an individual experience one authorized source-to-KPI or source-to-context workflow, understand the value, and invite a team. Team self-serve should convert only when shared work, billing, entitlements, support and source activation are reliable.");
h2("12.2 Activation definition");
callout("Activated workspace", "A real authenticated principal in an authorized tenant/workspace completes one released source-authorized read, sees one non-empty role-relevant projection or KPI with source lineage, reviews one Twin proposal or prepared next step where available, and returns for a second meaningful session within fourteen days. Internal, seed, test and illustrative accounts are excluded.");
addTable(["Funnel event", "Required properties", "Failure state to preserve"], [
  ["Workspace created", "Account ID, workspace ID, source, campaign, business model, role and created-at", "Creation does not imply activation."],
  ["Source authorization started", "Provider, host route, tenant, subject and timestamp", "Abandoned, denied and unsupported remain distinct."],
  ["Source read observed", "Connection identity, scope, evidence timestamp, freshness and object coverage", "OAuth success without a read is not connected value."],
  ["KPI / projection viewed", "KPI or view ID, role, source revision, lineage availability and surface", "Empty, stale, partial and illustrative states are visible."],
  ["Proposal reviewed", "Proposal ID, evidence state, decision and reviewer", "Generated is not reviewed; approved is not executed."],
  ["Outcome verified", "Work ID, execution receipt, independent readback and reconciliation state", "API success never substitutes for verified outcome."],
  ["Paid conversion", "Tier, price, interval, entitlements, invoice and source cohort", "Payment does not make unsupported capabilities available."],
], [2100, 4360, 2900]);
h2("12.3 Lifecycle program");
addTable(["Moment", "Message", "Action", "KPI"], [
  ["Before source connection", "Choose one KPI or decision and the minimum sources required.", "Select a guided workflow.", "Source setup start rate."],
  ["Authorization incomplete", "Your source is not yet authorized; no connected value is claimed.", "Resume with the correct owner or host route.", "Authorization completion."],
  ["First observed read", "Review the KPI definition, lineage and freshness before using it.", "Open the projection or customer-frontend contract.", "First meaningful view."],
  ["First proposal", "Review the evidence and decide; generation alone is not execution.", "Approve, decline or request changes where released.", "Proposal review rate."],
  ["Individual value proven", "Invite the people who own the next decision or handoff.", "Start a Team evaluation.", "User Pro to Team conversion."],
  ["Usage approaching allowance", "Show included capacity, current use and exact expansion cost.", "Adjust streams / proposals or contact sales.", "Controlled expansion and low surprise-bill rate."],
], [1800, 3520, 2140, 1900]);
h2("12.4 Self-serve release tests");
bullet("Signup and One Access resolve real identity and tenant membership without preview principals or customer-selected authority.");
bullet("A new user can reach the first released value event without founder intervention; time and support effort are recorded.");
bullet("Free, User Pro and Team entitlements match the approved pricing canon and actual capability availability.");
bullet("Upgrade, downgrade, cancellation, failed payment, refund policy and webhook replay behave deterministically.");
bullet("Attribution survives from campaign through workspace, activation, invoice and renewal; test accounts are excluded.");

// 13
children.push(h1("13. Partnerships, hosts and marketplace"));
h2("13.1 Partner strategy");
addTable(["Partner type", "Partner value", "SpineWorkspace value", "Initial offer"], [
  ["Salesforce / CRM consultancies", "Trusted source access, configuration and account relationships", "KPI and continuity layer without replacing their delivery", "Co-sold Integration & KPI Assessment and referral evaluation."],
  ["RevOps / Customer Success advisors", "Operating models, renewal process and executive trust", "Cross-system KPI implementation and recurring Platform value", "Account Review Continuity package."],
  ["Technical-success and integration specialists", "Technical account context and provider expertise", "Reusable KPI contracts and optional frontend delivery", "Technical Escalation and handoff package."],
  ["AI hosts and connector ecosystems", "Existing user relationships, permissions and capabilities", "Continuity and shared business context where supported", "Supported host evaluation; no universal compatibility claim."],
  ["Frontend / product engineering partners", "Customer-specific experiences and delivery capacity", "Platform contracts without a duplicate backend", "Frontend Enablement partnership with reader-parity acceptance."],
  ["Marketplace publishers", "Connectors, transformations, capabilities and domain packs", "Distribution and eventual ecosystem economics", "Controlled publisher pilot after trust and install gates."],
], [1900, 2550, 2600, 2310]);
h2("13.2 Host-controlled and host-connected posture");
bullet("Reuse authorized host, connector, app and MCP capabilities where a supported route exists; do not imply automatic inheritance of private host connections.");
bullet("Keep credential ownership, consent, tenant scope and provider permission visible in every partner solution.");
bullet("Differentiate host-controlled and tenant-connected deployment patterns in technical sales. Do not describe an integration provider as compute infrastructure.");
bullet("Use one adapter / contract approach so a KPI or workflow can be consumed by Workbench, supported hosts or a customer frontend without separate truth stores.");
h2("13.3 Partner rollout gates");
addTable(["Stage", "Target", "Gate"], [
  ["Referral pilot", "Three partners; ten referred accounts; two evaluations", "Named partner owner, lead registration, source tracking and no unsupported resale claims."],
  ["Co-delivery pilot", "Two partners; two accepted implementations", "Enablement, fixed scope, acceptance evidence, support boundary and margin share."],
  ["Technology / host pilot", "Two supported routes; documented permissions and continuity behavior", "Current runtime evidence and failure states; no broad compatibility promise."],
  ["Marketplace publisher pilot", "Up to five reviewed packages", "Manifest, trust tier, compatibility, installation authority, readback, revocation and support ownership."],
  ["Scaled ecosystem", "Partner-sourced pipeline and active install cohorts", "Settlement, quality, customer outcomes and churn by partner are visible."],
], [1800, 2900, 4660]);
h2("13.4 Marketplace commercial rule");
body("Marketplace discovery is not a commercial channel until listings are installable and supportable. Do not announce a publisher economy based on catalog counts. Scale only after a customer can discover, review, install, authorize, activate, execute where permitted, verify and reconcile a listing under the correct runtime profile.");

// 14
children.push(h1("14. Customer success, retention and expansion"));
h2("14.1 Customer promise");
body("Customers should experience a living operational KPI system, not a completed integration project. Source systems remain authoritative; KPI definitions have owners and lineage; Workbench and customer frontends render the same authorized results; AI prepares work with evidence; outcomes and decisions feed the next operating cycle.");
h2("14.2 Onboarding and value plan");
addTable(["Timing", "Customer outcome", "Owner", "Evidence"], [
  ["Before signature", "Workflow, sources, KPI formulas, surface, value baseline and procurement constraints agreed.", "Founder / Sales + Solutions", "Evaluation charter and implementation scope."],
  ["Days 1–5", "Identity, tenant, source owners and authorized access established.", "Solutions + Customer technical owner", "Real principal, membership and source-authorization evidence."],
  ["Days 6–10", "First observed source read and reconciled KPI or projection.", "Solutions", "Lineage, freshness, sample reconciliation and failure states."],
  ["Days 11–21", "Role team uses the KPI in Workbench or its own frontend.", "Customer champion", "Reader parity, active users, workflow usage and feedback."],
  ["Days 22–45", "Decision / proposal and, where released, action and verified outcome enter the operating cadence.", "Champion + Solutions", "Decision record, receipts, readback and reconciliation."],
  ["Day 45 value review", "Baseline versus observed value, limitations, adoption and expansion decision reviewed.", "Economic buyer + Customer Success", "Signed value review and subscription / expansion decision."],
  ["Quarterly", "KPI relevance, source health, usage, cost and next operational outcome reviewed.", "Customer Success", "QBR evidence pack and mutual success plan."],
], [1450, 3600, 2050, 2260]);
h2("14.3 Retention and expansion targets");
addTable(["Metric", "Target after cohorts stabilize", "Management response"], [
  ["Gross revenue retention", "At least 90% annual target", "Investigate source health, activation, champion change and KPI relevance before discounting."],
  ["Net revenue retention", "At least 110% annual target", "Expand through seats, sources, streams, domains and frontends only when value is observed."],
  ["Logo churn", "Below 10% annual target for Team / Organization", "Run save plays based on usage and value evidence; do not hide churn with annual-only reporting."],
  ["Time to first observed value", "Median ten days for a supported evaluation", "Reduce source and KPI configuration friction; reprice high-effort cohorts."],
  ["Weekly active organizations", "At least 60% of paid Team / Organization workspaces", "Review champion cadence, user role fit and workflow usefulness."],
  ["Verified Work Loops", "Growth in every active Organization cohort", "Investigate if proposals or views rise but verified outcomes do not."],
], [2300, 2900, 4160]);
h2("14.4 Expansion map");
addTable(["Existing value", "Expansion", "Required proof"], [
  ["One account-review KPI", "More KPIs, accounts, users and recurring operating reviews", "Repeated use and trusted KPI lineage."],
  ["Account Success Team", "Technical Account Success handoff or later Sales / RevOps domain", "Cross-role workflow value and released domain availability."],
  ["Spine Workbench", "Customer frontend or supported AI host consumption", "Released contracts and reader / permission parity."],
  ["Customer frontend", "Optional Workbench for internal operating work", "Shared context and KPI contract remain canonical."],
  ["Single business unit", "Organization agreement across teams and environments", "Security, administration, support and unit economics."],
], [2500, 3700, 3160]);

// 15
children.push(h1("15. Twelve-week launch campaign"));
body("Campaign window: 4 January–28 March 2027. The calendar assumes G0 canon approval before external publication and G1 / G2 evidence before any live capability claim. If a gate slips, publish education and founder expertise while keeping product behavior qualified.");
h2("15.1 Week-by-week campaign calendar");
addTable(["Week", "Theme and anchor asset", "Distribution", "Sales / service action", "Dependency"], [
  ["W1 · 4 Jan", "The cross-system KPI gap: publish the KPI Definition and Lineage Checklist.", "Founder posts, existing insight route, opt-in email.", "Build 50-account list; ten personalized assessment invitations.", "G0; KPI point of view approved."],
  ["W2 · 11 Jan", "Keep your applications: source-authority and no-replacement architecture.", "Integration article, technical carousel, partner outreach.", "Ten more assessments; five technical-owner conversations.", "Current source and host claim matrix."],
  ["W3 · 18 Jan", "Meaningful KPIs by business model: product, service and hybrid examples.", "KPI teardown, newsletter, three role-specific posts.", "Discovery on renewal coverage, utilization and integration health.", "KPI formulas reviewed; examples labeled illustrative."],
  ["W4 · 25 Jan", "Workbench or your frontend: one contract, multiple consumption surfaces.", "Technical walkthrough and decision guide.", "Offer five Integration & KPI Assessments; identify frontend candidates.", "Only released APIs / SDKs / MCP claims."],
  ["W5 · 1 Feb", "Account Review Continuity: one account, one decision, visible evidence.", "Existing account-review insight, illustrative demo, email.", "Run first Account Success evaluation week.", "G1; demo qualification visible."],
  ["W6 · 8 Feb", "Renewal coverage clinic: formula, source ownership, freshness and decision.", "Small live clinic, recap article, partner email.", "Convert clinic attendees to scoped assessments.", "G2 Account Success evidence."],
  ["W7 · 15 Feb", "Technical Escalation Continuity: preserve account and architecture context.", "Technical-escalation insight and founder teardown.", "Run first Technical Account Success evaluation week.", "G2 Technical Account Success evidence."],
  ["W8 · 22 Feb", "From integration project to recurring KPI operations.", "Services overview, delivery checklist, customer FAQ.", "Publish fixed-scope service offer internally; review margins.", "Platform Services scope and acceptance approved."],
  ["W9 · 1 Mar", "Customer Zero evidence: what was observed, what remains limited.", "Evidence note, screenshots where authentic, founder Q&A.", "Reference calls with permission; resolve objections.", "Current evidence; no implied external customer result."],
  ["W10 · 8 Mar", "KPI activation economics: baseline, effort, runtime cost and value.", "ROI worksheet, operator newsletter, CFO / COO post.", "Value reviews; Team versus Organization recommendation.", "Actual delivery-cost data."],
  ["W11 · 15 Mar", "Continuity handoff: carry decisions, open work and outcomes forward.", "Handoff guide and live small-group walkthrough.", "Expansion discovery for Account + Technical Success.", "Released handoff behavior only."],
  ["W12 · 22–28 Mar", "Cohort review: results, limitations, pricing learning and next cohort.", "Cohort report, nurture segment, partner review.", "Close conversion decisions; publish Q2 plan and budget release.", "G3 evaluation evidence and founder review."],
], [1050, 2500, 1900, 2250, 1660], { fontSize: 15 });
h2("15.2 Required campaign assets");
addTable(["Asset", "Purpose", "Priority", "Ready by"], [
  ["KPI Definition and Lineage Checklist", "Turn a vague metric request into owner, formula, sources, freshness and decision.", "Must have", "5 Jan 2027"],
  ["Integration & KPI Assessment one-pager", "Sell a fixed-scope founder-led service with explicit outputs.", "Must have", "8 Jan 2027"],
  ["Workbench versus Customer Frontend decision guide", "Make the headless-first consumption choice concrete.", "Must have", "22 Jan 2027"],
  ["Account Review and Technical Escalation evaluation charters", "Standardize scope, roles, evidence and conversion.", "Must have", "25 Jan 2027"],
  ["Customer Zero evidence pack", "Show current observed behavior and limitations without inflated claims.", "Must have", "26 Feb 2027"],
  ["ROI and delivery-cost worksheet", "Quantify current manual effort, runtime cost and observed value.", "Must have", "5 Mar 2027"],
  ["Platform Services overview module", "Explain assessments, sprints, frontend enablement and managed operations.", "Should have", "19 Feb 2027"],
  ["Partner referral kit", "Enable compliant co-selling, lead registration and source attribution.", "Should have", "12 Feb 2027"],
  ["Six-email nurture sequence", "Move a subscriber from KPI definition to evaluation.", "Must have", "8 Jan 2027"],
  ["Paid search creative set", "Test high-intent integration and KPI messages after self-serve gate.", "Later", "After G5"],
], [2450, 4230, 1200, 1480]);
h2("15.3 Campaign KPI dashboard");
addTable(["Layer", "Primary metric", "Weekly review question"], [
  ["Audience", "Qualified account engagement and target-role replies", "Are integration and KPI hypotheses attracting the correct operational owner?"],
  ["Demand", "Assessment requests and completed first meetings", "Which source, KPI and consumption-surface combinations convert?"],
  ["Evaluation", "Scoped-to-active evaluation rate and days to first observed value", "Where do identity, source authorization or KPI definitions stall?"],
  ["Revenue", "Services revenue, Team conversion, Organization pipeline and realized ARR", "Does service-led delivery create recurring revenue rather than permanent custom work?"],
  ["Proof", "Verified Work Loops, referenceable evidence and claim exceptions", "Can every published statement be traced to current evidence?"],
  ["Efficiency", "Cost per qualified evaluation, delivery hours and gross margin", "Which segment earns the right to more budget?"],
], [1600, 3650, 4110]);

// 16
children.push(h1("16. 2027 operating roadmap"));
h2("16.1 Quarterly execution plan");
addTable(["Quarter", "Business and GTM focus", "Product / evidence gate", "Base commercial exit target"], [
  ["Q1 · Prove", "Resolve canon and pricing; run the twelve-week campaign; complete six controlled evaluations; sell assessments.", "G0–G2; current claim matrix; Customer Zero Account and Technical Success evidence.", "20 User Pro, 5 Team, 0 Organization; approximately $24.6k exit ARR plus services."],
  ["Q2 · Convert", "Convert evaluations into Team and first Organization agreement; formalize two partner referrals; standardize delivery.", "G3–G4; billing, support, entitlements, cancellation and acceptance evidence.", "50 User Pro, 20 Team, 1 Organization; approximately $118.1k exit ARR."],
  ["Q3 · Release", "Open limited self-serve if G5 passes; launch capped high-intent tests; publish first measured case studies.", "G5; reliable signup-to-activation, lifecycle, attribution and support economics.", "80 User Pro, 40 Team, 3 Organizations; approximately $257.6k exit ARR."],
  ["Q4 · Scale", "Expand proven channels, service partners and Organization evaluations; decide the next domain from cohort evidence.", "G6 for scaled spend; three cohorts meet activation, retention and margin thresholds.", "120 User Pro, 60 Team, 6 Organizations; $423.888k exit ARR."],
], [1300, 3450, 2750, 1860]);
chart("quarterly-ramp.png", 630, "Figure 1. Base 2027 exit-ARR ramp by implemented customer tier. Targets are conditional on launch gates and realized customer mix.");
h2("16.2 Domain expansion rules");
bullet("Q1–Q2: Account Success and Technical Account Success only for external workflow campaigns.");
bullet("Sales, Finance and Operations: continue as evaluation conversations; do not imply general availability.");
bullet("Next-domain selection requires at least ten qualified discovery interviews, three active evaluations, a repeatable KPI package, delivery-cost evidence and a named champion profile.");
bullet("Platform and customer-frontend offers may expand independently of a new domain when the same released contracts serve the requirement.");
bullet("Personal and individual demand can enter through User Pro after G5 without becoming a separate enterprise campaign.");
h2("16.3 2028–2029 strategic options");
addTable(["Option", "Entry condition", "Value", "Control"], [
  ["Partner-delivered integration and KPI sprints", "Two successful co-delivery pilots and reusable acceptance assets", "More delivery capacity without linear founder hiring", "Certification, review, support boundary and margin share."],
  ["Customer-built Workbenches and frontends", "Stable contracts, reader parity and developer activation", "Platform scale without forcing the Spine interface", "Versioning, tenant scope, no duplicate truth stores."],
  ["Additional domain Workbenches", "Initial domain retention and next-domain evidence", "Cross-functional expansion and higher NRR", "One shared Platform and pricing kernel."],
  ["Publisher marketplace", "Installable, trusted and supportable package cohort", "Ecosystem distribution and potential revenue share", "Compatibility, revocation, evidence and settlement."],
  ["Managed operational intelligence", "Recurring KPI operations demand and acceptable service margin", "High-retention Organization relationships", "Scope limits, automation and partner-led delivery."],
], [2200, 2900, 2200, 2060]);

// 17
children.push(h1("17. Funnel, ARR scenarios and unit economics"));
h2("17.1 Organization funnel");
chart("annual-funnel.png", 630, "Figure 2. Annual Organization funnel targets. User Pro and Team self-serve cohorts are modeled separately.");
addTable(["Stage", "Annual target", "Quarterly target", "Conversion assumption"], [
  ["First meetings", "96", "24", "Named-account and partner activity; not raw lead volume."],
  ["Qualified opportunities", "48", "12", "50% of first meetings meet score and ownership requirements."],
  ["Supported evaluations", "24", "6", "50% of qualified opportunities sign a focused evaluation charter."],
  ["Organization agreements", "6", "0 / 1 / 2 / 3 by quarter", "25% of evaluations convert to custom annual Organization agreements."],
], [2200, 1700, 2300, 3160]);
h2("17.2 Self-serve funnel targets after G5");
addTable(["Cohort", "Start", "Activated", "Paid", "Key assumption"], [
  ["Individual", "1,200 Free workspaces", "360", "120 User Pro", "30% activation and 33.3% activated-to-Pro; measured only after release."],
  ["Team", "240 Team starts", "120", "60 Team", "50% activation and 50% activated-to-paid; includes sales-assisted starts."],
], [1600, 1800, 1600, 1600, 2760]);
small("Self-serve starts and sales-assisted opportunities can overlap in reality. Production dashboards must deduplicate by workspace and customer; the planning model must not add the same account twice.");
h2("17.3 Quarterly customer mix behind the base plan");
addTable(["Quarter", "User Pro customers", "Team customers", "Organization customers", "Modeled exit ARR"], [
  ["Q1", "20 × $182.40 annual = $3,648", "5 × $4,200 realized ARR = $21,000", "0", "$24,648"],
  ["Q2", "50 × $182.40 = $9,120", "20 × $4,200 = $84,000", "1 × $25,000 = $25,000", "$118,120"],
  ["Q3", "80 × $182.40 = $14,592", "40 × $4,200 = $168,000", "3 × $25,000 = $75,000", "$257,592"],
  ["Q4", "120 × $182.40 = $21,888", "60 × $4,200 = $252,000", "6 × $25,000 = $150,000", "$423,888"],
], [1050, 2180, 2350, 2100, 1680]);
small("User Pro uses the implemented annual monthly-equivalent price. Team realized ARR assumes expansion above the $2,390.40 annual base through seats or capacity. Organization ACV is a planning assumption, not repository pricing. Services revenue is excluded from ARR.");
h2("17.4 Three-year ARR scenarios");
chart("arr-scenarios.png", 630, "Figure 3. Bottom-up exit-ARR scenarios. They are planning envelopes, not forecasts, valuation claims or recognized-revenue projections.");
addTable(["Scenario", "2027 customer mix", "2027 exit ARR", "2028 exit ARR", "2029 exit ARR"], [
  ["Conservative", "40 Pro; 20 Team at $3k; 2 Org at $20k", "$107k", "$550k", "$1.50M"],
  ["Base", "120 Pro; 60 Team at $4.2k; 6 Org at $25k", "$424k", "$1.993M", "$5.822M"],
  ["Upside", "250 Pro; 120 Team at $5k; 12 Org at $35k", "$1.066M", "$4.168M", "$12.328M"],
], [1400, 3660, 1400, 1450, 1450]);
addTable(["Scenario", "2028 ending mix and realized annual value", "2029 ending mix and realized annual value"], [
  ["Conservative", "100 Pro; 70 Team at $3.6k; 10 Org at $28k", "250 Pro; 180 Team at $4.2k; 20 Org at $35k"],
  ["Base", "400 Pro; 240 Team at $4.8k; 24 Org at $32k", "1,000 Pro; 600 Team at $5.4k; 60 Org at $40k"],
  ["Upside", "700 Pro; 400 Team at $5.6k; 45 Org at $40k", "1,800 Pro; 1,000 Team at $6.5k; 100 Org at $55k"],
], [1400, 3980, 3980]);
h2("17.5 Services revenue model");
body("Services revenue is planned separately from ARR and recognized only under the applicable accounting policy. The purpose of services is to accelerate activation, create reusable assets and convert customers into recurring Platform use—not to make the business dependent on founder hours.");
addTable(["2027 base services assumption", "Volume", "Average realized fee", "Planning revenue"], [
  ["Integration & KPI Assessments", "24", "$4,000", "$96,000"],
  ["Source / KPI Activation Sprints", "12", "$12,500", "$150,000"],
  ["Frontend Enablement", "4", "$10,000", "$40,000"],
  ["Managed Operations", "Average 2 customers across the year", "$3,000 / month", "$72,000 annualized run-rate; recognized amount depends on start dates"],
], [3100, 1900, 2050, 2310]);
small("These are volume and price hypotheses for capacity planning, not booked revenue. Do not add annualized managed-operations run-rate to recognized revenue. Maintain a separate monthly recognized-revenue schedule once contracts exist.");
h2("17.6 Unit-economics formulas and gates");
addTable(["Metric", "Formula", "Scale gate"], [
  ["Subscription gross margin", "(Subscription revenue − hosting − model − connector/OAuth − execution − recurring support) ÷ subscription revenue", "At least 70% controlled-rollout target; at least 80% at-scale target."],
  ["Services gross margin", "(Services revenue − direct delivery labor − partner share − project-specific third-party cost) ÷ services revenue", "Meet the service-specific floor in Section 8 before partner scale."],
  ["CAC payback", "Fully loaded acquisition cost for a cohort ÷ monthly gross profit from that cohort", "Target 12 months or less before increasing paid acquisition."],
  ["Evaluation efficiency", "Total sales + solutions cost ÷ activated evaluations and resulting gross profit", "Improves across three cohorts; founder hours included at a stated internal rate."],
  ["Net revenue retention", "(Starting recurring revenue − churn − contraction + expansion) ÷ starting recurring revenue", "At least 110% annual target after enough cohort history exists."],
  ["LTV", "Use observed gross-profit retention and discounting only after stable cohorts", "Do not publish LTV from an assumed lifetime in the first year."],
], [1900, 4960, 2500]);

// 18
children.push(h1("18. Budget, team and operating cadence"));
h2("18.1 Budget envelopes");
addTable(["Envelope", "Six-month non-payroll budget", "Use case", "Release condition"], [
  ["Lean", "$30,000", "Canon work, customer research, founder content, assessment assets, essential tools and controlled clinics", "Available after G0; no paid scale."],
  ["Base", "$90,000", "Full proof engine, two workflow campaigns, partner pilots and capped paid validation", "Released in tranches after G2–G5."],
  ["Accelerated", "$180,000", "More content production, partner co-marketing and larger paid tests", "Only after G6 and positive unit economics; not the default."],
], [1500, 1900, 3750, 2210]);
chart("budget-allocation.png", 630, "Figure 4. Base $90k allocation. All amounts exclude product engineering, founder salary and customer-specific delivery labor.");
h2("18.2 Base allocation and tranche control");
addTable(["Category", "Share", "Base amount", "Release rule"], [
  ["Core content and website", "20%", "$18,000", "Existing routes first; service-route work only through canon change."],
  ["Customer proof and research", "15%", "$13,500", "Available early for interviews, evidence packs and value baselines."],
  ["Community and events", "15%", "$13,500", "Small clinics first; sponsorships require sourced-pipeline evidence."],
  ["Partner development", "10%", "$9,000", "After partner owner, lead registration and two active referral candidates."],
  ["Paid validation", "10%", "$9,000", "After G5; cap each experiment and stop on qualified-evaluation economics."],
  ["Sales enablement and demo", "10%", "$9,000", "Authentic evidence and clear illustrative states required."],
  ["Outbound data and tools", "10%", "$9,000", "Named-account quality and deliverability before volume."],
  ["Contingency", "10%", "$9,000", "Founder approval; not used to conceal recurring overruns."],
], [2300, 900, 1500, 4660]);
bullet("Tranche 1: 25% after G0 for canon, research, assessment assets and named-account development.");
bullet("Tranche 2: 25% after G2 for controlled workflow campaigns and evidence production.");
bullet("Tranche 3: 25% after G3 / G4 for partner pilots, conversion and sales enablement.");
bullet("Tranche 4: 15% after G5 for self-serve and capped paid tests; 10% remains contingency.");
h2("18.3 Team and accountability");
addTable(["Role", "2027 accountability", "Weekly commitment / hire trigger"], [
  ["Founder / CEO", "Positioning, integration expertise, discovery, key evaluations, partnerships and Organization close", "Five discovery meetings; twenty high-quality account touches; three substantive posts weekly."],
  ["Product / Engineering", "Runtime gates, KPI contracts, activation, telemetry, billing correctness and evidence", "Current claim matrix and weekly activation review."],
  ["Solutions / Integration lead", "Assessments, source and KPI sprints, acceptance, reusable mappings and delivery margin", "Founder initially; dedicated owner after three concurrent paid implementations."],
  ["Growth / Marketing", "Campaign operations, content, nurture, attribution and conversion experiments", "Fractional initially; full-time after repeatable evaluation conversion and G5."],
  ["Customer Success", "Champion cadence, value review, retention and expansion", "Founder / Solutions initially; dedicated owner at six Organization or twenty active Team customers."],
  ["Sales", "Named-account development and Organization pipeline", "Founder-led until the evaluation-to-close motion repeats; first AE only after documented win criteria and pipeline coverage."],
  ["Finance / Operations", "Pricing reconciliation, invoicing, cost attribution, cash plan and budget tranches", "Monthly close and quarterly scenario reforecast."],
], [1850, 4800, 2710]);
h2("18.4 Operating cadence");
addTable(["Cadence", "Meeting", "Inputs", "Decision output"], [
  ["Weekly Monday", "Pipeline and evaluations", "Named accounts, meetings, scores, evaluation state, blockers and next actions", "Owner and date for every active opportunity."],
  ["Weekly Friday", "Activation and evidence", "Source reads, KPI views, proposals, verified loops, failures and claim changes", "Product priority and claim-matrix update."],
  ["Biweekly", "Content and campaign review", "Qualified engagement, assessment requests, assisted pipeline and asset dependencies", "Continue, revise or stop each theme."],
  ["Monthly", "Revenue, margin and pricing", "ARR bridge, services revenue, delivery hours, runtime cost, churn and experiment results", "Budget tranche, pricing and service-scope decisions."],
  ["Quarterly", "ICP and domain review", "Cohort retention, win/loss, partner results and next-domain evidence", "Segment, domain, hiring and annual scenario reforecast."],
], [1400, 2200, 3520, 2240]);

// 19
children.push(h1("19. Risks, controls and decision register"));
h2("19.1 Principal risks");
addTable(["Risk", "Early indicator", "Mitigation", "Owner"], [
  ["Category confusion", "Prospects describe the product as another dashboard, chat or connector catalog", "Lead with one missing KPI and show integration → KPI → chosen surface → outcome.", "Founder + Marketing"],
  ["Unsupported public claim", "Campaign language exceeds current runtime evidence", "Claim matrix, release review, marketing guard tests and explicit limitations.", "Engineering + Marketing"],
  ["Pricing contradiction", "Site, canon, billing and sales quotes disagree", "Resolve G0 before spend; reconcile UI, contracts, entitlements and invoices.", "Founder + Finance"],
  ["Services trap", "Founder hours and custom mappings grow faster than recurring revenue", "Fixed scope, change control, reusable KPI packs, partner delivery and subscription conversion target.", "Solutions + Finance"],
  ["Long source activation", "OAuth, permission or tenant issues delay first value", "Pre-assessment source checklist, technical owner requirement and narrow initial source scope.", "Solutions + Engineering"],
  ["KPI distrust", "Users challenge formula, freshness or lineage", "Publish definition, source lineage, freshness, reconciliation and known gaps with every KPI.", "Product + Solutions"],
  ["Frontend fragmentation", "Each customer frontend develops its own logic or backend", "Versioned contracts, reader parity and no duplicate memory or truth store.", "Platform Engineering"],
  ["Usage-bill surprise", "Customers cannot predict stream, proposal or model charges", "Included pools, visible thresholds, deterministic calculator and controlled overage.", "Product + Finance"],
  ["Founder bottleneck", "Response times and evaluation quality decline", "Document playbooks, prioritize ICP, hire Solutions before a large sales team.", "Founder"],
  ["Premature domain expansion", "Thirteen domains produce shallow campaigns and custom delivery", "Domain entry gates; keep Account and Technical Success as the only external wedge.", "Founder + Product"],
  ["Marketplace overstatement", "Catalog counts are presented as installable supply", "Separate discovery from installation, authorization, execution and verification.", "Marketplace + Marketing"],
  ["Unit-economics opacity", "Model, sync and support costs are not attributable to customers", "Tenant/workspace metering and cohort gross-margin review before scale.", "Finance + Engineering"],
], [1750, 2700, 3660, 1250], { fontSize: 15 });
h2("19.2 Decision register");
addTable(["Decision", "Options", "Decision evidence", "Review"], [
  ["Platform-first or workspace-first narrative", "Current Platform-led positioning versus frozen workspace-first canon", "Founder decision plus conversion test after canon update", "14 Dec 2026"],
  ["Public pricing", "Publish tiers, evaluation-only, or hybrid", "G0 policy, runtime readiness, billing reconciliation and WTP research", "16 Dec 2026"],
  ["Dedicated Platform Services route", "Use existing routes or add /platform/services", "Service demand, canon route approval and content quality", "22 Dec 2026"],
  ["Free release", "Broad free, cohort free, or no free", "Activation, support cost, abuse controls and upgrade evidence", "After G5"],
  ["First partner model", "Referral, co-delivery, technology or publisher", "Two repeatable evaluations and delivery-margin data", "Q2 2027"],
  ["Next domain", "Sales, Finance, Operations or another domain", "Ten interviews, three evaluations, repeatable KPI package and delivery economics", "Q3 2027"],
  ["Accelerated spend", "$30k, $90k or $180k envelope", "Three cohorts meet activation, retention, margin and payback gates", "Quarterly"],
], [2200, 2900, 3000, 1260]);

// 20
children.push(h1("20. Immediate action plan"));
h2("20.1 Ten-business-day launch sprint");
addTable(["Date", "Action", "Owner", "Delivered evidence"], [
  ["14 Dec 2026", "Lock company / product naming, integration-first demand thesis and narrative hierarchy.", "Founder", "Signed canon decision and list of files / tests to update."],
  ["15 Dec 2026", "Create the current capability claim matrix for identity, sources, KPIs, Workbench, frontend, AI, execution and verification.", "Engineering + Marketing", "Verified / limited / preview / not-demonstrated register with dated evidence."],
  ["16 Dec 2026", "Resolve public pricing policy and reconcile the pricing UI, deterministic contract, billing and sales position.", "Founder + Product + Finance", "Approved option and reconciliation checklist."],
  ["17 Dec 2026", "Define the Integration & KPI Assessment and two initial workflow evaluation charters.", "Founder + Solutions", "Scope, inputs, outputs, acceptance, internal test price and subscription bridge."],
  ["18 Dec 2026", "Reproduce Customer Zero Account Success and Technical Account Success proof paths.", "Product + Engineering", "Traces, screenshots where authentic, limitations and reusable demo script."],
  ["21 Dec 2026", "Instrument campaign → meeting → evaluation → activation → invoice → renewal attribution.", "Growth + Engineering + Finance", "Event dictionary, source fields, test-account exclusion and dashboard."],
  ["22 Dec 2026", "Build the first fifty named accounts and ten partner candidates from real evidence.", "Founder + GTM", "Account scores, source stacks, KPI hypotheses, owners and next actions."],
  ["23 Dec 2026", "Complete the assessment one-pager, KPI checklist and six-email nurture draft.", "Marketing + Founder", "Canon-reviewed campaign starter pack."],
  ["4 Jan 2027", "Start Week 1 and the first ten personalized assessment invitations.", "Founder + GTM", "Published education asset and outbound activity log."],
  ["8 Jan 2027", "Review gate status, replies, delivery capacity and budget tranche.", "Founder + Leadership", "Continue / revise decision and next-week operating plan."],
], [1400, 4080, 1850, 2030]);
h2("20.2 Definition of a successful first quarter");
bullet("The market can repeat the offer back accurately: integrate existing applications, produce trusted KPIs and consume them in a Spine Workbench or the customer's own frontend.");
bullet("Six controlled evaluations produce evidence about activation, value, objections, delivery effort and willingness to pay.");
bullet("At least twenty-four assessments are scoped in the annual model, with Q1 actuals establishing the real conversion rates.");
bullet("Account Success and Technical Account Success each have a reusable KPI package, evaluation charter and evidence-based demo.");
bullet("Pricing, public canon, billing and entitlement behavior no longer contradict one another for any released tier.");
bullet("No external claim depends on illustrative data, a catalog listing, an API success response or an unverified execution state.");
callout("The operating principle", "Normalize once, render anywhere. Integrate the customer's existing applications, define the KPI once with evidence and ownership, and serve it through the surfaces the business already uses. Services accelerate the first proof; the Platform creates the recurring value.", "EDFAF4");

// Appendix A
children.push(h1("Appendix A. Discovery and qualification scorecard"));
body("Score every sales-assisted opportunity before committing Solutions capacity. A score of 70–100 qualifies for a scoped evaluation; 50–69 enters nurture or requires a named gap-closure action; below 50 is disqualified for the current motion. A critical authority or evidence failure can disqualify an opportunity regardless of score.");
addTable(["Criterion", "Points", "Full-score evidence", "Zero-score signal"], [
  ["KPI or decision impact", "20", "A named KPI / decision has a baseline, economic owner and recurring operational cost.", "No meaningful KPI, decision or baseline."],
  ["Source-system fit", "15", "At least three relevant systems, named objects and feasible authorized access.", "No relevant source or no possible authorization."],
  ["Champion and economic path", "15", "Operational champion, economic buyer and technical owner are identified and engaged.", "Single curious contact with no buying path."],
  ["Initial workflow repeatability", "15", "Account Success or Technical Account Success matches an existing evaluation package.", "Fully bespoke workflow with no reusable Platform value."],
  ["Consumption clarity", "10", "Spine Workbench, customer frontend, supported host or a deliberate combination is selected.", "Frontend expectations require an unreleased interface."],
  ["Technical readiness", "10", "Tenant, identity, host route, permissions and verification owner are available.", "Customer-selected authority, preview identity or inaccessible technical owner."],
  ["Timing and mutual commitment", "10", "Evaluation dates, weekly participants and value-review meeting are accepted.", "No dates, no customer time or no decision meeting."],
  ["Procurement feasibility", "5", "Security, legal, hosting, support and commercial requirements match released capabilities.", "Mandatory unsupported certification, residency or SLA."],
], [2250, 800, 3750, 2560]);
h2("A.1 Required discovery record");
bullet("Account, business model, industry, team size, role and named participants.");
bullet("Current applications, host / connector estate, source owners and permission path.");
bullet("KPI name, business question, formula, current assembly process, refresh requirement and current failure cost.");
bullet("Consumption surface, identity requirements, expected roles and reader-permission differences.");
bullet("Evaluation scope, excluded requirements, baseline, acceptance evidence and commercial next step.");
bullet("Delivery estimate by founder, solutions, engineering and partner hours; expected runtime and support cost.");
h2("A.2 Automatic disqualifiers for the current launch");
bullet("The buyer requires unrestricted autonomous writes or direct AI promotion into canonical organizational truth.");
bullet("The buyer requires a universal connector, host, model or private-connection inheritance claim.");
bullet("The only requirement is one-off data extraction with no recurring Platform or KPI use.");
bullet("No real source owner can participate, or the evaluation must be presented as live using only fixtures.");
bullet("The contract requires an unsupported certification, deployment, residency, retention or availability commitment.");

// Appendix B
children.push(h1("Appendix B. Supported evaluation charter"));
h2("B.1 Evaluation header");
addTable(["Field", "Required entry"], [
  ["Customer and tenant scope", "Legal customer, organization, workspace, environment, runtime profile and authorized participants."],
  ["Business workflow", "One Account Review, Renewal Decision, Technical Escalation or Continuity Handoff."],
  ["KPI contract", "Name, business question, formula, unit, owner, source fields, refresh, freshness, threshold and known exclusions."],
  ["Source matrix", "Provider, external instance, host route, subject, scopes, objects, owner, authorization state and readback path."],
  ["Consumption surface", "Spine Workbench, customer frontend, released API / SDK / supported MCP route, or a documented combination."],
  ["Baseline", "Current time, people, meetings, error rate, decision delay, renewal / delivery exposure and measurement source."],
  ["Acceptance evidence", "Observed reads, KPI reconciliation, role projection, reader parity, proposal review and outcome verification as applicable."],
  ["Commercial path", "Assessment / sprint fee, subscription recommendation, decision date, owner and expansion hypothesis."],
], [2200, 7160]);
h2("B.2 Six-week evaluation plan");
addTable(["Week", "Platform Services activity", "Customer responsibility", "Exit evidence"], [
  ["0 · Scope", "Complete discovery, value baseline, source and KPI matrices, feasibility and claim review.", "Name champion, economic buyer, technical owner and source owners.", "Signed charter; no unsupported requirement hidden in scope."],
  ["1 · Authorize", "Establish real identity, tenant membership and source authorization path.", "Grant only approved permissions and provide provider owners.", "Principal, tenant and source-authorization evidence."],
  ["2 · Observe", "Run authorized reads, normalize required objects and preserve provenance.", "Resolve source-data and permission issues.", "Observed reads, freshness and explicit empty / failure states."],
  ["3 · Compute", "Implement the KPI formula and reconcile a sample against customer-approved source records.", "Confirm business definition and sample truth.", "Formula, lineage, reconciliation and discrepancy log."],
  ["4 · Render", "Project the KPI and context into the selected Workbench or customer frontend.", "Review role relevance, permissions and operating fit.", "Reader parity, responsive acceptance and no duplicate backend."],
  ["5 · Work", "Run the operating session; review AI preparation and human decision; exercise action / verification only where released.", "Use the workflow with real participants and record feedback.", "Work, proposal, decision, execution and verification states as applicable."],
  ["6 · Decide", "Compare baseline and observed value, cost, limitations and rollout scope.", "Attend value review and select commercial decision.", "Value report, delivery-cost actuals and subscription / stop / extend decision."],
], [1200, 3200, 2500, 2460]);
h2("B.3 Acceptance rules");
bullet("No default green connected state. Discovery, authorization, observed read, freshness and verification remain separate.");
bullet("A KPI is not accepted from a screenshot alone. Formula, source lineage, sample reconciliation and owner are required.");
bullet("Workbench and customer-frontend parity means the same authorized result under each reader's permissions, not identical visibility for every user.");
bullet("A Twin proposal is not an outcome. Approval, provider execution, independent readback and reconciliation are distinct states where applicable.");
bullet("Evaluation success does not imply production general availability. Contract only the released scope and name its limitations.");
h2("B.4 Value review format");
addTable(["Section", "Question"], [
  ["Baseline", "What did the customer do before, and what did that process cost in time, delay or risk?"],
  ["Observed use", "Who used which KPI or workflow, on which surface, how often and with which sources?"],
  ["Evidence", "Which reads, reconciliations, decisions, actions and verified outcomes were actually observed?"],
  ["Limitations", "Which sources, objects, roles, hosts, actions or availability requirements remain unsupported?"],
  ["Economics", "What delivery labor, runtime and support did Spine incur; what value did the customer observe?"],
  ["Decision", "Convert to User Pro / Team / Organization, expand scope, extend with new acceptance criteria, or stop?"],
  ["Learning", "Which mapping, KPI definition, template, content asset or product fix should become reusable?"],
], [1900, 7460]);

// Appendix C
children.push(h1("Appendix C. KPI dictionary and instrumentation"));
h2("C.1 Business and GTM metrics");
addTable(["Metric", "Definition / formula", "Source and cadence"], [
  ["Qualified first meeting", "Completed meeting with ICP and workflow evidence; score may be pending but disqualifiers recorded.", "CRM; weekly."],
  ["Qualified opportunity", "Opportunity scoring at least 70 / 100 with champion, technical owner and economic path.", "CRM; weekly."],
  ["Supported evaluation", "Signed charter with scope, sources, KPI, acceptance evidence, customer dates and commercial decision.", "CRM + signed charter; weekly."],
  ["Evaluation activation rate", "Evaluations reaching the defined activated-workspace event ÷ scoped evaluations.", "Product analytics + CRM; weekly."],
  ["Time to first observed value", "Median hours / days from real workspace creation to the first observed source-backed KPI or projection view.", "Product analytics; weekly by cohort."],
  ["Free activation rate", "Activated Free workspaces ÷ eligible new Free workspaces, excluding tests and internal accounts.", "Product analytics; weekly after G5."],
  ["Paid conversion", "New paying workspaces ÷ eligible activated workspaces by tier and cohort.", "Billing + product analytics; monthly."],
  ["Evaluation-to-Organization", "Organization agreements ÷ completed supported evaluations in the same mature cohort.", "CRM + signed agreement; monthly / quarterly."],
  ["ARR", "Annualized recurring subscription value at period end, net of discounts; excludes services and one-time fees.", "Billing + contracts; monthly."],
  ["ARR bridge", "Starting ARR + new + expansion − contraction − churn = ending ARR.", "Billing + contracts; monthly."],
  ["Services revenue", "Fixed-scope and managed-service revenue recognized under the applicable accounting policy.", "Accounting; monthly."],
  ["Subscription gross margin", "Subscription revenue less attributable cost to serve, divided by subscription revenue.", "Finance + metering; monthly."],
  ["CAC payback", "Fully loaded acquisition spend for a cohort divided by monthly gross profit from that cohort.", "Finance + CRM; quarterly after cohorts mature."],
  ["Net revenue retention", "Starting recurring revenue less churn and contraction plus expansion, divided by starting recurring revenue.", "Billing; quarterly / annual cohort view."],
  ["Verified Work Loops", "Observed loops with authorized context and work, decision / proposal, action where applicable, verified outcome and continuity update.", "Runtime evidence; weekly."],
  ["Claim compliance", "Published capability claims linked to current evidence ÷ all published capability claims.", "Marketing register; every release."],
], [2100, 5060, 2200], { fontSize: 16 });
h2("C.2 Minimum event properties");
body("All relevant events carry a timestamp, environment, release version, tenant ID, workspace ID, principal or subject ID where appropriate, runtime profile, source / campaign, role, business model, workflow ID and correlation ID. Provider events also carry connection identity, scopes, external instance, object coverage and evidence time. KPI events carry formula version, lineage revision, freshness and consumption surface. Billing events carry tier, interval, minor-currency amount, entitlements and invoice reference.");
h2("C.3 Dashboard separation");
bullet("Acquisition dashboard: source, account, meeting, qualification, evaluation and cost; never mixed with product activation counts.");
bullet("Activation dashboard: identity, source authorization, observed read, KPI view, proposal review and return use; test accounts excluded.");
bullet("Revenue dashboard: subscription ARR, services revenue, invoices, discounts, expansion, contraction and churn; no annualized services mixed into ARR.");
bullet("Evidence dashboard: release, runtime profile, claim class, observed state, readback, reconciliation and current limitations.");
bullet("Delivery dashboard: founder, solutions, engineering and partner hours plus runtime cost per assessment, sprint and customer cohort.");

// Appendix D
children.push(h1("Appendix D. Repository sources and assumptions"));
h2("D.1 Repository source register");
body("All paths below refer to SpineWorkspace-Live main at commit 85430ae24b3fa59634b4898482e54d6cb0382da8. They establish planning inputs, not independent production verification. Current release evidence must be refreshed before public use.");
addTable(["ID", "Repository source", "Used for"], [
  ["R1", "README.md", "Company / product identity, Business Context foundation and canonical product model."],
  ["R2", "ROADMAP.md", "North-star work loop, active phases, sequencing and non-goals."],
  ["R3", "apps/marketing/MARKETING_CANON.md", "Frozen identity, route contract, claim boundaries, evaluation focus and pricing policy."],
  ["R4", "apps/marketing/lib/marketing-positioning.ts", "Current Platform-led positioning, Workbench product line, CTAs and canonical principle."],
  ["R5", "docs/marketing/MARKETING-CLAIM-VALIDATION-GATE.md", "Verified / limited / preview / not-demonstrated claim classes and prohibited unsupported claims."],
  ["R6", "docs/architecture/product-surface-model.md", "Thirteen-domain Workbench estate, shared Platform and distribution / identity surfaces."],
  ["R7", "apps/marketing/lib/launch-solutions.ts", "Domain launch registry and initial solution mapping."],
  ["R8", "packages/workbench-config/src/domain-pricing-contract.ts", "Free / User Pro / Team pricing, annual discount, design-partner preview and deterministic usage arithmetic."],
  ["R9", "apps/marketing/components/pages/pricing-page.tsx and components/solution-pricing-panel.tsx", "Public pricing presentation and the conflict with the frozen pricing canon."],
  ["R10", "docs/architecture/host-controlled-host-connected-gtm.md", "Host-controlled / host-connected integration models, adapters and plugin-marketplace direction."],
  ["R11", "docs/canonical/17-IMPLEMENTATION-ALIGNMENT-AND-GAP-REGISTER.md", "Architecture / implementation gaps and the rule that code presence is not live proof."],
  ["R12", "docs/marketing/POSITIONING-DIFFERENTIATION.md", "Shared-context, continuity, human-authority differentiation and Customer Zero / Controlled Beta posture."],
  ["R13", "docs/PRODUCTION-READINESS-PLAN.md and docs/evidence/", "Readiness dimensions and dated release-evidence approach; statuses require current refresh."],
], [700, 4750, 3910], { fontSize: 15 });
h2("D.2 Planning assumptions register");
addTable(["Assumption", "Status", "Validation required"], [
  ["Account Success and Technical Account Success are the first external workflow focus.", "Repository-supported", "Confirm no newer founder canon supersedes the commit before campaign release."],
  ["Customers prefer integration and KPI value from existing applications over forced frontend migration.", "Founder-provided market thesis", "Twenty buyer interviews and evaluation conversion by consumption surface."],
  ["Platform Services can be founder-led initially.", "Founder capability and operating proposal", "Delivery capacity, realized margin and reusable-asset rate after first six assessments."],
  ["Free, User Pro, Team and Organization can share one pricing kernel across domains.", "Implemented code plus planning recommendation", "Canon decision, billing reconciliation and domain WTP research."],
  ["120 User Pro, 60 Team and six Organization customers by Q4 2027.", "Base target", "Monthly cohort actuals and quarterly reforecast."],
  ["$4,200 realized Team ARR and $25,000 Organization ACV in 2027 base.", "Financial assumption", "Actual expansion, services separation, negotiated contracts and gross margin."],
  ["96 first meetings produce 48 qualified opportunities, 24 evaluations and six Organization agreements.", "Funnel hypothesis", "Weekly source and stage conversion; replace assumptions with actuals."],
  ["1,200 Free workspaces produce 120 User Pro customers after G5.", "Self-serve hypothesis", "Eligible traffic, activation, conversion and support cost after release."],
  ["$90k base non-payroll GTM budget is sufficient for the controlled launch.", "Budget envelope", "Monthly spend, sourced pipeline, delivery costs and gate-based tranche release."],
  ["Three-year ARR scenarios represent planning capacity rather than a forecast.", "Scenario definition", "Quarterly reforecast using customer count, realized price, retention and cost actuals."],
  ["Every strong product claim can be evidence-linked at release time.", "Mandatory control", "Current claim matrix and marketing guard review before publication."],
  ["Services accelerate recurring Platform adoption rather than becoming the final business model.", "Strategic hypothesis", "Services-to-subscription conversion, recurring gross profit and founder-hour dependency."],
], [4050, 1850, 3460], { fontSize: 16 });
h2("D.3 Final management checklist");
bullet("Founder approves the integration-first offer, canonical narrative hierarchy and public pricing option.");
bullet("Engineering signs the current claim matrix and release-specific runtime evidence.");
bullet("Solutions signs fixed scope, acceptance evidence, capacity and services gross-margin model.");
bullet("Finance signs ARR versus services definitions, billing reconciliation, budget tranches and cost attribution.");
bullet("Marketing signs route, demo, proof, CTA and form-acceptance compliance before publication.");
bullet("Sales signs named-account quality, discovery score, evaluation charter and value-review discipline.");

// Document
const doc = new Document({
  creator: "Spine InnovTech",
  title: "SpineWorkspace Business, Marketing and Go-to-Market Plan",
  description: "Repository-aligned business, marketing, Platform Services and GTM operating plan for 2027.",
  features: { updateFields: true },
  styles: {
    default: { document: { run: { font, size: 21, color: C.navy }, paragraph: { spacing: { after: 140, line: 300 } } } },
    paragraphStyles: [
      { id: "Title", name: "Title", basedOn: "Normal", run: { font, size: 54, bold: true, color: C.navy }, paragraph: { spacing: { after: 280 } } },
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font, size: 32, bold: true, color: C.navy }, paragraph: { spacing: { before: 0, after: 220 }, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font, size: 26, bold: true, color: C.blue }, paragraph: { spacing: { before: 300, after: 130 }, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font, size: 22, bold: true, color: C.navy }, paragraph: { spacing: { before: 220, after: 100 }, outlineLevel: 2 } },
      { id: "TOC1", name: "toc 1", basedOn: "Normal", run: { font, size: 19, color: C.navy }, paragraph: { spacing: { after: 70 } } },
    ],
  },
  numbering: { config: [{ reference: "spine-bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 420, hanging: 240 } }, run: { font, color: C.blue } } }] }] },
  sections: [{
    properties: {
      titlePg: true,
      page: { size: { width: 11906, height: 16838 }, margin: { top: 1080, right: 1273, bottom: 1080, left: 1273, header: 450, footer: 450 } },
    },
    headers: {
      first: new Header({ children: [] }),
      default: new Header({ children: [para(run("SPINE INNOVTECH   /   BUSINESS, MARKETING & GTM PLAN", { font: mono, size: 15, bold: true, color: C.muted }), { alignment: AlignmentType.LEFT, spacing: { after: 0 }, border: { bottom: { style: "single", color: C.line, size: 4, space: 5 } } })] }),
    },
    footers: {
      first: new Footer({ children: [] }),
      default: new Footer({ children: [para(new TextRun({ children: [PageNumber.CURRENT], font: mono, size: 16, color: C.muted }), { alignment: AlignmentType.RIGHT, spacing: { after: 0 } })] }),
    },
    children,
  }],
});

fs.writeFileSync(outputPath, await Packer.toBuffer(doc));
