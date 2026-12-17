# Store Service — Spine Fabric Boundary

## Overview

The Store service handles file uploads, metadata storage, and blob storage (R2). It writes to a D1 `files` table that is **ingestion layer infrastructure**, not Spine Fabric entities.

## Tables Written by Store Service

### Ingestion Layer Infrastructure (Outside Spine Fabric)

| Table   | Purpose       | Spine Fabric?            |
| ------- | ------------- | ------------------------ |
| `files` | File metadata | **NO** — Ingestion layer |
| R2      | File blobs    | **NO** — Object storage  |

### Spine Fabric Entities (Inside Spine Fabric)

| Table            | Purpose | Spine Fabric? |
| ---------------- | ------- | ------------- |
| (none currently) | —       | —             |

## Architectural Principle

> **The Store service is ingestion layer infrastructure.**
> **It handles file uploads and metadata, which feed into Spine via re-ingestion.**

## Required Changes

### 1. Document as Ingestion Layer

**Current:** Writes directly to D1 `files` table.

**Required:** Document that store is an ingestion layer that feeds into Spine via re-ingestion.

### 2. Add Canonical ID Generation

**Current:** Uses raw UUIDs.

**Required:** Generate canonical IDs for files that map to Spine `Asset` entities.

### 3. Add Provenance Tracking

**Current:** No provenance chain.

**Required:** Track source, uploader, and timestamp for files.

### 4. Route Knowledge Ingest Through Governance

**Current:** Direct fire-and-forget to Knowledge service.

**Required:** Route through Triage → Governance → Spine promotion.

## Summary

| Category                  | Tables           | Write Path                 |
| ------------------------- | ---------------- | -------------------------- |
| **Ingestion Layer**       | files, R2        | Direct D1/R2 (store-owned) |
| **Spine Fabric Entities** | (none currently) | Route through Pipeline     |
