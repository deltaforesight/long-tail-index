#!/bin/bash
# Hosts the app on AWS: stack.yaml as the CloudFormation stack "solana-index".
#   deploy.sh stack            create or update the stack
#   deploy.sh settings FILE    store FILE's KEY=VALUE lines (the variables of .env.example) for the instance;
#                              a value naming an existing file, such as a keypair path, is stored as that file's content
#   deploy.sh release          build the committed HEAD on the instance and switch to it
# "stack" needs an administrator and OPERATOR_USER, the IAM user allowed to assume the role SolanaIndexOperator;
# that role is enough for the other two. Uses the AWS CLI's current credentials. AWS_REGION defaults to us-west-2.
set -euo pipefail
export AWS_REGION=${AWS_REGION:-us-west-2} AWS_PAGER=
stack=solana-index
here=$(cd "$(dirname "$0")" && pwd)
output() { aws cloudformation describe-stacks --stack-name $stack --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }

case ${1:-} in
stack)
  list=$(aws ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing \
    --query 'PrefixLists[0].PrefixListId' --output text)
  aws cloudformation deploy --stack-name $stack --template-file "$here/stack.yaml" --capabilities CAPABILITY_NAMED_IAM \
    --parameter-overrides CloudFrontPrefixList="$list" OperatorUser="${OPERATOR_USER:?the IAM user who will operate it}" --tags Project=$stack --no-fail-on-empty-changeset
  output Url
  ;;
settings)
  while IFS='=' read -r key value; do
    [[ $key =~ ^[A-Z_]+$ && -n $value ]] || continue
    [[ -f $value ]] && value=$(tr -d ' \n' < "$value")
    aws ssm put-parameter --name "/$stack/$key" --type SecureString --overwrite --value "$value" --query Version --output text >/dev/null
    echo "stored $key"
  done < "$2"
  ;;
release)
  root=$(git -C "$here" rev-parse --show-toplevel)
  key=release-$(git -C "$root" rev-parse --short HEAD).tgz
  git -C "$root" archive --format=tar.gz HEAD | aws s3 cp - "s3://$(output ReleaseBucket)/$key" --only-show-errors
  instance=$(output Instance)
  command=$(aws ssm send-command --instance-ids "$instance" --document-name AWS-RunShellScript \
    --parameters "commands=['/usr/local/bin/solana-index-deploy $key']" --query Command.CommandId --output text)
  status=Pending
  while [[ $status =~ ^(Pending|InProgress|Delayed)$ ]]; do
    sleep 10
    status=$(aws ssm get-command-invocation --command-id "$command" --instance-id "$instance" --query Status --output text 2>/dev/null || echo Pending)
  done
  aws ssm get-command-invocation --command-id "$command" --instance-id "$instance" \
    --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
  [[ $status == Success ]] || exit 1
  url=$(output Url)
  for attempt in $(seq 30); do
    curl --silent --fail --max-time 10 "$url/healthz" && echo " $url" && exit 0
    sleep 5
  done
  echo "No answer from $url/healthz" >&2; exit 1
  ;;
*)
  sed -n '2,8p' "$0"; exit 2
  ;;
esac
