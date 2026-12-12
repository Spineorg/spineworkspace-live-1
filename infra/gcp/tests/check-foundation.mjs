#!/usr/bin/env node

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "../../..");
const gcpRoot = join(repoRoot, "infra/gcp");
const terraformRoot = join(gcpRoot, "terraform");
const adrPath = join(
  repoRoot,
  "docs/canonical/adr/ADR-2026-12-11-01-google-cloud-execution-runtime.md",
);

let checks = 0;

function assert(condition, message) {
  checks += 1;
  if (!condition) throw new Error(message);
}

function read(path) {
  return readFileSync(path, "utf8");
}

const terraformFiles = readdirSync(terraformRoot)
  .filter((name) => name.endsWith(".tf"))
  .sort();
const terraform = terraformFiles
  .map((name) => read(join(terraformRoot, name)))
  .join("\n");
const variables = read(join(terraformRoot, "variables.tf"));
const iam = read(join(terraformRoot, "iam.tf"));
const example = read(join(terraformRoot, "terraform.tfvars.example"));
const adr = read(adrPath);
const gitignore = read(join(repoRoot, ".gitignore"));
const allSource = [terraform, example, adr, read(join(gcpRoot, "README.md"))].join("\n");

assert(terraformFiles.length >= 5, "Expected the Terraform root to be split into reviewable files.");
assert(terraform.includes('backend "gcs"'), "Remote GCS state backend is not declared.");
assert(terraform.includes('resource "google_artifact_registry_repository"'), "Artifact Registry is missing.");
assert(terraform.includes('resource "google_cloud_run_v2_service"'), "Optional Cloud Run service support is missing.");
assert(terraform.includes('resource "google_service_account" "runtime"'), "Runtime identity is missing.");
assert(terraform.includes('resource "google_service_account" "deployer"'), "Deployer identity is missing.");
assert(terraform.includes('resource "google_iam_workload_identity_pool_provider"'), "Bitbucket OIDC provider is missing.");
assert(terraform.includes("assertion.workspaceUuid"), "Workspace UUID trust restriction is missing.");
assert(terraform.includes("assertion.repositoryUuid"), "Repository UUID trust restriction is missing.");
assert(terraform.includes("assertion.branchName"), "Branch trust restriction is missing.");
assert(terraform.includes("allowed_audiences"), "OIDC audience restriction is missing.");
assert(/variable "services"[\s\S]*?default\s*=\s*\{\}/.test(variables), "Cloud Run services must default to empty.");
assert(!/google_secret_manager_secret_version/.test(terraform), "Secret versions must remain outside this root.");
assert(!/google_service_account_key/.test(terraform), "Long-lived service-account keys are forbidden.");
assert(!/allUsers|allAuthenticatedUsers/.test(terraform), "Anonymous or broad authenticated invocation is forbidden.");
assert(!/roles\/(owner|editor)/.test(iam), "Broad Owner or Editor roles are forbidden.");
assert(!/secret_data\s*=/.test(terraform), "Secret values must not be Terraform inputs or resources.");
assert(example.includes("replace-with-google-cloud-project-id"), "Project ID must remain an explicit placeholder.");
assert(example.includes("replace-with-exact-bitbucket"), "Bitbucket UUIDs must remain explicit placeholders.");
assert(/services\s*=\s*\{\}/.test(example), "The example must not invent an application deployment.");
assert(adr.includes("Cloudflare remains edge and control plane"), "The hybrid runtime boundary is missing from the ADR.");
assert(adr.includes("Clerk is the canonical customer-facing identity"), "Clerk identity authority is not preserved.");
assert(adr.includes("Neon PostgreSQL remains canonical business truth"), "Neon database authority is not preserved.");
assert(adr.includes("No Google Cloud resource is applied"), "The no-provisioning boundary is missing.");
assert(!allSource.includes("nirmal@spineinnovtech.com"), "A personal bootstrap identity must not be hard-coded.");
assert(!/BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/.test(allSource), "Private-key material detected.");
for (const pattern of ["*.tfstate", "*.tfstate.*", "*.tfvars", "*.tfplan", "gcp-credential-config.json"]) {
  assert(gitignore.includes(pattern), `.gitignore is missing ${pattern}.`);
}

console.log(`Google Cloud foundation source checks passed: ${checks}`);
