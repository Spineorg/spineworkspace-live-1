# SpineWorkspace Capability Fabric - Implementation Guide

## Overview

The Capability Fabric is a runtime layer that transforms organizational capabilities (200+ functions) into executable, AI-integrated workflows. This document explains the architecture, components, and how they integrate.

## Architecture Layers

```
1. Capability Registry     — What capabilities exist (declarations)
2. Capability Context     — What data they need (assembly)
3. Workflow Router        — Where they should execute (routing)
4. Capability Engine      — How they execute (state machine)
5. Execution Orchestrator — How they chain (orchestration)
6. Capability Metrics     — How well they work (learning)
7. UI Shell              — How users interact (presentation)
```

## Core Components

### 1. Capability Registry (`capability-registry/`)

**Purpose**: Declarative registry of all organizational capabilities

**Key Classes**:

- `CapabilityRegistry` - Manages capability lookups and discovery
- `CapabilityRegistryImpl` - Implementation with 3 example domains

**Example Domains**:

- **Revenue**: Sell Deal (close a sales deal)
- **CSM**: Monitor Health (check account health score)
- **Finance**: Collect Payment (process payment)

**Usage**:

```typescript
const registry = createDefaultRegistry();
const sellDeal = registry.get("sell-deal");
const revenueCapabilities = registry.listByDomain("revenue");
const isAllowed = registry.canInvoke("sell-deal", "sales_manager");
```

### 2. Capability Context Builder (`capability-context/`)

**Purpose**: Assembles all data needed for capability execution

**Key Classes**:

- `ContextBuilder` - Fetches Spine data, enriches with signals, adds history

**What it Does**:

- Fetches entity data from Operational Spine
- Enriches with signals (engagement, risk, opportunity)
- Includes historical execution context
- Formats for LLM consumption

**Usage**:

```typescript
const builder = new ContextBuilder();
const context = await builder.buildContext("sell-deal", {
  entityId: "account-123",
  userRole: "sales_manager",
});
// Returns: { spineData, signals, history, executionContext }
```

### 3. Workflow Router (`workflow-router/`)

**Purpose**: Routes capabilities to AI, Human, or Hybrid handlers

**Key Classes**:

- `WorkflowRouter` - Context-aware routing decisions

**Routing Logic**:

- AI: High confidence, no governance requirement
- Hybrid: Medium confidence or role requires oversight
- Human: Low confidence or high-risk domain

**Usage**:

```typescript
const router = new WorkflowRouter();
const decision = await router.route(capability, context, aiConfidence);
// Returns: { handler: 'ai' | 'human' | 'hybrid', reasoning, requiresApproval }
```

### 4. Capability Engine (`capability-engine/`)

**Purpose**: State machine execution of capabilities

**State Machine**:

```
pending → ai_processing → human_review → execution → completed
```

**Key Classes**:

- `CapabilityEngine` - Executes workflows with full state management

**Usage**:

```typescript
const engine = new CapabilityEngine();
const result = await engine.execute(capability, context);
// Returns: { success, output, error, metrics }
```

### 5. Execution Orchestrator (`execution-orchestrator/`)

**Purpose**: Chains capabilities across domains

**Key Methods**:

- `orchestrate()` - Execute multi-step plans with dependencies
- `chain()` - Connect two capabilities
- `sequence()` - Execute in order
- `parallel()` - Execute simultaneously

**Usage**:

```typescript
const orchestrator = new ExecutionOrchestrator(engine);

const plan: OrchestrationPlan = {
  name: "Complete Deal Flow",
  steps: [
    { id: "sell", capability: sellDeal, dependsOn: [] },
    { id: "onboard", capability: onboardCustomer, dependsOn: ["sell"] },
    { id: "notify", capability: notifyFinance, dependsOn: ["onboard"] },
  ],
};

const results = await orchestrator.orchestrate(plan, context);
```

### 6. Capability Metrics (`capability-metrics/`)

**Purpose**: Track execution, identify patterns, feed learning loop

**Key Methods**:

- `recordExecution()` - Log execution metrics
- `getStats()` - Get capability statistics
- `getPatterns()` - Extract insight patterns
- `identifyOptimizations()` - Find improvement opportunities
- `feedTwinLearning()` - Update digital twins

