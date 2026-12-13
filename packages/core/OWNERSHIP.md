# @spineworkspace/core — Ownership

## Purpose

Capability registry, engine, and browser-compatible utilities for the web app.

## Responsibilities

- `CapabilityRegistry` — register and discover workspace capabilities
- `CapabilityEngine` — execute capability actions
- `web-compat` — browser-safe utilities (no Node builtins)

## Inputs

- Capability definitions from workbench-config
- User actions from web app UI

## Outputs

- Registered capabilities for the web app
- Executed action results

## Allowed Dependencies

- `@spineworkspace/types`
- `@spineworkspace/workbench-config`

## Forbidden Dependencies

- No service imports (gateway, pipeline, etc.)
- No provider SDK imports
- No Node builtins (crypto, fs, path)

## Public APIs

- `CapabilityRegistry` class
- `CapabilityEngine` class
- Browser-compatible utility functions
