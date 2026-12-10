# DroneGuard AI

**Intelligent Aerial Security. Real-Time Awareness. Autonomous Response.**

DroneGuard AI is an autonomous drone security intelligence platform that monitors commercial properties using simulated drone flight telemetry and video feeds. It extracts and indexes video frames, tracks detected persons and vehicles across frames, correlates observations with timestamped telemetry, evaluates configurable security rules, and provides an evidence-grounded AI Security Analyst.

---

## Architecture Overview

```mermaid
flowchart LR
    V["Video Feeds (.mp4 / Simulated Stream)"] --> VP["Video Perception Agent (OpenCV + YOLOv8 / CV Tracker)"]
    T["Drone Telemetry Simulator"] --> TP["Telemetry Processing Agent"]
    VP --> CE["Event Correlation Engine"]
    TP --> CE
    CE --> DB[("SQLite + SQLAlchemy Indexed Store")]
    CE --> RE["Security Reasoning & Rule Engine"]
    RE --> DB
    DB --> AG["AI Security Agent (Intent -> Memory -> Telemetry -> Grounded Synthesis)"]
    DB --> API["FastAPI REST + WebSocket API"]
    AG --> API
    API --> UI["React + TypeScript + Tailwind SaaS Console"]
```

### Core Agentic Pipeline
1. **Video Perception Agent** (`backend/app/vision/processor.py`): Extracts frames via OpenCV (`cv2.VideoCapture`), runs object detection (`yolov8n.pt` via Ultralytics when weights are present, with deterministic OpenCV contour/motion fallback), maintains persistent cross-frame tracking IDs (`CentroidIOUTracker`), and generates natural-language frame descriptions and whole-video summaries.
2. **Telemetry Processing Agent** (`backend/app/telemetry/simulator.py`): Generates timestamped patrol telemetry (latitude, longitude, altitude, speed, heading, battery level, zone) and matches every video frame to its nearest telemetry record.
3. **Security Reasoning & Alert Engine** (`backend/app/alerts/rule_engine.py`): Evaluates 5 configurable rules without random alert fabrication:
   - `rule_loitering`: Triggers when the same tracked person (`tracking_id`) stays in a zone beyond `loitering_threshold_sec`.
   - `rule_restricted_zone`: Triggers on entry into zones marked `restricted: true`.
   - `rule_unusual_hours`: Flags detections during configured restricted hours (supports overnight windows such as `22:00`–`05:00`).
   - `rule_repeated_vehicle`: Identifies repeated appearances of tracked vehicles using tracking continuity.
   - `rule_drone_battery`: Triggers when drone battery drops below `battery_warning_threshold`.
4. **Contextual Memory & Natural Language Query Agent** (`backend/app/agent/security_agent.py`): Executes `Intent -> Event Memory Retrieval -> Telemetry Correlation -> Grounded Answer -> Supporting Frame/Event References`. Supports optional OpenAI or Gemini API refinement via `.env`, and falls back to strict deterministic synthesis. Never fabricates events when records are missing.

---

## Project Structure

```
drone/
├── frontend/                  # React + Vite + TypeScript + Tailwind CSS UI
│   ├── src/
│   │   ├── components/        # FrameOverlayCanvas, FrameDetailModal, PropertyMap, Toast, Badges
│   │   ├── layouts/           # AppLayout (persistent sidebar + top bar)
│   │   ├── pages/             # All 9 platform views (Overview .. Settings)
│   │   ├── services/          # Typed REST API client
│   │   └── types/             # TypeScript interfaces
├── backend/                   # FastAPI + SQLAlchemy + OpenCV + YOLOv8 + Agent
│   ├── app/
│   │   ├── agent/             # Natural Language Security Query Agent
│   │   ├── alerts/            # Configurable 5-rule security engine
│   │   ├── api/               # REST routes & WebSocket MonitoringManager
│   │   ├── core/              # Settings & environment configuration
│   │   ├── database/          # SQLAlchemy session, indexes & demo scenario seeder
│   │   ├── models/            # Relational ORM models
│   │   ├── schemas/           # Pydantic v2 schemas
│   │   ├── telemetry/         # Patrol simulator & frame-telemetry linker
│   │   └── vision/            # Frame extractor, detector & Centroid-IOU tracker
│   ├── tests/                 # Automated pytest suite (11 tests) + report generator
│   └── requirements.txt
├── data/
│   ├── videos/                # Synthesized demo .mp4 videos + uploaded feeds
│   ├── frames/                # Extracted JPEG frames indexed by video_id
│   └── sample_events/         # JSON export of the Industrial Warehouse scenario
├── reports/                   # Generated pytest results JSON report
├── .env.example
└── README.md
```

---

## Setup & Running Locally

### 1. Environment Configuration
Copy `.env.example` to `.env` if you wish to customize thresholds or supply optional LLM API keys (`OPENAI_API_KEY` or `GEMINI_API_KEY`):

```bash
cp .env.example .env
```

### 2. Backend (FastAPI)
From `backend/`:

```bash
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

On first startup, the backend automatically initializes `data/droneguard.db`, creates indexes, synthesizes the two demonstration `.mp4` videos in `data/videos/`, and seeds the **Apex Industrial Warehouse** scenario.
Interactive API documentation is available at `http://127.0.0.1:8000/docs`.

### 3. Frontend (React + Vite)
From `frontend/`:

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api`, `/ws`, and `/health` directly to `http://127.0.0.1:8000`.

---

## Automated Tests

From `backend/`:

```bash
python tests/run_and_report.py
```

This runs all 11 tests in `backend/tests/test_droneguard.py` covering object detection persistence, timestamp alignment, telemetry-frame linking, loitering/restricted-zone/battery rules, database event search, grounded AI query answers, non-hallucination on missing data, and end-to-end OpenCV video processing, and writes `reports/test_results.json` (displayed in **Reports & Analytics**).

---

## Scaling Considerations (Single-Drone Prototype -> Fleet Production)
- **Batch & Async Inference**: Decouple frame extraction and YOLOv8 inference onto GPU worker queues (Celery / Redis Streams) while keeping FastAPI non-blocking.
- **Database & Vector Memory**: Migrate SQLite to PostgreSQL + `pgvector` for semantic frame caption retrieval across multi-month retention windows.
- **Multi-Drone Fleet Routing**: Every `Telemetry` and `Event` row already scopes by `drone_id`, enabling concurrent drone WebSocket channels and per-drone geofence assignments.
- **Object Storage**: Replace local `data/frames/` paths with S3/GCS presigned URLs without altering frame metadata schemas.
