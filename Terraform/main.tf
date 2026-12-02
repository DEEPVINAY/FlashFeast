terraform {
  required_version = ">= 1.0.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 5.0"
    }
  }
}

provider "google" {
  project = var.gcp_project_id
  region  = var.gcp_region
  zone    = var.gcp_zone
}

# Reserved static external IP for the VM
resource "google_compute_address" "flash_feast_ip" {
  name   = "${var.vm_name}-ip"
  region = var.gcp_region
}

# Firewall: allow HTTP (80, 8080) and HTTPS (443) from anywhere
resource "google_compute_firewall" "allow_http_https" {
  name    = "${var.vm_name}-allow-web"
  network = "default"

  allow {
    protocol = "tcp"
    ports    = ["80", "443", "8080"]
  }

  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["flash-feast"]
}

# Firewall: allow SSH
resource "google_compute_firewall" "allow_ssh" {
  name    = "${var.vm_name}-allow-ssh"
  network = "default"

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }

  source_ranges = var.ssh_source_ranges
  target_tags   = ["flash-feast"]
}

# Google Compute Engine Instance
resource "google_compute_instance" "flash_feast" {
  name         = var.vm_name
  machine_type = var.machine_type
  zone         = var.gcp_zone
  tags         = ["flash-feast"]

  boot_disk {
    initialize_params {
      image = "ubuntu-os-cloud/ubuntu-2204-lts"
      type  = "pd-standard"
      size  = 20
    }
  }

  network_interface {
    network = "default"
    access_config {
      nat_ip = google_compute_address.flash_feast_ip.address
    }
  }

  metadata_startup_script = <<-EOF
    #!/bin/bash
    set -e

    # Update package index and install prerequisites
    apt-get update -y
    apt-get install -y ca-certificates curl gnupg lsb-release

    # Add Docker official GPG key
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc

    # Add Docker repository
    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
      $(lsb_release -cs) stable" | tee /etc/apt/sources.list.d/docker.list > /dev/null

    # Install Docker
    apt-get update -y
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

    # Enable and start Docker service
    systemctl enable docker
    systemctl start docker

    # Allow default users to run docker without sudo
    usermod -aG docker $(logname 2>/dev/null || echo ubuntu) || true

    # Install VM boot warm-up script to prevent cold starts on power-on
    printf '%s\n' \
      '#!/bin/bash' \
      'set -euo pipefail' \
      '' \
      'CONTAINER_NAME="app"' \
      'APP_URL="http://127.0.0.1:8080"' \
      'MAX_WAIT=60' \
      '' \
      'systemctl is-active --quiet docker || systemctl start docker' \
      '' \
      'if docker ps -a --format "{{.Names}}" | grep -qx "$CONTAINER_NAME"; then' \
      '  if ! docker ps --format "{{.Names}}" | grep -qx "$CONTAINER_NAME"; then' \
      '    docker start "$CONTAINER_NAME"' \
      '  fi' \
      'else' \
      '  exit 0' \
      'fi' \
      '' \
      'for i in $(seq 1 "$MAX_WAIT"); do' \
      '  if curl -fsS --max-time 2 "$APP_URL/" >/dev/null 2>&1; then' \
      '    break' \
      '  fi' \
      '  sleep 1' \
      'done' \
      '' \
      'curl -fsS --max-time 15 "$APP_URL/api/health" >/dev/null || true' \
      > /usr/local/bin/flashfeast-warmup.sh
    chmod +x /usr/local/bin/flashfeast-warmup.sh

    # Register systemd service to warm up container and Neon DB on every boot
    printf '%s\n' \
      '[Unit]' \
      'Description=FlashFeast Container and Neon DB Warm-up' \
      'After=network-online.target docker.service' \
      'Requires=docker.service' \
      '' \
      '[Service]' \
      'Type=oneshot' \
      'ExecStart=/usr/local/bin/flashfeast-warmup.sh' \
      'RemainAfterExit=yes' \
      '' \
      '[Install]' \
      'WantedBy=multi-user.target' \
      > /etc/systemd/system/flashfeast-warmup.service

    systemctl daemon-reload
    systemctl enable flashfeast-warmup.service
  EOF
}
