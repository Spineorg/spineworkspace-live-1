output "artifact_repository" {
  description = "Artifact Registry repository resource name."
  value       = google_artifact_registry_repository.containers.name
}

output "runtime_service_account_email" {
  description = "Cloud Run runtime identity."
  value       = google_service_account.runtime.email
}

output "deployer_service_account_email" {
  description = "Governed deployment identity."
  value       = google_service_account.deployer.email
}

output "bitbucket_workload_identity_provider" {
  description = "Full provider resource name used by Bitbucket OIDC credential configuration."
  value       = google_iam_workload_identity_pool_provider.bitbucket.name
}

output "cloud_run_service_uris" {
  description = "URIs of explicitly declared Cloud Run services."
  value       = { for name, service in google_cloud_run_v2_service.services : name => service.uri }
}
