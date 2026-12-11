# Restaurant Insight

An AI-powered restaurant review intelligence platform that helps restaurant managers analyze customer reviews, identify recurring issues, understand dining experiences, and manage improvement actions.

> **Note:** This repository contains the **frontend only**. The interface talks to a separate FastAPI backend that performs CSV processing and real NLP model inference. Downloading this frontend alone will **not** perform AI review analysis — a running backend and model are required (see [Backend Requirements](#7-backend-requirements)).

---

## 1. Overview

Restaurant Insight turns raw restaurant reviews into structured, actionable feedback. It extracts aspect terms (e.g. food, service, waiting time) and their sentiment from each review, then presents the results through eight focused modules — from high-level overviews to issue alerts and improvement task tracking.

The platform is designed for restaurant managers and restaurant operations. The model was trained on restaurant reviews and is intended for **English** customer feedback. It is a **local-first**, research-grade project: data and inference stay on the machine where the backend runs, and there is no cloud service, account system, or multi-user collaboration API.

---

## 2. Key Features

Eight modules, each available as a route in the single-page application:

| Module | Route | What it does |
|---|---|---|
| **Overview** | `/` | Aggregated view of reviews, aspect instances, and sentiment distribution for the selected batch. |
| **Aspect Analysis** | `/aspects` | Aspect-term aggregation and positive/negative ranking. |
| **Review Explorer** | `/reviews` | Browse original reviews with filtering and search by sentiment / aspect. |
| **Customer Insights** | `/customers` | Review-level sentiment patterns and aspect co-occurrence, with traceable evidence. |
| **Issue Alerts** | `/alerts` | Alerts for recurring negative feedback that may need attention. |
| **Action Tracking** | `/actions` | Create and track improvement tasks (owner, priority, status, resolution). |
| **Reports** | `/reports` | Report generation and PDF export via the browser print dialog. |
| **Data Management** | `/data` | CSV upload, preview, model analysis, and batch history management. |

All figures shown in the UI are computed from real backend results for a selected `batch_id`; task and alert statuses are stored locally in the browser.

---

## Product Screenshots

All screenshots below are captured from a real analyzed batch (30 demo restaurant reviews) processed by the FastAPI backend with the TAG-BERT model — no mock interfaces or generated images.

<table>
<tr>
<td align="center" width="50%"><strong>Overview</strong><br><img src="docs/screenshots/overview.png" alt="Overview" width="440"><br><em>Aggregated KPIs and sentiment distribution for the current batch.</em></td>
<td align="center" width="50%"><strong>Aspect Analysis</strong><br><img src="docs/screenshots/aspect-analysis.png" alt="Aspect Analysis" width="440"><br><em>Aspect ranking with positive / negative sentiment breakdown.</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Review Explorer</strong><br><img src="docs/screenshots/review-explorer.png" alt="Review Explorer" width="440"><br><em>Browse original reviews with sentiment and aspect tags.</em></td>
<td align="center" width="50%"><strong>Issue Alerts</strong><br><img src="docs/screenshots/issue-alerts.png" alt="Issue Alerts" width="440"><br><em>Recurring negative feedback grouped into attention-worthy issues.</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Action Tracking</strong><br><img src="docs/screenshots/action-tracking.png" alt="Action Tracking" width="440"><br><em>Create and track improvement tasks locally in the browser.</em></td>
<td align="center" width="50%"><strong>Reports</strong><br><img src="docs/screenshots/reports.png" alt="Reports" width="440"><br><em>Generate and export an insight report as PDF.</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Aspect Summary</strong><br><img src="docs/screenshots/overview-aspect-summary.png" alt="Aspect Summary" width="440"><br><em>Per-aspect review counts and sentiment ratios at a glance.</em></td>
<td align="center" width="50%"><strong>Sentiment Distribution</strong><br><img src="docs/screenshots/aspect-sentiment-distribution.png" alt="Sentiment Distribution" width="440"><br><em>Positive / negative share across all extracted aspects.</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Alerts &amp; Batches</strong><br><img src="docs/screenshots/overview-alerts-and-batches.png" alt="Alerts and Batches" width="440"><br><em>Top recurring issues and the recent analysis batch history.</em></td>
<td align="center" width="50%"><strong>Top Feedback</strong><br><img src="docs/screenshots/aspect-feedback-highlights.png" alt="Top Feedback" width="440"><br><em>Highest-ranked positive and negative aspects side by side.</em></td>
</tr>
<tr>
<td align="center" width="50%"><strong>Aspect Filter</strong><br><img src="docs/screenshots/review-explorer-aspect-filter.png" alt="Aspect Filter" width="440"><br><em>Filter the review list by aspect and sentiment.</em></td>
<td align="center" width="50%"></td>
</tr>
</table>

---

## 3. Technology Stack

- **Frontend:** React 18, TypeScript, Vite, plain CSS
- **Charts:** Recharts
- **Icons:** lucide-react
- **Routing:** React Router
- **Testing:** Node.js built-in test runner (with TypeScript type stripping)

No UI component framework is used; styling is written in plain CSS.

---

## 4. Architecture

The system is split into three layers:

```
┌──────────────┐   HTTP /api    ┌────────────────┐   inference   ┌────────────────────┐
│   Frontend   │  ───────────▶  │    Backend     │  ───────────▶ │   NLP Model        │
│ React + TS   │               │ Python/FastAPI │               │ TAG-BERT (ABSA)    │
│ + Vite :5173 │  ◀───────────  │   REST :8000   │  ◀─────────── │ BERT-based model   │
└──────────────┘   JSON         └────────────────┘   results     └────────────────────┘
```

- **Frontend (this repository):** React + TypeScript + Vite, served on port `5173`. It renders the UI and calls the backend through a single `/api` client. During development, Vite proxies `/api` to the backend at `http://127.0.0.1:8000` (configurable via the `RI_BACKEND_URL` environment variable).
- **Backend (separate):** Python + FastAPI on port `8000`. It handles CSV parsing/validation, stores uploaded files and result JSON locally, exposes the REST API, and calls the NLP model for real inference.
- **NLP Model (separate):** A frozen TAG-BERT / BERT-based aspect-based sentiment analysis (ABSA) model. It extracts aspect terms and predicts sentiment; it is loaded read-only by the backend and is **not** included in this repository.

The frontend does **not** contain the backend, the model, or any model weights. It cannot perform sentiment analysis on its own.

---

## 5. Project Structure

```
frontend/
├── index.html              # HTML entry (loads /src/main.tsx)
├── package.json            # Dependencies and npm scripts
├── package-lock.json       # Locked dependency versions
├── vite.config.ts          # Vite dev server, /api proxy, preview config
├── tsconfig.json           # TypeScript config (app)
├── tsconfig.node.json      # TypeScript config (build tooling)
├── src/
│   ├── main.tsx            # React root
│   ├── App.tsx             # Router and eight page routes
│   ├── api/                # API client and endpoint definitions
│   ├── components/         # Shared layout, common, and upload components
│   ├── pages/              # The eight feature modules
│   ├── state/              # Data hooks, statistics helpers, localStorage stores
│   ├── styles/             # Global CSS
│   └── types/              # Shared TypeScript types
└── tests/                  # Unit tests and verification scripts
```

---

## 6. Getting Started

Requirements: Node.js and npm.

```bash
# Install dependencies
npm install

# Start the development server (http://127.0.0.1:5173)
npm run dev
```

Other useful commands:

```bash
npm run typecheck   # TypeScript type check
npm run build       # Production build (tsc -b && vite build)
npm run preview     # Preview the production build locally
```

Opening the frontend alone will show the interface, but data-dependent pages require the backend. To run the full analysis flow, start the FastAPI backend and load the model as described below, then open `http://127.0.0.1:5173/data` to upload a CSV.

> Do not open `index.html` directly via `file://`. The app must be served through Vite so that ES modules and `/api` requests resolve correctly.

---

## 7. Backend Requirements

This frontend depends on a separately running backend. To use the real analysis features you need:

- A **FastAPI backend** exposing the REST API under `/api` (health, upload, analyze, jobs, stats, reviews, report export), listening on port `8000`.
- A **frozen TAG-BERT / BERT-based ABSA model** loaded by the backend for aspect extraction and sentiment prediction.
- A local CSV upload and result storage directory managed by the backend.

The backend and model are **not part of this repository** and must be obtained and configured separately. If the backend is not running, the frontend will still load but pages will report that the service is unavailable. All data and inference remain local to the machine running the backend; there is no cloud storage or account system.

---

## 8. Current Limitations

Please interpret the results with the following boundaries in mind:

- The system is primarily built for **English restaurant reviews**; other languages are not validated.
- The model **does not output confidence scores** — no probability values are shown.
- The **Conflict** sentiment class has limited reliability and is **not** used as a dependable alert signal.
- Long reviews may be **truncated at `max_length=128`**, so later aspect terms may be missed.
- Aspect terms are free-text extracted by the model, not a fixed category taxonomy; category mapping is approximate.
- This is **not a deployed cloud, multi-user SaaS**. Batch history, tasks, and alert statuses live in the current browser's local storage; there is no account system or multi-user sync.
- The backend provides no batch-list, batch-delete, or raw-CSV download API; removing a batch locally does not delete server-side files.

---

## 9. Future Improvements

Ideas for future work (not yet implemented):

- Code-split the production bundle to reduce the main chunk size.
- Improve aspect category mapping beyond approximate rules.
- Add clearer validation and error messages for malformed CSV files.
- Explore deployment options for a hosted, multi-user version with proper authentication and storage.
- Evaluate the model on additional languages and domains.

No public deployment URL or hosted demo is currently available.
