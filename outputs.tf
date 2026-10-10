output "funcion" {
  value = aws_lambda_function.reintento.function_name
}

output "regla" {
  value = aws_cloudwatch_event_rule.reintento.name
}