**Usage**:

```typescript
const metrics = new CapabilityMetrics();

metrics.recordExecution({
  capabilityId: "sell-deal",
  handler: "ai",
  success: true,
  duration: 1200,
  aiConfidence: 0.92,
  feedback: 5,
});

const stats = metrics.getStats("sell-deal");
const patterns = metrics.getPatterns();
const dashboard = metrics.getDashboardMetrics();
```

### 7. UI Shell Components (`apps/web/components/capability-shell/`)

**CapabilityShell**:

- Generic component adapts to any capability
- Shows context, AI recommendations, execution status
- Handles approval flow
- Displays metrics

**CapabilityDashboard**:

- Shows available capabilities (filtered by role)
- Execution history
- Quick stats
- One-click capability invocation

## Unified Lifecycle

```
1. User invokes capability (UI)
   ↓
2. Registry looks up capability definition
   ↓
3. ContextBuilder assembles Spine data + signals + history
   ↓
4. WorkflowRouter determines AI/Human/Hybrid
   ↓
5. CapabilityEngine executes workflow (with state management)
   ↓
6. ExecutionOrchestrator chains if needed
   ↓
7. CapabilityMetrics records results
   ↓
8. Digital Twin learns from execution
```

## Integration Points

### With Operational Spine

- ContextBuilder fetches entity data
- ExecutionOrchestrator updates entities with capability outputs
- Metrics feed insights back to Spine

### With Digital Twin

- Twin provides persona-specific routing decisions
- Twin learns from capability execution patterns
- Twin confidence levels inform routing

### With AI Models

- CapabilityEngine invokes AI for processing
- AI recommendations flow through WorkflowRouter
- Human feedback on recommendations improves AI accuracy

### With UI

- CapabilityShell renders any capability
- CapabilityDashboard shows all available capabilities
- Execution history tracks all invocations

## Key Design Patterns

### 1. Doctrine-Free Design

No inherited constraints—just pure capability definitions. Each capability declares what it needs, and the system assembles it.

### 2. Generic Shell Pattern

One UI component adapts to all 200+ capabilities dynamically. Styling and layout are completely data-driven.

### 3. State Machine Pattern

Clear progression through execution states enables monitoring, rollback, and learning.

### 4. Hybrid Handler Pattern

Most valuable for operational continuity: AI proposes, human decides, system executes.

### 5. Metrics-First Learning

Every execution recorded with full context enables continuous improvement through pattern extraction.

## Testing the Implementation

### 1. Test Registry

```typescript
const registry = createDefaultRegistry();
expect(registry.get("sell-deal")).toBeDefined();
expect(registry.listByDomain("revenue")).toHaveLength(1);
expect(registry.canInvoke("sell-deal", "viewer")).toBe(false);
```

### 2. Test Context Builder

```typescript
const context = await builder.buildContext("sell-deal", {
  entityId: "account-123",
  userRole: "sales_manager",
});
expect(context.spineData).toBeDefined();
expect(context.signals).toBeDefined();
```

### 3. Test Workflow Router

```typescript
const decision = await router.route(capability, context, 0.92);
expect(decision.handler).toBe("ai");
expect(decision.requiresApproval).toBe(false);
```

### 4. Test Capability Engine

```typescript
const result = await engine.execute(capability, context);
expect(result.success).toBe(true);
expect(result.output).toBeDefined();
```

### 5. Test Execution Orchestrator

```typescript
const results = await orchestrator.orchestrate(plan, context);
expect(results.size).toBe(3); // All steps executed
expect(Array.from(results.values()).every((r) => r.success)).toBe(true);
```

## Next Steps

1. **Wire to Real Spine** - Replace mock Spine data with actual queries
2. **Implement AI Integration** - Connect to LLM models
3. **Add Governance** - Implement approval chains and audit logging
4. **Scale to 50+ Capabilities** - Add more domain examples
5. **Deploy to Staging** - Test with real data and users

## Files & LOC

- Capability Registry: 508 lines
- Capability Context: 301 lines
- Capability Engine: 290 lines
- Workflow Router: 200 lines
- Execution Orchestrator: 304 lines
- Capability Metrics: 279 lines
- UI Components: 476 lines

**Total: ~2,358 lines of production code**
