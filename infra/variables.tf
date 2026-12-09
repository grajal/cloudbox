variable "aws_region" {
  description = "AWS region where CloudBox resources are created."
  type        = string
  default     = "eu-west-1"
}

variable "aws_profile" {
  description = "AWS CLI profile (SSO) Terraform uses to authenticate."
  type        = string
  default     = "cloudbox"
}

variable "environment" {
  description = "Environment name, used in resource names and tags."
  type        = string
  default     = "dev"
}

variable "callback_urls" {
  description = "URLs Cognito may redirect to after login (OAuth callback)."
  type        = list(string)
  default     = ["http://localhost:5173/callback"]
}

variable "logout_urls" {
  description = "URLs Cognito may redirect to after logout."
  type        = list(string)
  default     = ["http://localhost:5173/"]
}

variable "custom_domain" {
  description = "Public hostname for the web app. Its DNS is managed by hand in Cloudflare."
  type        = string
  default     = "cloudbox.jorgegrajal.dev"
}

variable "google_client_id" {
  description = "OAuth client ID of the Google Cloud project used for \"Log in with Google\" (public, not a secret)."
  type        = string
  default     = "853122843984-7hidr2unouqfeprqdjphm7qr2r6kk8a2.apps.googleusercontent.com"
}
