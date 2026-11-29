locals {
  nombre = terraform.workspace == "default" ? "oci-a1-retry" : "oci-a1-retry-${terraform.workspace}"
}

data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = "${path.module}/lambda"
  output_path = "${path.module}/build/lambda.zip"
}

resource "aws_ssm_parameter" "llave" {
  name  = "/${local.nombre}/oci-private-key"
  type  = "SecureString"
  value = file(var.oci_private_key_path)
}

resource "aws_ssm_parameter" "user_data" {
  name  = "/${local.nombre}/user-data"
  type  = "SecureString"
  value = file(var.user_data_path)
}

resource "aws_sns_topic" "avisos" {
  name = "${local.nombre}-avisos"
}

resource "aws_sns_topic_subscription" "correo" {
  topic_arn = aws_sns_topic.avisos.arn
  protocol  = "email"
  endpoint  = var.email_alertas
}

resource "aws_cloudwatch_event_rule" "reintento" {
  name                = "${local.nombre}-reintento"
  schedule_expression = "rate(${var.intervalo_minutos} minutes)"
}

data "aws_iam_policy_document" "confianza" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "permisos" {
  statement {
    actions   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:aws:logs:*:*:*"]
  }
  statement {
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.llave.arn, aws_ssm_parameter.user_data.arn]
  }
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.avisos.arn]
  }
  statement {
    actions   = ["events:DisableRule"]
    resources = [aws_cloudwatch_event_rule.reintento.arn]
  }
}

resource "aws_iam_role" "lambda" {
  name               = "${local.nombre}-rol"
  assume_role_policy = data.aws_iam_policy_document.confianza.json
}

resource "aws_iam_role_policy" "lambda" {
  name   = "${local.nombre}-permisos"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.permisos.json
}

resource "aws_lambda_function" "reintento" {
  function_name    = "${local.nombre}-reintento"
  role             = aws_iam_role.lambda.arn
  runtime          = "nodejs22.x"
  handler          = "index.handler"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  timeout          = 60
  memory_size      = 256

  environment {
    variables = {
      OCI_REGION      = var.oci_region
      OCI_TENANCY     = var.oci_tenancy_ocid
      OCI_USER        = var.oci_user_ocid
      OCI_FINGERPRINT = var.oci_fingerprint
      OCI_COMPARTMENT = var.oci_compartment_ocid
      OCI_AD          = var.oci_availability_domain
      OCI_SUBNET      = var.oci_subnet_ocid
      OCI_IMAGE       = var.oci_image_ocid
      SSH_PUBLIC_KEY  = trimspace(file(var.ssh_public_key_path))
      DISPLAY_NAME    = var.display_name
      TAMANOS         = join(",", var.tamanos)
      DISK_GB         = tostring(var.disk_gb)
      OCI_PUBLIC_IP   = var.oci_public_ip_ocid

      INTERVALO_MINUTOS = tostring(var.intervalo_minutos)
      SSM_LLAVE         = aws_ssm_parameter.llave.name
      SSM_USER_DATA     = aws_ssm_parameter.user_data.name
      TOPIC_ARN         = aws_sns_topic.avisos.arn
      RULE_NAME         = aws_cloudwatch_event_rule.reintento.name
    }
  }
}

resource "aws_cloudwatch_event_target" "reintento" {
  rule = aws_cloudwatch_event_rule.reintento.name
  arn  = aws_lambda_function.reintento.arn
}

resource "aws_lambda_permission" "eventbridge" {
  statement_id  = "PermitirEventBridge"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.reintento.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.reintento.arn
}
