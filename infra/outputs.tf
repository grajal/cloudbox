# Values the frontend and later features need. Shown after `terraform apply`, or any time with `terraform output`.

output "user_pool_id" {
  description = "Cognito user pool ID."
  value       = aws_cognito_user_pool.main.id
}

output "app_client_id" {
  description = "App client ID for the React SPA (public, not a secret)."
  value       = aws_cognito_user_pool_client.web.id
}

output "login_domain" {
  description = "Base URL of the Managed Login pages."
  value       = "https://${aws_cognito_user_pool_domain.main.domain}.auth.${var.aws_region}.amazoncognito.com"
}

output "issuer_url" {
  description = "Token issuer URL, used by API Gateway's JWT authorizer to validate tokens."
  value       = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.main.id}"
}

output "site_url" {
  description = "Public URL of the web app."
  value       = "https://${var.custom_domain}"
}

output "cloudfront_domain_name" {
  description = "Target of the custom domain's CNAME in Cloudflare (DNS only)."
  value       = aws_cloudfront_distribution.web.domain_name
}

output "web_bucket_name" {
  description = "S3 bucket that holds the built web app (used by the deploy script)."
  value       = aws_s3_bucket.web.id
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution ID (used for cache invalidation)."
  value       = aws_cloudfront_distribution.web.id
}

output "api_url" {
  description = "Base URL of the HTTP API (the web app calls this)."
  value       = aws_apigatewayv2_api.main.api_endpoint
}

output "table_name" {
  description = "DynamoDB table holding folders and files."
  value       = aws_dynamodb_table.main.name
}

output "files_bucket_name" {
  description = "S3 bucket that holds the files of the users of the app"
  value       = aws_s3_bucket.files.id
}

output "certificate_validation_record" {
  description = "CNAME to add in Cloudflare (DNS only) so ACM can validate and renew the certificate."
  value = [for o in aws_acm_certificate.web.domain_validation_options : {
    name  = o.resource_record_name
    type  = o.resource_record_type
    value = o.resource_record_value
  }]
}
