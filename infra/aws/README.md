# Deploy Umon on AWS

The AWS project Region is **Mumbai (`ap-south-1`)**. Confirm it in AWS Settings under **View all projects → Overview → Additional Info → Region**. The CDK stacks are pinned to this Region.

| Component | Where it runs |
| --- | --- |
| Next.js storefront and Clerk middleware | Amplify Gen 3 Hosting |
| FastAPI and the Umon MCP server | Two containers in one ECS Fargate task |
| Public API, MCP, OAuth discovery and Razorpay webhooks | HTTPS Application Load Balancer |
| Persistent store data | Your existing MongoDB Atlas database |
| Server credentials | AWS Secrets Manager and Amplify environment secrets |

The Python services share a private Fargate task. Store chat reaches MCP over loopback, while external MCP clients connect through the load balancer. The task count stays at one because MCP sessions live in the MCP process. Backend rollouts can interrupt current requests and sessions. The single NAT gateway gives Atlas a stable IP to allowlist. It is also a single egress dependency.

## 1. Set up Agent Toolkit for AWS

Use the AWS CLI v2 and the named profile **`umon`**. Install the current CLI from the [AWS CLI install guide](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html). Use AWS browser sign-in for the new AWS experience. The CLI session lasts up to 12 hours and can be renewed for up to 90 days.

```text
aws --version
aws configure set region ap-south-1 --profile umon
aws login --region ap-south-1 --profile umon
aws sts get-caller-identity --profile umon
aws configure agent-toolkit --yes --region us-east-1 --profile umon
aws agent-toolkit list-available-skills --region us-east-1 --profile umon
```

Complete browser sign-in and any Toolkit wizard prompts in your terminal. Use `aws login --remote` if the browser cannot open on that machine. The Toolkit commands use `us-east-1` as specified by AWS. Application infrastructure and Amplify commands use `ap-south-1`.

For each generated `aws-mcp` entry, merge `AWS_MCP_PROXY_PROFILES=umon` into its environment and restart the agent. Preserve any existing MCP configuration. To add another AWS project later, sign in with a separate profile and add its name to the space-separated profile list. The AWS Toolkit MCP server is for AWS operations. Umon's shopping MCP server runs in ECS.

