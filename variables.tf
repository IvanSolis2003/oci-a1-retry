variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "email_alertas" {
  type = string
}

variable "intervalo_minutos" {
  type    = number
  default = 15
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

variable "tamanos" {
  type    = list(string)
  default = ["1/6"]
}

variable "disk_gb" {
  type    = number
  default = 100
}

variable "oci_public_ip_ocid" {
  type    = string
  default = ""
}
