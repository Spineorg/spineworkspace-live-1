variable "aws_region" { type = string, default = "us-east-1" }
variable "runtime_profile" { type = string, default = "external" }
variable "vpc_id" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "public_subnet_ids" { type = list(string) }
variable "database_username" { type = string, default = "spine" }
variable "database_password" { type = string, sensitive = true }
variable "domain_name" { type = string, default = "spineworkspace.com" }
variable "container_image_tag" { type = string, default = "latest" }
