# "Log in with Google": Cognito federates with Google. A Google user becomes a normal Cognito user
# (its own `sub`), so the API, tokens and per-user data work exactly as for email users.
#
# Sign-up through Google is open to anyone with a Google account: Cognito creates the user on their
# first Google login. The 1 GB quota, API throttling and the AWS budgets cap the cost.

# The Google client secret is created by hand in SSM Parameter Store (SecureString), so it never
# appears in Git or on a command line:
#   aws ssm put-parameter --name /cloudbox/dev/google-client-secret --type SecureString ...
# Terraform reads it from there. It still ends up in the (local, gitignored) state file.
data "aws_ssm_parameter" "google_client_secret" {
  name            = "/cloudbox/${var.environment}/google-client-secret"
  with_decryption = true
}

resource "aws_cognito_identity_provider" "google" {
  user_pool_id  = aws_cognito_user_pool.main.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google_client_id
    client_secret    = data.aws_ssm_parameter.google_client_secret.value
    authorize_scopes = "openid email profile"

    # Cognito fills in these Google defaults itself. Written out here so that every later plan
    # doesn't try to remove them (a permanent, meaningless diff).
    attributes_url                = "https://people.googleapis.com/v1/people/me?personFields="
    attributes_url_add_attributes = "true"
    authorize_url                 = "https://accounts.google.com/o/oauth2/v2/auth"
    oidc_issuer                   = "https://accounts.google.com"
    token_request_method          = "POST"
    token_url                     = "https://www.googleapis.com/oauth2/v4/token"
  }

  # Google's claims → Cognito attributes. `username = sub`: the Google account id names the user,
  # so a changed Gmail address is still the same CloudBox user.
  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    username       = "sub"
  }
}
