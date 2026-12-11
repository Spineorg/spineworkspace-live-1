variable "project_id" {
  description = "Google Cloud project identifier supplied through an approved deployment plan."
  type        = string
}

variable "region" {
  description = "Google Cloud region for Artifact Registry, secrets, and optional Cloud Run services."
  type        = string
  default     = "asia-south1"
}

variable "runtime_profile" {
  description = "Runtime profile: development, customer_zero, or external."
  type        = string
  default     = "external"
  validation {
    condition     = contains(["development", "customer_zero", "external"], var.runtime_profile)
    error_message = "Unsupported runtime profile."
  }
}

variable "cloud_run_services" {
  description = "Optional service name to container image mapping. Empty means no Cloud Run service is created."
  type        = map(string)
  default     = {}
}

variable "allow_unauthenticated" {
  description = "Allow public Cloud Run invocations. Disabled by default; anonymous access is never implicit."
  type        = bool
  default     = false
}

variable "secret_names" {
  description = "Secret identifiers only. No secret versions or values are created by this root."
  type        = set(string)
  default = [
    "database-url",
    "spine-fabric-database-url",
    "one-auth-jwks-url",
    "one-auth-issuer",
    "one-auth-audience",
    "spine-fabric-object-access-key-id",
    "spine-fabric-object-secret-access-key",
    "razorpay-key-id",
    "razorpay-key-secret",
    "razorpay-webhook-secret",
  ]
}

variable "bitbucket_workspace" {
  description = "Bitbucket workspace slug used in the OIDC issuer path."
  type        = string
  default     = "iworg"
}

variable "bitbucket_workspace_uuid" {
  description = "Bitbucket workspace UUID used as the OIDC audience, not a credential."
  type        = string
}

variable "bitbucket_repository_uuid" {
  description = "Repository UUID used to constrain the federated deployment identity."
  type        = string
}
