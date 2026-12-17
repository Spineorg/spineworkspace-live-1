terraform {
  required_version = ">= 1.7"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.80" }
  }
}
provider "aws" { region = var.aws_region }

resource "aws_ecs_cluster" "spine" { name = "spine-${var.runtime_profile}" }
resource "aws_ecs_cluster_capacity_providers" "spine" {
  cluster_name = aws_ecs_cluster.spine.name
  capacity_providers = ["FARGATE"]
  default_capacity_provider_strategy { capacity_provider = "FARGATE", weight = 1 }
}
resource "aws_service_discovery_private_dns_namespace" "spine" {
  name = "spine.local"
  vpc = var.vpc_id
}
resource "aws_db_subnet_group" "spine" {
  name = "spine-${var.runtime_profile}"
  subnet_ids = var.private_subnet_ids
}
resource "aws_db_instance" "spine" {
  identifier = "spine-${var.runtime_profile}"
  engine = "mysql"
  engine_version = "8.4"
  instance_class = "db.t4g.micro"
  allocated_storage = 20
  db_subnet_group_name = aws_db_subnet_group.spine.name
  username = var.database_username
  password = var.database_password
  db_name = "spine_${var.runtime_profile}"
  publicly_accessible = false
  skip_final_snapshot = false
  final_snapshot_identifier = "spine-${var.runtime_profile}-final-snapshot"
  backup_retention_period = 7
  storage_encrypted = true
}
resource "aws_cloudwatch_log_group" "spine" {
  name = "/ecs/spine-${var.runtime_profile}"
  retention_in_days = 30
}
resource "aws_ecr_repository" "spine" {
  for_each = toset(["marketing", "platform", "workbench", "one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway"])
  name = "spine-${each.key}"
  image_scanning_configuration { scan_on_push = true }
}
resource "aws_secretsmanager_secret" "database_url" {
  name = "spine-${var.runtime_profile}/database-url"
  description = "RDS MySQL connection URL for the Spine runtime"
}
resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id = aws_secretsmanager_secret.database_url.id
  secret_string = jsonencode({
    username = var.database_username
    password = var.database_password
    engine = "mysql"
    host = aws_db_instance.spine.address
    port = 3306
    dbname = "spine_${var.runtime_profile}"
    url = "mysql://${var.database_username}:${var.database_password}@${aws_db_instance.spine.address}:3306/spine_${var.runtime_profile}"
  })
}
data "aws_iam_policy_document" "secrets" {
  statement {
    effect = "Allow"
    actions = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret_version.database_url.arn]
  }
}
resource "aws_iam_role_policy" "secrets" {
  name = "spine-ecs-secrets-${var.runtime_profile}"
  role = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.secrets.json
}
data "aws_caller_identity" "current" {}

