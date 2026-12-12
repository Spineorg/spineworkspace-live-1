variable "project_id" {
  description = "Google Cloud project ID. No project is inferred or created."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "project_id must be a valid Google Cloud project ID."
  }
}

variable "region" {
  description = "Google Cloud region for Artifact Registry and Cloud Run."
  type        = string
  default     = "asia-south1"
}

variable "name_prefix" {
  description = "Prefix for bootstrap resource names."
  type        = string
  default     = "spine"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,24}$", var.name_prefix))
    error_message = "name_prefix must start with a letter and contain only lowercase letters, digits, and hyphens."
  }
}

variable "labels" {
  description = "Labels applied to supported resources. Do not place secrets in labels."
  type        = map(string)
  default = {
    managed_by = "terraform"
    product    = "spineworkspace"
  }
}

variable "artifact_repository_id" {
  description = "Artifact Registry Docker repository ID."
  type        = string
  default     = "spineworkspace"
}

variable "runtime_service_account_id" {
  description = "Service account ID used by Cloud Run services."
  type        = string
  default     = "spine-runtime"
}

variable "deployer_service_account_id" {
  description = "Service account ID used by the governed deployment lane."
  type        = string
  default     = "spine-deployer"
}

variable "bitbucket_workspace" {
  description = "Bitbucket workspace slug used in the OIDC issuer URL."
  type        = string
  default     = "iworg"
}

variable "bitbucket_workspace_uuid" {
  description = "Exact Bitbucket workspace UUID as emitted in OIDC claims, including braces when present."
  type        = string
}

variable "bitbucket_repository_uuid" {
  description = "Exact Bitbucket repository UUID as emitted in OIDC claims, including braces when present."
  type        = string
}

variable "bitbucket_branch" {
  description = "Only this Bitbucket branch may federate to the deployer identity."
  type        = string
  default     = "main"

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9._/-]*$", var.bitbucket_branch))
    error_message = "bitbucket_branch contains unsupported characters."
  }
}

variable "secret_names" {
  description = "Secret Manager resource names to create. Names and references only; never secret values."
  type        = set(string)
  default     = []
}

variable "cloud_run_deletion_protection" {
  description = "Prevent Terraform from deleting declared Cloud Run services."
  type        = bool
  default     = true
}

variable "services" {
  description = "Optional Cloud Run services. Empty by default; add only a verified image with a deterministic HTTP start command."
  type = map(object({
    image              = string
    port               = optional(number, 8080)
    cpu                = optional(string, "1")
    memory             = optional(string, "512Mi")
    min_instances      = optional(number, 0)
    max_instances      = optional(number, 10)
    concurrency        = optional(number, 80)
    request_timeout    = optional(string, "300s")
    ingress            = optional(string, "INGRESS_TRAFFIC_ALL")
    environment        = optional(map(string), {})
    secret_environment = optional(map(object({ secret = string, version = optional(string, "latest") })), {})
    invoker_members    = optional(set(string), [])
  }))

  default = {}

  validation {
    condition = alltrue([
      for service in values(var.services) : can(regex("^[^[:space:]]+$", service.image))
    ])
    error_message = "Every Cloud Run service requires a non-empty image reference without whitespace."
  }

  validation {
    condition = alltrue([
      for service in values(var.services) :
      contains(["INGRESS_TRAFFIC_ALL", "INGRESS_TRAFFIC_INTERNAL_ONLY", "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"], service.ingress)
    ])
    error_message = "services.ingress must be a supported Cloud Run ingress value."
  }

  validation {
    condition = alltrue([
      for service in values(var.services) :
      service.port > 0 && service.port <= 65535 && service.min_instances >= 0 && service.max_instances >= service.min_instances
    ])
    error_message = "Service ports and scaling bounds are invalid."
  }
}
