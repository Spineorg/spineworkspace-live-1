# DigitalOcean runtime

DigitalOcean is a compute runtime. Composio is an integration/OAuth provider, not a compute runtime.

## App Platform

`app.yaml` describes Marketing, Workbench, Platform, and all six microservices with a managed MySQL database. Configure secrets through DigitalOcean environment variables before deployment.

```bash
doctl apps create --spec infra/digitalocean/app.yaml
```

## Droplet

`droplet.tf` creates a VPC, managed MySQL cluster, Ubuntu droplet, and restricted firewall. `cloud-init.yaml` installs Docker and starts the production compose stack and Caddy host routing.

```bash
cd infra/digitalocean
terraform init
terraform apply -var="do_token=$DIGITALOCEAN_TOKEN" -var="ssh_fingerprint=$SSH_FINGERPRINT"
```

Do not place the DigitalOcean token, database password, provider secrets, or tenant data in these files. Configure One Auth, `DATABASE_URL`, and `PLATFORM_PROVISIONING_URL` through the secret channel for the selected runtime. Health must be observed through `/health/ready`, not inferred from a successful deployment.
