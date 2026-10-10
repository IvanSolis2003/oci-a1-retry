variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "email_alertas" {
  type = string
}

variable "intervalo_minutos" {
  type    = number
  default = 5
}

variable "oci_region" {
  type = string
}

variable "oci_tenancy_ocid" {
  type = string
}

variable "oci_user_ocid" {
  type = string
}

variable "oci_fingerprint" {
  type = string
}

variable "oci_private_key_path" {
  type = string
}

variable "oci_compartment_ocid" {
  type = string
}

variable "oci_availability_domain" {
  type = string
}

variable "oci_subnet_ocid" {
  type = string
}

variable "oci_image_ocid" {
  type = string
}

variable "ssh_public_key_path" {
  type = string
}

variable "user_data_path" {
  type = string
}

variable "display_name" {
  type    = string
  default = "n8n"
}

variable "ocpus" {
  type    = number
  default = 1
}

variable "memory_gb" {
  type    = number
  default = 6
}
