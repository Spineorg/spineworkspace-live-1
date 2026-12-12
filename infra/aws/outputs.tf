output "cluster_name" { value = aws_ecs_cluster.spine.name }
output "database_endpoint" { value = aws_db_instance.spine.address, sensitive = false }
output "service_names" { value = keys(aws_ecs_service.spine) }
output "runtime_profile" { value = var.runtime_profile }
output "spine_fabric_bucket" { value = aws_s3_bucket.spine_fabric.id }
