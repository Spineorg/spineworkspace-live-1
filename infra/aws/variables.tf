variable "aws_region" { type = string, default = "us-east-1" }
variable "runtime_profile" { type = string, default = "external" }
variable "vpc_id" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "public_subnet_ids" { type = list(string) }
variable "database_username" { type = string, default = "spine" }
variable "database_password" { type = string, sensitive = true }
variable "domain_name" { type = string, default = "spineworkspace.com" }
variable "container_image_tag" { type = string, default = "latest" }

variable "one_auth_jwks_url" {
  type = string
  validation {
    condition     = can(regex("^https://", var.one_auth_jwks_url))
    error_message = "ONE_AUTH_JWKS_URL must be an HTTPS URL."
  }
}
variable "one_auth_issuer" { type = string, default = "https://auth.spineworkspace.com" }
variable "one_auth_audience" { type = string, default = "spine-runtime" }
variable "spine_gateway_url" {
  type    = string
  default = "https://gateway.spineworkspace.com"
  validation {
    condition     = can(regex("^https://", var.spine_gateway_url))
    error_message = "SPINE_GATEWAY_URL must be an HTTPS URL in production."
  }
}
variable "mcp_allowed_origins" { type = list(string), default = [] }
variable "platform_billing_url" {
  type    = string
  default = "https://platform.spineworkspace.com"
  validation {
    condition     = can(regex("^https://", var.platform_billing_url))
    error_message = "PLATFORM_BILLING_URL must be an HTTPS URL in production."
  }
}
variable "platform_execution_url" {
  type    = string
  default = "https://platform.spineworkspace.com"
  validation {
    condition     = can(regex("^https://", var.platform_execution_url))
    error_message = "PLATFORM_EXECUTION_URL must be an HTTPS URL in production."
  }
}
