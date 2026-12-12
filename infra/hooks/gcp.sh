#!/bin/sh
set -eu
: "${RUN_GCP_DEPLOY:=0}"
: "${RUN_GCP_APPLY:=0}"
if [ "$RUN_GCP_DEPLOY" != "1" ]; then
  printf 'gcp: dry-run only; no external runtime changed\n'
  exit 0
fi

: "${GOOGLE_CLOUD_PROJECT:?Google Cloud project ID is required}"
: "${GOOGLE_CLOUD_REGION:=asia-south1}"
: "${TF_VAR_bitbucket_workspace_uuid:?Bitbucket workspace UUID is required}"
: "${TF_VAR_bitbucket_repository_uuid:?Bitbucket repository UUID is required}"
: "${TF_VAR_bitbucket_branch:=main}"
export TF_VAR_project_id="$GOOGLE_CLOUD_PROJECT"
export TF_VAR_region="$GOOGLE_CLOUD_REGION"
export TF_VAR_bitbucket_workspace_uuid TF_VAR_bitbucket_repository_uuid TF_VAR_bitbucket_branch

terraform -chdir=infra/gcp/terraform fmt -check
terraform -chdir=infra/gcp/terraform init -input=false
terraform -chdir=infra/gcp/terraform validate
terraform -chdir=infra/gcp/terraform plan -input=false -out=/tmp/spine-gcp.tfplan

if [ "$RUN_GCP_APPLY" = "1" ]; then
  : "${GCP_DEPLOY_APPROVED:?Explicit GCP apply approval is required}"
  terraform -chdir=infra/gcp/terraform apply -input=false -auto-approve /tmp/spine-gcp.tfplan
else
  printf 'gcp: plan created; apply requires separate explicit approval and independent readback\n'
fi
