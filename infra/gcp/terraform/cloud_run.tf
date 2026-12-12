locals {
  service_invoker_list = flatten([
    for service_name, service in var.services : [
      for member in service.invoker_members : {
        key          = "${service_name}|${member}"
        service_name = service_name
        member       = member
      }
    ]
  ])

  service_invokers = { for binding in local.service_invoker_list : binding.key => binding }
}

resource "google_cloud_run_v2_service" "services" {
  for_each = var.services

  name                = each.key
  location            = var.region
  project             = var.project_id
  ingress             = each.value.ingress
  deletion_protection = var.cloud_run_deletion_protection
  labels              = var.labels

  template {
    service_account                  = google_service_account.runtime.email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    max_instance_request_concurrency = each.value.concurrency
    timeout                          = each.value.request_timeout

    scaling {
      min_instance_count = each.value.min_instances
      max_instance_count = each.value.max_instances
    }

    containers {
      image = each.value.image

      ports {
        container_port = each.value.port
      }

      resources {
        limits = {
          cpu    = each.value.cpu
          memory = each.value.memory
        }
      }

      dynamic "env" {
        for_each = each.value.environment

        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = each.value.secret_environment

        content {
          name = env.key

          value_source {
            secret_key_ref {
              secret  = env.value.secret
              version = env.value.version
            }
          }
        }
      }
    }
  }

  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

  depends_on = [
    google_project_iam_member.runtime,
    google_secret_manager_secret_iam_member.runtime_accessor,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "invokers" {
  for_each = local.service_invokers

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.services[each.value.service_name].name
  role     = "roles/run.invoker"
  member   = each.value.member
}