resource "aws_s3_bucket" "spine_fabric" {
  bucket = "spine-fabric-${var.runtime_profile}-${data.aws_caller_identity.current.account_id}"
}
resource "aws_s3_bucket_versioning" "spine_fabric" {
  bucket = aws_s3_bucket.spine_fabric.id
  versioning_configuration {
    status = "Enabled"
  }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "spine_fabric" {
  bucket = aws_s3_bucket.spine_fabric.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}
resource "aws_s3_bucket_public_access_block" "spine_fabric" {
  bucket = aws_s3_bucket.spine_fabric.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
data "aws_iam_policy_document" "spine_fabric_s3" {
  statement {
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.spine_fabric.arn]
  }
  statement {
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.spine_fabric.arn}/*"]
  }
}
resource "aws_iam_role_policy" "spine_fabric_s3" {
  name = "spine-fabric-s3-${var.runtime_profile}"
  role = aws_iam_role.spine_fabric_task.id
  policy = data.aws_iam_policy_document.spine_fabric_s3.json
}
resource "aws_iam_role" "spine_fabric_task" {
  name = "spine-fabric-task-${var.runtime_profile}"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
# The gateway is a Cloudflare Worker (services/gateway/wrangler.toml), so it has no ECS task. The port lists below
# keep "gateway" first so the other services stay on ports 4102-4108.
resource "aws_ecs_task_definition" "spine" {
  for_each = toset(["one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway"])
  family = "spine-${each.key}-${var.runtime_profile}"
  requires_compatibilities = ["FARGATE"]
  network_mode = "awsvpc"
  cpu = 256
  memory = 512
  execution_role_arn = aws_iam_role.execution.arn
  task_role_arn = each.key == "spine-fabric" ? aws_iam_role.spine_fabric_task.arn : aws_iam_role.task.arn
  container_definitions = jsonencode([{
    name = each.key
    image = "${aws_ecr_repository.spine[each.key].repository_url}:${var.container_image_tag}"
    essential = true
    portMappings = [{ containerPort = 4100 + index(["gateway", "one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway"], each.key) + 1, hostPort = 4100 + index(["gateway", "one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway"], each.key) + 1 }]
    environment = concat([
      { name = "NODE_ENV", value = "production" },
      { name = "RUNTIME_PROFILE", value = var.runtime_profile },
      { name = "PORT", value = tostring(4100 + index(["gateway", "one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway"], each.key) + 1) }
    ], each.key == "mcp-connector" ? [
      { name = "MCP_REQUIRE_OAUTH", value = "1" },
      { name = "MCP_SAMPLE_DATA", value = "0" },
      { name = "MCP_ALLOWED_ORIGINS", value = join(",", var.mcp_allowed_origins) },
      { name = "ONE_AUTH_JWKS_URL", value = var.one_auth_jwks_url },
      { name = "ONE_AUTH_ISSUER", value = var.one_auth_issuer },
      { name = "ONE_AUTH_AUDIENCE", value = var.one_auth_audience },
      { name = "SPINE_GATEWAY_URL", value = var.spine_gateway_url }
    ] : [], each.key == "spine-fabric" ? [
      { name = "SPINE_FABRIC_DATABASE_ENGINE", value = "mysql" },
      { name = "FABRIC_REQUIRE_OAUTH", value = "1" },
      { name = "ONE_AUTH_JWKS_URL", value = var.one_auth_jwks_url },
      { name = "ONE_AUTH_ISSUER", value = var.one_auth_issuer },
      { name = "ONE_AUTH_AUDIENCE", value = var.one_auth_audience },
      { name = "SPINE_FABRIC_OBJECT_PROVIDER", value = "s3" },
      { name = "SPINE_FABRIC_OBJECT_BUCKET", value = aws_s3_bucket.spine_fabric.id },
      { name = "SPINE_FABRIC_OBJECT_REGION", value = var.aws_region },
      { name = "SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE", value = "false" }
    ] : [], each.key == "platform" ? [
      { name = "SPINE_GATEWAY_URL", value = var.spine_gateway_url },
      { name = "GOVERNED_EXECUTION_PERSISTENCE", value = "auto" }
    ] : [], each.key == "payment-gateway" ? [
      { name = "PLATFORM_BILLING_URL", value = var.platform_billing_url }
    ] : [], each.key == "execution" ? [
      { name = "PLATFORM_EXECUTION_URL", value = var.platform_execution_url }
    ] : [])
    secrets = concat([
      { name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret_version.database_url.arn }
    ], each.key == "spine-fabric" ? [
      { name = "SPINE_FABRIC_DATABASE_URL", valueFrom = aws_secretsmanager_secret_version.database_url.arn }
    ] : [])
    logConfiguration = {
      logDriver = "awslogs"
      options = { awslogs-group = aws_cloudwatch_log_group.spine.name, awslogs-region = var.aws_region, awslogs-stream-prefix = each.key }
    }
  }])
}
resource "aws_iam_role" "execution" {
  name = "spine-ecs-execution-${var.runtime_profile}"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy_attachment" "execution" {
  role = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role" "task" {
  name = "spine-ecs-task-${var.runtime_profile}"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_ecs_service" "spine" {
  for_each = toset(["one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway"])
  name = each.key
  cluster = aws_ecs_cluster.spine.id
  task_definition = each.key
  desired_count = 1
  launch_type = "FARGATE"
  service_registries { registry_arn = aws_service_discovery_service.spine[each.key].arn }
  network_configuration {
    subnets = var.private_subnet_ids
    assign_public_ip = false
  }
}
resource "aws_service_discovery_service" "spine" {
  for_each = toset(["one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway"])
  name = each.key
  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.spine.id
    dns_records { ttl = 10, type = "A" }
    routing_policy = "MULTIVALUE"
  }
  health_config { failure_threshold = 1, resource_path = "/health/ready", type = "HTTP" }
}
