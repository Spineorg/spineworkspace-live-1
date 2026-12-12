locals {
  required_services = toset([
    "artifactregistry.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "cloudtrace.googleapis.com",
    "iamcredentials.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "sts.googleapis.com",
  ])
}

provider "google" {
  project = var.project_id
  region  = var.region
}

resource "google_project_service" "required" {
  for_each = local.required_services

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "containers" {
  location      = var.region
  repository_id = var.artifact_repository_id
  description   = "SpineWorkspace container images"
  format        = "DOCKER"
  labels        = var.labels

  depends_on = [google_project_service.required]
}

resource "google_secret_manager_secret" "runtime" {
  for_each = var.secret_names

  project   = var.project_id
  secret_id = each.value
  labels    = var.labels

  replication {
    auto {}
  }

  depends_on = [google_project_service.required]
}

resource "google_service_account" "runtime" {
  account_id   = var.runtime_service_account_id
  display_name = "SpineWorkspace Cloud Run runtime"
  description  = "Runtime identity for declared Cloud Run services"
}

resource "google_service_account" "deployer" {
  account_id   = var.deployer_service_account_id
  display_name = "SpineWorkspace governed deployer"
  description  = "Deployment identity federated only from the declared Bitbucket repository and branch"
}

resource "google_iam_workload_identity_pool" "bitbucket" {
  workload_identity_pool_id = "${var.name_prefix}-bitbucket"
  display_name              = "SpineWorkspace Bitbucket Pipelines"
  description               = "Keyless federation for the declared Bitbucket workspace"
}

resource "google_iam_workload_identity_pool_provider" "bitbucket" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.bitbucket.workload_identity_pool_id
  workload_identity_pool_provider_id = "${var.name_prefix}-bitbucket-oidc"
  display_name                       = "Bitbucket repository OIDC"
  description                        = "Restricted to one repository and one branch"
  disabled                           = false

  attribute_mapping = {
    "google.subject"            = "assertion.sub"
    "attribute.repository_uuid" = "assertion.repositoryUuid"
    "attribute.workspace_uuid"  = "assertion.workspaceUuid"
    "attribute.branch_name"     = "assertion.branchName"
    "attribute.pipeline_uuid"   = "assertion.pipelineUuid"
    "attribute.step_uuid"       = "assertion.stepUuid"
    "attribute.deployment_uuid" = "assertion.deploymentEnvironmentUuid"
  }

  attribute_condition = join(" && ", [
    "assertion.iss == 'https://api.bitbucket.org/2.0/workspaces/${var.bitbucket_workspace}/pipelines-config/identity/oidc'",
    "assertion.aud == 'ari:cloud:bitbucket::workspace/${var.bitbucket_workspace_uuid}'",
    "assertion.workspaceUuid == '${var.bitbucket_workspace_uuid}'",
    "assertion.repositoryUuid == '${var.bitbucket_repository_uuid}'",
    "assertion.branchName == '${var.bitbucket_branch}'",
  ])

  oidc {
    issuer_uri        = "https://api.bitbucket.org/2.0/workspaces/${var.bitbucket_workspace}/pipelines-config/identity/oidc"
    allowed_audiences = ["ari:cloud:bitbucket::workspace/${var.bitbucket_workspace_uuid}"]
  }
}
