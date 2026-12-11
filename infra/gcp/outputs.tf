output "artifact_registry" {
  description = "Artifact Registry repository for verified images."
  value       = google_artifact_registry_repository.spine.id
}

output "runtime_service_account" {
  description = "Least-privilege runtime identity."
  value       = google_service_account.runtime.email
}

output "deployer_service_account" {
  description = "Least-privilege deployment identity for Cloud Build and Cloud Run."
  value       = google_service_account.deployer.email
}

output "cloud_run_services" {
  description = "Declared optional Cloud Run services. Empty means no application service exists."
  value       = keys(local.cloud_run_services)
}

output "bitbucket_oidc_provider" {
  description = "Federated Bitbucket OIDC provider, without long-lived service-account keys."
  value       = google_iam_workload_identity_pool_provider.bitbucket.id
}