[Official AWS Toolkit setup instructions](https://github.com/aws/agent-toolkit-for-aws/blob/main/setup-instructions/setup.md)

## 2. Prepare the deployment

These steps create billable AWS resources. Check the plan and spend limit in AWS Settings under **Billing**. The main recurring costs are the load balancer, NAT gateway and public IP, the Fargate task, Amplify builds and hosting, log ingestion, and Atlas.

- Choose a DNS name you control for the backend, such as `api.example.com`. Request and validate an ACM certificate covering that name **in `ap-south-1`**. Keep its ARN.
- Create a Secrets Manager secret in `ap-south-1` using the console's JSON key/value editor. Keep its full ARN. Use `MONGODB_URI`, `GROQ_API_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. Include all five keys. Use empty values for the three Razorpay settings until payments are configured. Start with Razorpay test credentials.
- Use the same Clerk instance for storefront, API, and MCP. Have the public key, secret key, exact issuer and JWKS URL available. Use a production Clerk instance for public traffic.
- From `web/`, check for an existing Amplify Gen 3 app in your project before creating one. Use the exact HTTPS storefront origin printed by Amplify. Each backend stack accepts one storefront origin.

```text
aws amplifygen3 app list --region ap-south-1 --profile umon
aws amplifygen3 app get --app umon --region ap-south-1 --profile umon
aws amplifygen3 create --name umon --region ap-south-1 --profile umon
```

Run `create` only for a new app. Confirm `app list` works in Mumbai before creating resources. The checked-in `web/amplify.jsonc` installs the locked dependencies and builds Next.js SSR with the AWS adapter. The app has no Amplify-managed database or auth backend. Clerk and MongoDB retain those responsibilities.

## 3. Deploy the network and backend from GitHub

GitHub-hosted runners build and publish the Docker image. Docker on your laptop is optional. The workflow only receives short-lived AWS credentials by OIDC. The database URI, Groq key, and Razorpay keys stay in Secrets Manager.

### One-time project setup

From `infra/aws/`, bootstrap CDK and create the GitHub trust role. Replace `<AWS_PROJECT_ID>` with the 12-digit value from `aws sts get-caller-identity`.

```text
npm ci
npm exec -- cdk bootstrap aws://<AWS_PROJECT_ID>/ap-south-1 --profile umon
aws cloudformation deploy --template-file github-oidc.yaml --stack-name UmonGitHubOIDC --capabilities CAPABILITY_IAM --region ap-south-1 --profile umon
```

If the AWS project already has the GitHub OIDC provider, add `--parameter-overrides CreateGitHubOidcProvider=false` to the CloudFormation command. The role trusts only `Gnanesh09/pymcp-test` on `feature/umon-store-ai-chat` by default. Use a branch you control and review changes to its deployment workflow. If you move deployment to `main`, change both the role's `DeploymentBranch` and the GitHub variable `AWS_DEPLOY_BRANCH` to `main`. The GitHub role can assume only the standard Mumbai CDK bootstrap roles. CloudFormation uses the permissions of that project's bootstrap execution role.

In [the repository settings](https://github.com/Gnanesh09/pymcp-test/settings/variables/actions), under **Secrets and variables → Actions → Variables**, add these values. They are identifiers and configuration, so no secret values go into GitHub.

| Variable | Value |
| --- | --- |
| `AWS_PROJECT_ID` | 12-digit AWS project ID |
| `AWS_DEPLOY_ROLE_ARN` | `GitHubDeployRoleArn` output from the `UmonGitHubOIDC` stack |
| `AWS_DEPLOY_BRANCH` | Optional. Defaults to `feature/umon-store-ai-chat` |
| `UMON_BACKEND_DOMAIN` | Backend DNS name without `https://` |
| `UMON_FRONTEND_ORIGIN` | Exact storefront HTTPS origin without a trailing slash |
| `UMON_CERTIFICATE_ARN` | ACM certificate ARN |
| `UMON_RUNTIME_SECRET_ARN` | ARN of the Secrets Manager JSON secret |
| `UMON_CLERK_ISSUER` | Exact Clerk issuer URL |
| `UMON_CLERK_JWKS_URL` | Clerk JWKS URL |
| `UMON_ADMIN_CLERK_USER_IDS` | Optional administrator allowlist. An empty value disables admin access |
| `UMON_MONGODB_DB` | Optional Atlas database name. Defaults to `umon` |
| `UMON_GROQ_MODEL` | Optional Groq model. Defaults to `openai/gpt-oss-20b` |

### First deployment

1. In GitHub **Actions → Deploy Umon backend to AWS**, run the workflow with target `network` on the trusted branch. GitHub exposes **Run workflow** after the workflow file is present on the repository's default branch. To start before merging, set `AWS_DEPLOY_ON_PUSH=true` and `AWS_DEPLOY_TARGET=network`, then push a commit to the trusted branch. An empty commit works.
2. Add the `MongoDbEgressAddress` from the run's **Summary** to the MongoDB Atlas allowlist as a `/32`. If you use Atlas private networking, configure routing and DNS before continuing.
3. Run the workflow with target `backend`. If using push deployments, set `AWS_DEPLOY_TARGET=backend` first and push again. The runner builds the Python Docker image, publishes it to the CDK bootstrap ECR repository, and deploys FastAPI and MCP on ECS.
4. Point the backend hostname to `LoadBalancerDns` using a DNS alias or a CNAME for a subdomain. Then configure the storefront.

Push deployments are opt-in. Keep `AWS_DEPLOY_ON_PUSH` unset or `false` if you prefer manual runs. A push whose last commit message contains `[skip umon deploy]` runs validation only.

## 4. Local backend deployment alternative

Run from `infra/aws/` with Docker and Node.js available. Get the AWS project ID from `aws sts get-caller-identity` and bootstrap it once in Mumbai.

```text
npm ci
npm run synth
npm test
npm exec -- cdk bootstrap aws://<AWS_PROJECT_ID>/ap-south-1 --profile umon
npm exec -- cdk deploy UmonNetwork --profile umon
```

Add the `MongoDbEgressAddress` output as a single-IP `/32` entry in the Atlas network access list before deploying the backend. If you use Atlas private networking, provide a route and DNS for it before starting ECS.

Replace the sample values in this command. `FrontendOrigin` must match the Amplify or custom storefront origin, with no trailing slash. `ClerkIssuer` must match the token's issuer exactly.

```bash
npm exec -- cdk deploy UmonBackend --exclusively --profile umon \
  --parameters BackendDomain=api.example.com \
  --parameters FrontendOrigin=https://your-storefront-origin.example \
  --parameters CertificateArn=arn:aws:acm:ap-south-1:PROJECT_ID:certificate/CERT_ID \
  --parameters RuntimeSecretArn=arn:aws:secretsmanager:ap-south-1:PROJECT_ID:secret:SECRET_NAME \
  --parameters ClerkIssuer=https://your-clerk-domain.example \
  --parameters ClerkJwksUrl=https://your-clerk-domain.example/.well-known/jwks.json
```

Join the lines into one command in PowerShell. If you use a database other than `umon`, pass `--parameters MongoDb=YOUR_DATABASE`. To enable store admin access, pass `--parameters AdminClerkUserIds=user_ID_ONE,user_ID_TWO`. An empty value disables all admin endpoints. The API checks the signed-in Clerk user against this list.

Point your backend DNS name to `LoadBalancerDns` with a DNS alias or a CNAME for a subdomain. Configure the exact storefront origin in Clerk. If using Razorpay, set the test webhook URL to `https://api.example.com/api/payments/webhook` with the matching signing secret. Restart ECS tasks after rotating backend secrets so they reload the current values.

## 5. Connect the Amplify storefront to GitHub

Run from `web/`. Set the nonsecret values against the intended Amplify environment. This example uses `preview`. Use the CLI output to identify the environment and its actual URL.

```text
aws amplifygen3 var set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY YOUR_CLERK_PUBLISHABLE_KEY -e preview --region ap-south-1 --profile umon
aws amplifygen3 var set NEXT_PUBLIC_API_BASE_URL https://api.example.com/api -e preview --region ap-south-1 --profile umon
aws amplifygen3 var set NEXT_PUBLIC_MCP_BASE_URL https://api.example.com -e preview --region ap-south-1 --profile umon
aws amplifygen3 var set CLERK_SECRET_KEY --secret -e preview --region ap-south-1 --profile umon
```

Enter the Clerk secret only at the secure CLI prompt. `NEXT_PUBLIC_MCP_BASE_URL` is the backend **base URL** without `/mcp`. The storefront appends the path for MCP connections. The server-side OAuth completion route uses the same base URL.

Connect the repository and point Amplify at `web/`. If the CLI prints an authorization URL, open that AWS Console page, grant the Amplify Gen 3 GitHub App access to this repository, and rerun the connection command.

```text
aws amplifygen3 app edit --app umon --root-dir web --region ap-south-1 --profile umon
aws amplifygen3 app edit --app umon --git https://github.com/Gnanesh09/pymcp-test --git-branch main --region ap-south-1 --profile umon
aws amplifygen3 env edit --env production --deploy-on-push disable --region ap-south-1 --profile umon
aws amplifygen3 env edit --env preview --git-branch feature/umon-store-ai-chat --deploy-on-push enable --deploy-on-pull-request disable --deploy-on-fork-pull-request disable --region ap-south-1 --profile umon
```

Connect from `web/`, where the Amplify config identifies the app. Push to the feature branch to trigger the first preview build. Connecting a branch does not replay a previous push. When ready to enable production deployments, configure production variables and its Clerk origin first.

## 6. Verify and operate

```bash
curl -fsS https://api.example.com/api/health
curl -fsS https://api.example.com/health
curl -fsS https://api.example.com/.well-known/oauth-protected-resource/mcp
```

- Sign in to Amplify and open **AI**. Ask for a movie-night combo, then say **Add all 2 units**. Verify the shared cart totals.
- Review checkout and try a Razorpay test payment or a funded test agent. Check Orders after any uncertain payment response.
- Use the **MCP endpoint** output ending in `/mcp` for the external ChatGPT connection.
- Check ECS service events and the CloudWatch service log group if a target stays unhealthy. The task waits for MongoDB during startup. An Atlas allowlist or DNS problem blocks both containers.
- ECS rolls back a failed deployment through its deployment circuit breaker. A deliberate backend rollback uses a previous source revision and CDK deployment. Amplify frontend rollback and MongoDB data restoration are separate operations.

The CDK stacks manage the AWS network and backend resources. Keep the Amplify app, ACM certificate, DNS record, Atlas database, and Secrets Manager secret under their respective project owners. Before tearing down an environment, decide which services and data to retain. Deleting these CDK stacks does not delete Atlas data or the imported secrets and certificate.
