# CloudBox

A personal cloud file storage app (sign in, upload, organize, download and delete your files),
built on a serverless AWS architecture as a hands-on learning project after the
AWS Solutions Architect Associate exam. Everything is defined with Terraform.

**Live:** [cloudbox.jorgegrajal.dev](https://cloudbox.jorgegrajal.dev) (log in with Google)

![CloudBox demo: folders, a direct-to-S3 upload, rename, download and delete](docs/demo.gif)

<sub>Recorded from the live app with Playwright and edited with HyperFrames: see [`demo/`](demo/).</sub>

## Architecture

![CloudBox AWS serverless architecture](docs/architecture.png)

<sub>Source: [`docs/architecture.drawio`](docs/architecture.drawio) (open it in
[diagrams.net](https://app.diagrams.net)).</sub>

- **Static site:** the React app is a set of static files in a private S3 bucket. CloudFront serves
  them over HTTPS and is the only thing allowed to read the bucket (Origin Access Control). The
  custom domain uses a free ACM certificate; its DNS records live in Cloudflare as "DNS only"
  CNAMEs, so CloudFront stays the only CDN.
- **Auth:** Cognito Managed Login (OAuth 2.0 authorization code flow with PKCE), with
  **"Continue with Google"** through Cognito federation: a Google user becomes a normal Cognito
  user with their own `sub`. Email/password accounts are invite-only, and TOTP MFA is optional.
- **API:** an API Gateway HTTP API validates the Cognito JWT on every request before any code
  runs. Each route has its own Lambda function and its own IAM role.
- **Data:** file and folder metadata in one DynamoDB table; file bytes in a private S3 bucket.

### Upload flow

File bytes go straight from the browser to S3. API Gateway accepts at most 10 MB per request and
Lambda 6 MB, so the API only handles metadata and signs a short-lived, single-use upload form.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API (Lambda)
    participant D as DynamoDB
    participant S as S3

    B->>A: POST /files {name, size, type}
    A->>D: read usage: reject early (413) if it can't fit
    A->>D: save the file as PENDING
    A-->>B: presigned POST (exact size and type, 5 min)
    B->>S: POST the file
    B->>A: POST /files/{id}/complete
    A->>S: HeadObject: the bytes really are there
    A->>D: one transaction: mark READY + add size to usage (only if under quota)
    A-->>B: the file, now listed in its folder
```

## Key design decisions

| Decision                                                            | Why                                                                                                                                                  | Alternative considered                                                  |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Presigned URLs** for upload and download                          | File bytes never pass through Lambda: no 6 MB limit, no Lambda time spent copying data                                                               | Proxying files through the API                                          |
| **Exact `content-length-range` in the upload policy**               | The client declares the size; S3 enforces it, so the size used for quotas can't be faked                                                             | A 1 B to 100 MB range (a client could declare 1 byte and upload 100 MB) |
| **Single-table DynamoDB** with a **sparse GSI** for folder listings | One query lists a folder, sorted folders-first then by name. Uploads in progress have no index keys, so they never show up                           | One table per entity; scanning                                          |
| **One Lambda and one IAM role per route**                           | Least privilege: each function can only do what its route needs (e.g. download can only read objects)                                                | One "monolith" Lambda with broad permissions                            |
| **Quota counted in a DynamoDB transaction** at upload completion    | Marking the file READY and adding its size happen together or not at all, with a condition that keeps usage under 1 GB, even with concurrent uploads | Counting at upload start (abandoned uploads would use up quota)         |
| **Delete S3 first, then DynamoDB**                                  | If the second step fails, the file is still visible and the user can retry. The other order would leave invisible, billed bytes in S3                | A cross-service transaction (doesn't exist)                             |
| **Versioned bucket + 3-day lifecycle rule**                         | A safety net against our own bugs; old versions and delete markers are cleaned up automatically, so deleted files stop costing money                 | Deleting every version from code                                        |
| **Serverless, pay-per-request everything**                          | No servers to patch and close to zero cost when idle                                                                                                 | Containers on ECS/Fargate (a fixed monthly cost)                        |
| **Terraform** for all infrastructure                                | Reviewable, repeatable infrastructure; every change goes through `plan` first                                                                        | Console clicks, AWS CDK                                                 |

## Security

- The user id always comes from the **verified JWT** (`sub` claim), never from the request body or
  path, so users can't act as each other. Every DynamoDB key and S3 key is built from it.
- Both S3 buckets block all public access and deny any request that isn't over TLS. Files are
  encrypted at rest (SSE-S3).
- Presigned URLs expire after 5 minutes and are scoped to one object.
- Inputs are validated with shared **Zod** schemas; errors never leak internal details.
- API Gateway throttling (5 requests/s, bursts of 10) caps abuse and cost.
- DynamoDB has point-in-time recovery and deletion protection; Cognito has deletion protection.
- The Google client secret lives in SSM Parameter Store (SecureString, KMS-encrypted), never in
  Git; Terraform reads it from there.

## Cost

Everything is billed per request or per GB, so an idle CloudBox costs almost nothing:

- **Lambda, API Gateway, DynamoDB (on-demand):** pay per request. Lambda runs on arm64
  (Graviton), which is cheaper per millisecond than x86.
- **S3:** about $0.023 per GB-month for stored files. The 1 GB quota caps storage per user.
- **CloudFront:** the cheapest price class (North America and Europe edges only).
- **Cognito:** free for the first 10,000 monthly active users.
- **CloudWatch Logs:** kept for 14 days.

Guardrails: an AWS **zero-spend budget** and a **$5/month budget** with email alerts. The bill so
far has been **$0.00**.

## Project structure

```
apps/
  api/        Lambda handlers (one file per route), repositories for DynamoDB and S3, tests
  web/        React SPA: auth, API client, file browser
packages/
  shared/     Zod schemas and types: the contract between the API and the web app
infra/        Terraform: auth, hosting, API, DynamoDB, files bucket
scripts/      deploy-web.sh: build the SPA and publish it to S3 + CloudFront
```

## Stack

- **Frontend:** React + Vite SPA, Tailwind CSS (`apps/web`)
- **Backend:** TypeScript AWS Lambda handlers with Middy (`apps/api`), bundled with esbuild
- **Shared:** Zod schemas and types used by both sides (`packages/shared`)
- **Infrastructure:** Terraform (`infra/`)
- **Tooling:** pnpm workspaces, Node 24, TypeScript 6, ESLint, Prettier, Vitest, GitHub Actions CI

## Getting started

### Local development

```bash
corepack enable        # makes the pinned pnpm version available
pnpm install
pnpm dev               # web app at http://localhost:5173
pnpm test              # unit tests
pnpm build             # web build + Lambda bundles in apps/api/dist/<handler>/index.mjs
pnpm lint
```

### Deploying your own copy

You need an AWS account, the AWS CLI, Terraform ≥ 1.9 and an IAM Identity Center (SSO) profile
named `cloudbox` (or set `aws_profile` in Terraform).

```bash
aws sso login --profile cloudbox
pnpm install && pnpm build                 # Terraform zips the Lambda bundles from apps/api/dist
cd infra
terraform init
terraform plan -out=tfplan                 # review it before applying
terraform apply tfplan
cd ..
cp apps/web/.env.example apps/web/.env.local   # fill it in with the values from `terraform output`
pnpm deploy:web                            # build the SPA and publish it to S3 + CloudFront
```

Email/password sign-up is invite-only: create users in the Cognito console (or with
`aws cognito-idp admin-create-user`). Terraform state is local for now.

**Log in with Google.** Create an OAuth client (type "Web application") in Google Cloud with the
redirect URI `https://<login_domain>/oauth2/idpresponse` (`login_domain` is a Terraform output),
set `google_client_id`, and store the client secret in SSM before applying:

```bash
read -rs GOOGLE_SECRET   # paste it once, then Enter (nothing is shown)
aws ssm put-parameter --name /cloudbox/dev/google-client-secret --type SecureString \
  --value "$GOOGLE_SECRET" --profile cloudbox && unset GOOGLE_SECRET
```

**Custom domain.** Set `custom_domain` in Terraform. DNS is managed outside AWS, so two CNAME
records are added by hand at your DNS provider, without any proxy (in Cloudflare: "DNS only"):

1. Create the certificate first (`terraform apply -target=aws_acm_certificate.web`) and add the
   record from the `certificate_validation_record` output. ACM validates the certificate with
   it, and renews it with it every year, so it stays forever. Then run the full apply.
2. Your domain → the `cloudfront_domain_name` output.

## Roadmap

- [x] 0. Project scaffold
- [x] 1. Auth: Cognito + first Terraform
- [x] 2. Host the SPA on S3 + CloudFront (OAC)
- [x] 3. API Gateway + first deployed Lambda
- [x] 4. Folders & file metadata (DynamoDB)
- [x] 5. Upload/download (S3 presigned URLs)
- [x] 6. Storage quotas
- [ ] 7. Thumbnails (S3 events → EventBridge → SQS → Lambda)
- [ ] 8. Trash & versioning
- [ ] 9. Share links
- [ ] 10. Observability & cost alarms

## What I learned

This project was a hands-on way to learn AWS through practice rather than theory. I learned:

- How an IAM role's **trust policy** (who can assume it) differs from its **permissions policy**
  (what it can do), and how to give each Lambda function only the permissions it needs.
- How to deploy a static website with S3 and CloudFront.
- How to build my first serverless architecture with an API Gateway HTTP API and Lambda functions.
- How to use the AWS SDK to integrate AWS services into my application.
- How Terraform makes it easier to version and share infrastructure.

Some lessons from building CloudBox:

- **File bytes shouldn't go through Lambda.** API Gateway accepts at most 10 MB per request, so
  uploads and downloads go straight between the browser and S3 with presigned URLs. The API only
  signs them, and the signed policy fixes the exact file size, so the client can't change it.
- **Deleting a file doesn't always free space.** In a versioned bucket, a delete only adds a
  "delete marker", and the old bytes stay (and are billed) as a noncurrent version. A lifecycle
  rule cleans them up.
- **Checking a quota before an upload isn't enough.** Two uploads can pass the check at the same
  time. The real check happens when the upload completes, in a DynamoDB transaction with a
  condition, so the usage counter can never go over the limit.

To sum up, it was a perfect hands-on project to get started with AWS and use some of its most
important services.
