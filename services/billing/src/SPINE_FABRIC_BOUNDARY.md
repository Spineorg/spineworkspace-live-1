# Billing Service — Spine Fabric Boundary

## Overview

The Billing service handles subscription management, usage tracking, payment processing, and invoicing. It writes to Supabase PostgreSQL tables that are **external source system state**, not Spine Fabric entities.

## Tables Written by Billing Service

### External Source System State (Outside Spine Fabric)

| Table                  | Purpose                      | Spine Fabric?                                     |
| ---------------------- | ---------------------------- | ------------------------------------------------- |
| `subscriptions`        | Subscription records         | **NO** — External source system (Stripe/Razorpay) |
| `tenant_subscriptions` | Tenant subscription bindings | **NO** — External source system                   |
| `usage_records`        | Usage tracking               | **NO** — External source system                   |
| `payment_transactions` | Payment records              | **NO** — External source system                   |
| `invoices`             | Invoice records              | **NO** — External source system                   |
| `product_skus`         | Product catalog              | **NO** — External source system                   |

### Spine Fabric Entities (Inside Spine Fabric)

| Table            | Purpose | Spine Fabric? |
| ---------------- | ------- | ------------- |
| (none currently) | —       | —             |

## Architectural Principle

> **The Billing service is an external source system.**
> **It owns financial state that feeds into Spine via re-ingestion, not as direct Spine writes.**

## Required Changes

### 1. Document as External Source System

**Current:** Writes directly to Supabase PostgreSQL.

**Required:** Document that billing is an external source system that feeds into Spine via re-ingestion.

### 2. Consolidate Dual-Schema

**Current:** `subscriptions` (written by API) and `tenant_subscriptions` (written by webhooks) are two different tables for the same concept.

**Required:** Merge into one canonical table or document the split.

### 3. Add Reconciliation Pathway

**Current:** Webhook dedup only (KV replay lock).

**Required:** Add post-execution verification for payment/subscription state.

## Summary

| Category                   | Tables                                                                                           | Write Path                      |
| -------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------- |
| **External Source System** | subscriptions, tenant_subscriptions, usage_records, payment_transactions, invoices, product_skus | Direct Supabase (billing-owned) |
| **Spine Fabric Entities**  | (none currently)                                                                                 | Route through Pipeline          |
