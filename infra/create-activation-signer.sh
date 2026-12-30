#!/usr/bin/env bash
# Run only in the operator's intended Google Cloud project after cost/IAM approval.
set -eu
: "${PROJECT_ID:?Set PROJECT_ID}"
: "${WORKER_EMAIL:?Set WORKER_EMAIL to a dedicated worker service account}"
: "${REGION:?Set REGION to a supported Cloud KMS region}"
if [[ "$WORKER_EMAIL" != *"@$PROJECT_ID.iam.gserviceaccount.com" ]]; then
  echo "Expected a worker service account in the selected project." >&2
  exit 1
fi
scope=(--project="$PROJECT_ID" --location="$REGION")
ring=treyl-activations
key=stellar-payout
if ! gcloud kms keyrings describe "$ring" "${scope[@]}" >/dev/null; then
  gcloud kms keyrings create "$ring" "${scope[@]}"
fi
scope+=(--keyring="$ring")
if ! gcloud kms keys describe "$key" "${scope[@]}" >/dev/null; then
  gcloud kms keys create "$key" "${scope[@]}" --purpose=asymmetric-signing --default-algorithm=ec-sign-ed25519 --protection-level=software
fi
algorithm=$(gcloud kms keys versions describe 1 --key="$key" "${scope[@]}" --format='value(algorithm)')
test "$algorithm" = EC_SIGN_ED25519
gcloud kms keys add-iam-policy-binding "$key" "${scope[@]}" --member="serviceAccount:$WORKER_EMAIL" --role=roles/cloudkms.signerVerifier >/dev/null
printf 'TREYL_KMS_VERSION=projects/%s/locations/%s/keyRings/%s/cryptoKeys/%s/cryptoKeyVersions/1\n' "$PROJECT_ID" "$REGION" "$ring" "$key"
