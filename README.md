# 🍛 FlashFeast (v1.0) — Google Cloud VM & Neon PostgreSQL Edition

Bringing your favorite meals to your doorstep, powered by **Google Cloud VM (Compute Engine)**, **Neon Serverless PostgreSQL**, and a fully automated **GitHub Actions CI/CD** pipeline.

---

## 🏗️ Architecture Overview

FlashFeast uses a modern containerized architecture:
* **Frontend:** React 19 + Vite 7, featuring glassmorphism dark-mode UI and interactive particle canvas animations.
* **Backend:** Unified Node.js & Express server serving both REST API endpoints and the compiled React SPA.
* **Database:** **Neon Serverless PostgreSQL** for DevOps deployment metrics, tracking, and analytics.
* **Platform Auth/Orders:** Firebase for authentication and real-time client state.
* **Hosting:** **Google Compute Engine (VM)** (Ubuntu 22.04 LTS with Docker container runtime).
* **Infrastructure as Code:** **Terraform** managing the GCE instance, reserved external static IP, firewall rules, and automated Docker bootstrapping.
* **CI/CD:** **GitHub Actions** with Workload Identity Federation (keyless OIDC authentication), automated Docker Hub builds, zero-downtime VM container swaps, and live database deployment recording.

---

## 🚀 How CI/CD Works (GitHub Actions ➔ Google Cloud VM)

Every push to `main` or a `version-*` branch executes an automated four-stage pipeline in [`.github/workflows/ci.yaml`](.github/workflows/ci.yaml):

1. **Test:** Installs dependencies and runs automated test suites.
2. **Build & Push:** Uses Docker Buildx to build the unified multi-stage container and publishes images to Docker Hub tagged with the branch name, commit SHA, and `latest`.
3. **Deploy to Google Cloud VM:** 
   * Connects directly to the Compute Engine VM instance via SSH using `VM_IP`, `VM_USER`, and `SSH_KEY`.
   * Pulls the new Docker image from Docker Hub.
   * Stops and replaces the running container (`app`) with the new image.
   * Cleans up older unused Docker images (`docker image prune -af`).
4. **Record Deployment to Neon Postgres:** Automatically records deployment status, duration, version, commit, and author into the Neon `deployments` table.

---

## 🗄️ Neon PostgreSQL Schema & API

* **Schema & Migrations:** Located in [`db/schema.sql`](db/schema.sql) and executed via `npm run migrate`.
* **API Endpoints:**
  * `GET /api/health` — Database and server health check
  * `GET /api/deployments` — Deployment history with timestamps
  * `GET /api/deployments/failures` — Filter failed deployment records
  * `GET /api/deployments/stats` — Calculated deployment success rate by app and environment
  * `GET /api/deployments/by-account` — Deployments grouped by trigger account
  * `POST /api/deployments` — Ingest new deployment records

---

## 🛠️ Infrastructure with Terraform

The Google Cloud VM environment is provisioned via [Terraform/](Terraform):

```bash
cd Terraform
terraform init
terraform apply -var="gcp_project_id=<your-gcp-project-id>"
```

Resources created:
* `google_compute_instance` (Ubuntu 22.04 LTS) preconfigured with Docker.
* `google_compute_address` providing a reserved static external IP address.
* `google_compute_firewall` allowing SSH (22), HTTP (80), and App (8080) traffic.

---

## 💻 Running Locally

1. **Clone & Install Dependencies:**
   ```bash
   git clone https://github.com/DEEPVINAY/FlashFeast.git
   cd FlashFeast
   npm install
   ```

2. **Configure Environment:**
   Run `neon deploy` or pull environment variables into `.env.local` / `.env`:
   ```bash
   DATABASE_URL="postgresql://neondb_owner:***@ep-***-pooler.***.neon.tech/neondb?sslmode=require"
   ```

3. **Run Migrations:**
   ```bash
   npm run migrate
   ```

4. **Build & Start Server:**
   ```bash
   npm run build
   npm start
   ```
   Open `http://localhost:3000` to view the application.
