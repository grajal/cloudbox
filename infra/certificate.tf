# TLS certificate for the custom domain, used by CloudFront.
#
# DNS for jorgegrajal.dev lives in Cloudflare, so ACM can't create its validation record itself:
# the record from the `certificate_validation_record` output is added there by hand, as
# "DNS only" (not proxied), and stays there for good. ACM uses it to renew the certificate
# automatically every year. Public ACM certificates are free.
resource "aws_acm_certificate" "web" {
  provider          = aws.us_east_1 # CloudFront only accepts certificates from us-east-1
  domain_name       = var.custom_domain
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true # a replacement certificate exists before the old one is removed
  }
}

# Waits until ACM has seen the Cloudflare record and issued the certificate. CloudFront uses the ARN
# from here (not from aws_acm_certificate directly), so it is never given an unissued certificate.
resource "aws_acm_certificate_validation" "web" {
  provider        = aws.us_east_1
  certificate_arn = aws_acm_certificate.web.arn
}
