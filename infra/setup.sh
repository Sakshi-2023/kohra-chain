#!/bin/bash
# Run this in AWS CloudShell. It creates the resources in template.yaml,
# then prints the text to paste into web/config.js.
set -euo pipefail
cd "$(dirname "$0")"
REGION="${AWS_REGION:?Open CloudShell from the AWS console, then run this again}"

aws cloudformation deploy --region "$REGION" --stack-name kohra-chain \
  --template-file template.yaml --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset

POOL=$(aws cloudformation describe-stacks --region "$REGION" --stack-name kohra-chain \
  --query "Stacks[0].Outputs[?OutputKey=='IdentityPoolId'].OutputValue" --output text)
ENDPOINT=$(aws iot describe-endpoint --region "$REGION" --endpoint-type iot:Data-ATS \
  --query endpointAddress --output text)

cat <<EOF

Done. Replace everything in web/config.js with this:

export const config = {
  region: "$REGION",
  identityPoolId: "$POOL",
  iotEndpoint: "$ENDPOINT",
};
EOF
