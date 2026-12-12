terraform {
  required_version = ">= 1.9.0, < 2.0.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 6.0.0, < 8.0.0"
    }
  }

  # Supply bucket and prefix with terraform init -backend-config. State must
  # never be committed to this repository.
  backend "gcs" {}
}
