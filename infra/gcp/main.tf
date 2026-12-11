terraform {
  required_version = ">= 1.7"
  required_providers {
    google = { source = "hashicorp/google", version = "~> 5.45" }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

locals {
  cloud_run_services = var.cloud_run_services
  secret_environment = {
    DATABASE_URL                = "database-url"
    SPINE_FABRIC_DATABASE_URL   = "spine-fabric-database-url"
    ONE_AUTH_JWKS_URL           = "one-auth-jwks-url"
    ONE_AUTH_ISSUER             = "one-auth-issuer"
    ONE_AUTH_AUDIENCE           = "one-auth-audience"
  }
}

resource "google_project_service" "required" {
  for_each = toset([
    "run.googleapis.com",
    "cloudbuild.googleapis.com",
    "artifactregistry.googleapis.com",
    "secretmanager.googleapis.com",
    "iamcredentials.googleapis.com",
  ])
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "spine" {
  location      = var.region
  repository_id = "spineworkspace-${var.runtime_profile}"
  description   = "Spine container images for ${var.runtime_profile}"
  format        = "DOCKER"
}

resource "google_service_account" "runtime" {
  account_id   = "spine-runtime-${var.runtime_profile}"
  display_name = "Spine runtime (${var.runtime_profile})"
}

resource "google_service_account" "deployer" {
  account_id   = "spine-deployer-${var.runtime_profile}"
  display_name = "Spine deployer (${var.runtime_profile})"
}

resource "google_project_iam_member" "runtime_invoker" {
  project = var.project_id
  role    = "roles/run.invoker"
  member  = "serviceAccount:${google_service_account.runtime.email}"
}

resource "google_project_iam_member" "deployer_run_admin" {
  project = var.project_id
  role    = "roles/run.admin"
  member  = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_project_iam_member" "deployer_artifact_writer" {
  project = var.project_id
  role    = "roles/artifactregistry.writer"
  member  = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_project_iam_member" "deployer_cloudbuild_editor" {
  project = var.project_id
  role    = "roles/cloudbuild.builds.editor"
  member  = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_project_iam_member" "runtime_secret_accessor" {
  for_each = var.secret_names
  project  = var.project_id
  role     = "roles/secretmanager.secretAccessor"
  member   = "serviceAccount:${google_service_account.runtime.email}"
}

resource "google_secret_manager_secret" "runtime" {
  for_each  = var.secret_names
  secret_id = each.value
  replication {
    user_managed {
      replicas { location = var.region }
    }
  }
}

resource "google_iam_workload_identity_pool" "bitbucket" {
  workload_identity_pool_id = "spine-bitbucket-${var.runtime_profile}"
  display_name              = "Spine Bitbucket Pipelines"
  description               = "Federated identity for Bitbucket Pipelines, not long-lived service-account keys."
}

resource "google_iam_workload_identity_pool_provider" "bitbucket" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.bitbucket.workload_identity_pool_id
  workload_identity_pool_provider_id = "bitbucket-oidc"
  display_name                       = "Bitbucket OIDC"
  description                        = "Bitbucket Pipelines OpenID Connect provider"
  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repositoryUuid"
  }
  oidc {
    issuer_uri        = "https://api.bitbucket.org/2.0/workspaces/${var.bitbucket_workspace}/pipelines-config/identity/oidc"
    allowed_audiences = ["ari:cloud:bitbucket::workspace/${var.bitbucket_workspace_uuid}"]
  }
}

resource "google_service_account_iam_member" "bitbucket_deployer" {
  service_account_id = google_service_account.deployer.id
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/projects/${var.project_id}/locations/global/workloadIdentityPools/${google_iam_workload_identity_pool.bitbucket.workload_identity_pool_id}/attribute.repository/${var.bitbucket_repository_uuid}"
}

resource "google_service_account_iam_member" "deployer_runtime_user" {
  service_account_id = google_service_account.runtime.id
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_cloud_run_service" "services" {
  for_each = local.cloud_run_services
  name     = each.key
  location = var.region
  template {
    spec {
      service_account_name = google_service_account.runtime.email
      containers {
        image = each.value
        env {
          name  = "NODE_ENV"
          value = "production"
        }
        env {
          name  = "RUNTIME_PROFILE"
          value = var.runtime_profile
        }
        dynamic "env" {
          for_each = local.secret_environment
          content {
            name = env.key
            value_from {
              secret_key_ref {
                secret  = env.value
                version = "latest"
              }
            }
          }
        }
        env {
          name  = "SPINE_FABRIC_OBJECT_PROVIDER"
          value = "s3"
        }
        env {
          name  = "SPINE_FABRIC_OBJECT_REGION"
          value = var.region
        }
        env {
          name  = "SPINE_FABRIC_OBJECT_BUCKET"
          value = "spine-fabric-${var.runtime_profile}"
        }
        env {
          name  = "SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE"
          value = "false"
        }
      }
    }
  }
  traffic {
    type    = "TRAFFIC_TYPE_LATEST"
    percent = 100
  }
}

resource "google_cloud_run_service_iam_member" "public_invoker" {
  for_each = var.allow_unauthenticated ? local.cloud_run_services : {}
  project  = var.project_id
  location = var.region
  service  = each.key
  role     = "roles/run.invoker"
  member   = "allUsers"
}
