terraform {
  required_providers {
    digitalocean = { source = "digitalocean/digitalocean", version = "~> 2.50" }
  }
}
variable "do_token" { type = string, sensitive = true }
variable "ssh_fingerprint" { type = string }
variable "runtime_profile" { type = string, default = "external" }
variable "source_archive_url" { type = string }
variable "admin_cidr" { type = string, default = "127.0.0.1/32" }
provider "digitalocean" { token = var.do_token }

resource "digitalocean_vpc" "spine" {
  name = "spine-${var.runtime_profile}"
  region = "nyc3"
  ip_range = "10.20.0.0/20"
}
resource "digitalocean_database_cluster" "spine" {
  name = "spine-${var.runtime_profile}"
  engine = "mysql"
  version = "8"
  size = "db-s-1vcpu-1gb"
  region = "nyc3"
  node_count = 1
  private_network_uuid = digitalocean_vpc.spine.id
}
resource "digitalocean_droplet" "spine" {
  name = "spine-${var.runtime_profile}"
  image = "ubuntu-24-04-x64"
  region = "nyc3"
  size = "s-2vcpu-4gb"
  vpc_uuid = digitalocean_vpc.spine.id
  ssh_keys = [var.ssh_fingerprint]
  user_data = templatefile("${path.module}/cloud-init.yaml", { runtime_profile = var.runtime_profile, source_archive_url = var.source_archive_url })
}
resource "digitalocean_firewall" "spine" {
  name = "spine-${var.runtime_profile}"
  droplet_ids = [digitalocean_droplet.spine.id]
  inbound_rule {
    protocol = "tcp"
    port_range = "22"
    source_addresses = [var.admin_cidr]
  }
  inbound_rule {
    protocol = "tcp"
    port_range = "80"
    source_addresses = ["0.0.0.0/0", "::/0"]
  }
  inbound_rule {
    protocol = "tcp"
    port_range = "443"
    source_addresses = ["0.0.0.0/0", "::/0"]
  }
  inbound_rule {
    protocol = "tcp"
    port_range = "3000-3001"
    source_addresses = [digitalocean_vpc.spine.ip_range]
  }
  inbound_rule {
    protocol = "tcp"
    port_range = "3306"
    source_addresses = [digitalocean_vpc.spine.ip_range]
  }
  outbound_rule {
    protocol = "tcp"
    port_range = "1-65535"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
}
output "droplet_ipv4" { value = digitalocean_droplet.spine.ipv4_address }
output "database_private_host" { value = digitalocean_database_cluster.spine.private_host }
output "runtime_profile" { value = var.runtime_profile }
