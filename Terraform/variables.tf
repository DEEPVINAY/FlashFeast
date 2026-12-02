variable "gcp_project_id" {
  description = "GCP Project ID"
  type        = string
}

variable "gcp_region" {
  description = "Default GCP region for the provider"
  type        = string
  default     = "asia-south1"
}

variable "gcp_zone" {
  description = "GCP zone to deploy the VM into"
  type        = string
  default     = "asia-south1-a"
}

variable "vm_name" {
  description = "Base name for the VM and related resources"
  type        = string
  default     = "flash-feast"
}

variable "machine_type" {
  description = "Machine type for the VM"
  type        = string
  default     = "e2-medium"
}

variable "ssh_source_ranges" {
  description = "CIDR ranges allowed to SSH into the VM"
  type        = list(string)
  default     = ["0.0.0.0/0"]
}
