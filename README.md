# DroneGuard AI
### Intelligent Aerial Security. Real-Time Awareness. Autonomous Response.

> Autonomous perimeter surveillance intelligence combining YOLOv8 computer vision, cross-frame object tracking, timestamped telemetry synchronization, configurable rule reasoning, Supabase cloud persistence/Realtime, and an evidence-grounded AI Security Analyst.

---

## 1. Project Overview

### What is DroneGuard AI?
**DroneGuard AI** is an autonomous drone security intelligence platform built for commercial and industrial property monitoring (demonstrated on **Apex Industrial Warehouse**). Rather than treating aerial feeds as passive video recordings, DroneGuard AI extracts frames, detects and tracks people, vehicles, and small carried items, links visual observations to flight telemetry, evaluates deterministic perimeter security rules, and lets operators interrogate historical events through natural-language queries backed by verifiable frame and alert references.

### Problem Statement
Conventional perimeter surveillance produces hours of unindexed video, alerts without spatial/time context, and fragmented telemetry logs that require manual review after an incident has already occurred.

### Proposed Solution
DroneGuard AI bridges visual perception, telemetry correlation, structured relational indexing, rule-based alerting, and LLM-assisted investigation into a single FastAPI + React + Supabase system where every observation is traceable to an exact frame, coordinate, and timestamp.

### Project Objectives
- Provide continuous simulated or live camera/webcam aerial monitoring with real-time object overlays.
- Automatically detect and track people, vehicles, and carried items across frames using OpenCV and YOLOv8 (`yolov8n.pt`).
- Synchronize every extracted video frame with the closest timestamped drone GPS/altitude/battery telemetry sample.
- Generate auditable security alerts from configurable rules (no random alert fabrication).
- Maintain persistent cross-session entity memory (Visual Re-ID) and semantic frame search.
- Enable grounded natural-language investigation via an AI Security Analyst that refuses to fabricate missing records.

### Target Users
- Physical security operations leads (SOC operators) and industrial facility managers.
- Autonomous robotics and aerial patrol operators monitoring geofenced warehouse perimeters.
- Engineering evaluators reviewing applied Agentic AI, Computer Vision, and full-stack orchestration.

### Key Value Proposition
Transforms raw drone video and telemetry streams into searchable, rule-evaluated, evidence-linked security intelligence—reducing manual footage triage while guaranteeing auditability and zero hallucinated detections.

---

## 2. Key Features
- **Autonomous Drone Monitoring**: Simulated patrol loop (`MonitoringManager` over WebSockets + MJPEG live stream) alongside live webcam frame ingestion and OpenCV RTSP/HTTP camera support.
- **Real-Time Video Analysis**: Frame-by-frame object detection, confidence scoring, bounding-box rendering (`FrameOverlayCanvas`), and live telemetry overlays.
- **Object Detection & Tracking**: Ultralytics YOLOv8n (`yolov8n.pt`) with deterministic OpenCV contour fallback plus `CentroidIOUTracker` for persistent cross-frame tracking IDs (`TRK-PER-*`, `TRK-TRK-*`).
- **Drone Telemetry Processing**: Timestamped GPS coordinates, altitude, ground speed, heading, battery consumption, and automated low-battery standby drone handoff (`check_and_handoff_low_battery`).
- **Contextual Event Memory**: Visual Re-ID profiles (`TrackedEntityProfile`) using HSV color signatures and bounding-box geometry, plus TF-IDF semantic frame indexing (`semantic_search.py`).
- **Intelligent Security Alerts**: Rule-driven alerting for loitering, restricted zones, custom Leaflet polygon geofences, after-hours activity, repeated vehicles, and battery warnings, plus Slack/Discord/custom webhooks.
- **Frame-by-Frame Indexing**: Separate storage of JPEG frames (`data/frames/`) and relational detection/event metadata (`video_frames`, `detections`, `events`).
- **Natural-Language AI Assistant**: Intent classification, historical SQL retrieval, telemetry correlation, optional Gemini/OpenAI synthesis, and autonomous tool execution (drone dispatch, return-home, alert triage).
- **Video Summarization**: Deterministic natural-language video summaries grounded in tracked entities and rule triggers across the clip.
- **Security Analytics & Cloud Sync**: KPI timelines, risk breakdowns, CSV export, AI shift briefings, audit logs, and live **Supabase Postgres + Auth + Realtime** synchronization.

---

## 3. Problem Statement
Traditional property surveillance suffers from five structural gaps:
1. **Manual Video Monitoring**: Operators must scrub hours of recorded feeds to confirm whether a person or delivery vehicle entered a gate.
2. **Delayed Security Responses**: Passive motion triggers lack dwell-time tracking or zone awareness, allowing loitering or unauthorized perimeter entry to go unnoticed until post-incident review.
3. **Difficulty Searching Historical Footage**: Unindexed `.mp4` files cannot answer operational queries such as *"Was anyone near the main gate at midnight?"* or *"Find frames with a blue truck"*.
4. **Lack of Contextual Understanding**: Frame-isolated detections cannot distinguish a passing vehicle from a vehicle repeatedly circling a restricted area or a person dwelling past threshold duration.
5. **Limited Video–Telemetry Integration**: Flight coordinates, altitude, and battery state sit in separate logs from optical detections, making it difficult to pinpoint *where* the drone was looking when an anomaly occurred.

---

## 4. Proposed Solution
DroneGuard AI resolves these gaps with a closed-loop perception-to-action pipeline:
1. **Automated Perception**: OpenCV extracts timestamped frames while YOLOv8n + `CentroidIOUTracker` detect objects and assign persistent tracking IDs across consecutive frames.
2. **Telemetry Synchronization**: Every frame links (`telemetry_id`) to the nearest drone telemetry sample, attaching exact latitude, longitude, altitude, speed, heading, and battery state.
3. **Contextual Memory & Re-ID**: `TrackedEntityProfile` stores HSV color signatures and visit counts across sessions, while `semantic_search.py` builds TF-IDF captions over frame descriptions and detections.
4. **Deterministic Reasoning & Rule Evaluation**: `rule_engine.py` evaluates configurable zone, polygon geofence, overnight window, loitering duration, repeated vehicle, and battery thresholds—attaching rule names and evidence JSON to every alert.
5. **Grounded AI Analyst & Cloud Realtime**: `SecurityQueryAgent` answers operator questions strictly from indexed database records and broadcasts updates via FastAPI WebSockets and Supabase Realtime (`postgres_changes`).

---

## 5. System Architecture

### Architecture Diagram
```mermaid
flowchart LR
    V["Video Sources (.mp4 / Webcam / RTSP)"] --> VP["Video Perception Agent (OpenCV + YOLOv8n + CentroidIOUTracker)"]
    T["Telemetry Simulator & OSM Locator"] --> TP["Telemetry Processing Agent"]
    VP --> REID["Visual Re-ID & TF-IDF Semantic Indexer"]
    VP --> CE["Event Correlation Engine"]
    TP --> CE
    CE --> DB[("SQLite WAL + SQLAlchemy ORM")]
    CE --> RE["Security Reasoning & Rule Engine (5+ Rules & Geofences)"]
    RE --> DB
    RE --> WH["Webhook Dispatcher (Slack / Discord / Custom)"]
    DB <-->|"supabase_sync.py (PostgREST)"| SB[("Supabase Postgres + Auth + Realtime")]
    DB --> AG["SecurityQueryAgent (Intent -> Memory -> Telemetry -> Grounded Synthesis)"]
    AG -->|"Optional LLM Refinement"| LLM["Gemini / OpenAI API"]
    DB --> API["FastAPI REST + WebSocket + MJPEG API"]
    AG --> API
    API --> UI["React 18 + TypeScript + Tailwind + Leaflet Console"]
    SB -->|"postgres_changes & Session JWT"| UI
```

### Frontend Architecture (`frontend/src/`)
- **Shell & Routing**: [AppLayout.tsx](frontend/src/layouts/AppLayout.tsx) and [App.tsx](frontend/src/App.tsx) render a dark Obsidian/Copper command deck (`#0B0C0E` / `#121417` / `#E5854B`) with a streamlined **5-tab navigation ribbon** (`Overview`, `Live Feed`, `Vision Lab`, `Incidents`, `AI Analyst`), top-bar global search, alert drawer, Supabase Operator Auth modal, and a Settings gear shortcut (`/settings`).
- **Real-Time State**: Combines REST polling via [api.ts](frontend/src/services/api.ts), FastAPI WebSockets (`/ws/monitoring`), MJPEG streaming (`/api/monitoring/mjpeg`), and Supabase Realtime subscriptions ([supabase.ts](frontend/src/lib/supabase.ts)).

### Backend Architecture (`backend/app/`)
- **FastAPI Entry (`main.py`)**: Configures CORS, mounts `/api/frames` image serving and `/api` + `/ws` routers, initializes SQLite WAL tables (`init_db()`), synthesizes sample `.mp4` videos on first boot, and seeds the **Apex Industrial Warehouse** scenario (`seed_demo_data()`).
- **Modular Domain Packages**: Split cleanly into `agent/`, `alerts/`, `api/`, `core/`, `database/`, `models/`, `schemas/`, `telemetry/`, and `vision/`.

### AI Processing Pipeline
`Video / Camera Frame` → `OpenCV Extraction` → `YOLOv8n Detection (with CV Fallback)` → `CentroidIOUTracker` → `Re-ID Profile Matching` → `Nearest Telemetry Lookup` → `Event & Caption Indexing` → `Security Rule Evaluation` → `Alert + Webhook Dispatch` → `Agent Retrieval`.

### Database Architecture
Dual persistence model:
- **Primary Local Operational Store**: SQLite in WAL mode via SQLAlchemy ORM (`data/droneguard.db`) across 12 indexed tables.
- **Cloud Database & Realtime Mirror**: **Supabase Postgres** (`pgkwtullxygkpofupqmu`) with matching relational schema, foreign-key/query indexes, Row Level Security (`RLS`), and `supabase_realtime` publication enabled on `drones`, `telemetry`, `events`, and `alerts`.

### Agent Workflow
```mermaid
flowchart TD
    Q["User Natural-Language Query"] --> I["Understand Intent & Extract Filters (Time / Zone / Object / Action)"]
    I -->|"Action Intent"| ACT["Execute Safe Action (Dispatch Drone / Return Home / Triage Alerts) + Audit Log"]
    I -->|"Investigation Intent"| MEM["Query SQLite Event History, Detections, Alerts & Re-ID Memory"]
    ACT --> MEM
    MEM --> TEL["Correlate Nearest Timestamped Drone Telemetry"]
    TEL --> CHK{"Evidence Found?"}
    CHK -->|"No"| NONE["Explicitly State Data Unavailable (No Fabrication)"]
    CHK -->|"Yes"| SYN["Synthesize Grounded Answer (Gemini / OpenAI or Deterministic Engine)"]
    SYN --> REF["Return Answer + Frame/Event/Alert/Telemetry References"]
```

---

## 6. Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React `18.3.1`, TypeScript `5.6.2`, Vite `6.0.5`, Tailwind CSS `3.4.17`, React Router `7.1.1`, Framer Motion `11.15.0`, Lucide React `0.469.0`, Leaflet `2.0.0-beta.6`, `@supabase/supabase-js` `2.120.0`, Recharts `2.15.0` |
| **Backend** | Python `3.13`, FastAPI `>=0.115.0`, Uvicorn `>=0.32.0`, Pydantic / `pydantic-settings`, SQLAlchemy `>=2.0.35`, `python-multipart`, `websockets`, Pandas `>=2.2.0`, `httpx` |
| **Artificial Intelligence** | Google Gemini (`gemini-flash-latest` default via REST), OpenAI (`gpt-4o-mini` optional), LangGraph `>=0.2.0`, custom TF-IDF cosine semantic search (`semantic_search.py`), grounded `SecurityQueryAgent` |
| **Computer Vision** | OpenCV (`opencv-python>=4.10.0`), Ultralytics YOLOv8 (`ultralytics>=8.3.0`, `yolov8n.pt` weights), NumPy, HSV color extraction, `CentroidIOUTracker`, Visual Re-ID (`reid.py`) |
| **Database & Cloud** | SQLite (WAL mode) + SQLAlchemy ORM, **Supabase** (PostgreSQL 17, PostgREST, Supabase Auth, Supabase Realtime `postgres_changes`, Row Level Security) |
| **Testing & DevOps** | `pytest>=8.3.0`, automated test runner & JSON report exporter (`tests/run_and_report.py`), OpenStreetMap Nominatim & Overpass APIs, Vite dev proxy, `.env` environment isolation |

---

## 7. Project Workflow
1. **Drone Telemetry Simulation**: `telemetry/simulator.py` steps `Sentinel-01` along property perimeter waypoints (updating GPS, altitude, speed, heading, battery).
2. **Video Input**: Operators select pre-built demonstration videos (`warehouse_day_patrol.mp4`, `night_gate_loitering.mp4`), upload `.mp4`/`.avi` footage, or activate Live Webcam / RTSP ingestion.
3. **Frame Extraction**: `vision/processor.py` samples frames via `cv2.VideoCapture` at configurable intervals (`interval_sec`) and saves JPEGs under `data/frames/<video_id>/`.
4. **Object Detection**: Runs `yolov8n.pt` (mapped to `person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`, `dog`, `backpack` plus live small-item COCO classes) with an OpenCV foreground contour fallback.
5. **Object Tracking**: `CentroidIOUTracker` matches detections across frames via IoU and centroid Euclidean distance, assigning consistent IDs (`TRK-PER-003`, `TRK-TRK-001`) and matching Visual Re-ID profiles.
6. **Event Generation**: Indexed `Event` records capture zone, timestamp, severity, metadata, and generated caption linked to `frame_id` and `drone_id`.
7. **Contextual Memory**: Dwell durations per `(tracking_id, location)`, repeated vehicle sightings, Re-ID `visit_count`, and TF-IDF vectors are updated.
8. **Security Rule Evaluation**: `evaluate_event_rules()` checks configured zone restriction flags, custom polygon geofences, overnight windows, loitering thresholds, repeat vehicles, and battery levels.
9. **Alert Generation**: Matched rules insert `Alert` rows with reason, recommended action, and JSON evidence, and trigger outbound webhooks when enabled.
10. **Dashboard Visualization**: React console renders live map markers, incident triage queues, frame bounding-box inspection modals, AI Analyst citations, and Supabase cloud sync metrics.

---

## 8. Agentic AI Architecture
Implemented in `backend/app/agent/security_agent.py` and `backend/app/agent/semantic_search.py`:

- **Perception**: Parses frame captions, tracked object types/colors, confidence scores, and spatial zones produced by the CV layer.
- **Memory**: Queries persisted `events`, `detections`, `video_frames`, `alerts`, `tracked_entity_profiles`, and conversation history (`agent_conversations`). Supports TF-IDF cosine similarity retrieval for open-ended queries like *"find frames with blue truck"*.
- **Reasoning**: Classifies intents (`vehicle_count`, `time_window_query`, `suspicious_activity`, `repeated_vehicles`, `unresolved_alerts`, `object_stats`, `telemetry_query`, `action_*`) and correlates every candidate event with nearest drone telemetry via `find_nearest_telemetry()`.
- **Action**: Supports operator-directed autonomous actions directly from chat (`action_dispatch_drone`, `action_return_home`, `action_acknowledge_alert`, `action_resolve_alert`), recording every action in `audit_logs`.
- **Context Management**: Tracks conversation IDs across multi-turn chats and logs step-by-step `reasoning_steps` exposed transparently in the UI.
- **Event Correlation**: Joins events → video frames → detections (tracking IDs) → telemetry samples → rule alerts so answers carry concrete evidence IDs.
- **Natural-Language Interaction & Grounding Guardrail**: Uses Gemini or OpenAI only to polish answers over retrieved database facts—if zero matching records exist, the agent explicitly reports that the requested data is unavailable rather than inventing events.

---

## 9. Computer Vision Pipeline
Implemented in `backend/app/vision/processor.py` and `backend/app/vision/reid.py`:

- **Video Processing & Frame Extraction**: `VideoProcessor.process_video()` validates video readability via OpenCV, calculates source FPS and sample stride (`max(1, int(fps * interval_sec))`), extracts JPEG frames, and associates monotonically offset timestamps.
- **YOLOv8 Object Detection**: Loads `data/yolov8n.pt` via Ultralytics (`YOLO(model_path)`). In standard batch video analysis, filters security-relevant classes (`SECURITY_CLASSES`); in live monitoring (`detect_all_classes=True`), detects all 80 COCO classes including small items (`backpack`, `handbag`, `cell phone`, `bottle`, etc.). Falls back to OpenCV contour/motion analysis if model weights fail to load.
- **Object Tracking (`CentroidIOUTracker`)**: Computes pairwise cost blending centroid Euclidean distance (`max_distance_px = 160.0`) and bounding-box IoU (`iou_threshold = 0.08`) to preserve identity across sequential frames without external GPU trackers.
- **Detection Confidence & Color Tagging**: Thresholded via `confidence_threshold` (default `0.35`–`0.40`). Extracts dominant HSV region color (`blue`, `red`, `green`, `yellow`, `dark`, `light`, `gray`) for richer captions and Re-ID signatures.
- **Frame Descriptions & Video Summary**: Generates per-frame descriptions (e.g., *"Blue truck (TRK-TRK-001) detected entering near Main Gate."*) and a multi-frame narrative clip summary.

---

## 10. Telemetry Processing
Implemented in `backend/app/telemetry/simulator.py` and `backend/app/telemetry/osm_service.py`:

- **Captured Telemetry Fields**: `latitude`, `longitude`, `altitude` (meters AGL), `speed` (m/s), `heading` (0–360°), `battery_level` (%), `flight_status`, and named monitoring `location`.
- **Timestamp Synchronization**: `find_nearest_telemetry(db, drone_id, target_ts)` resolves the temporally closest `Telemetry` row for any video frame or live detection event, populating `VideoFrame.telemetry_id` so spatial context travels with every frame.
- **OpenStreetMap & Relocation**: Integrates Nominatim search/reverse-geocoding and Overpass nearby-feature lookup (`osm_service.py`), allowing the drone fleet and property zones to be relocated dynamically to any real-world coordinate (`/api/telemetry/relocate`).

---

## 11. Event Indexing and Database

### Relational Schema (`backend/app/models/models.py` & Supabase `public.*`)
DroneGuard AI uses **12 relational tables** synchronized between local SQLite (`data/droneguard.db`) and **Supabase Postgres**:

1. `drones` — Fleet registry (`drone_name`, `role`, `status`, `battery_level`, coordinates).
2. `telemetry` — Time-series flight telemetry samples (`FK -> drones.id`).
3. `videos` — Uploaded and sample video metadata, backend mode, and AI summary.
4. `video_frames` — Extracted frames, file paths, descriptions, `telemetry_id` link (`FK -> videos.id`, `telemetry.id`).
5. `detections` — Per-frame bounding boxes, `object_type`, `confidence`, `tracking_id` (`FK -> video_frames.id`).
6. `events` — Indexed security events (`event_type`, `location`, `timestamp`, `severity`, `metadata_json`).
7. `alerts` — Rule-generated incidents (`category`, `rule_name`, `reason`, `recommended_action`, `status`, `evidence_json`).
8. `agent_conversations` — Multi-turn AI analyst queries, grounded responses, and evidence references.
9. `system_settings` — Property metadata, JSON zone definitions, custom polygon geofences, rule thresholds, and webhooks.
10. `tracked_entity_profiles` — Visual Re-ID signatures (`HSV histogram`, aspect ratio, `visit_count`, `last_location`).
11. `patrol_schedules` — Recurring autonomous patrol mission definitions.
12. `audit_logs` — Operator, rule-engine, and AI-agent action history.

### Indexing & Correlation
- **Composite Indexes**: `ix_events_timestamp_type`, `ix_events_location_timestamp`, `ix_detections_object_frame`, `ix_alerts_status_severity`, and `ix_telemetry_drone_timestamp` optimize time-range, zone, object-class, and status filtering.
- **Object, Time & Telemetry Correlation**: Queries filter across `Event.timestamp`, `Event.location`, `Event.severity`, `Detection.object_type`, `Detection.tracking_id`, and TF-IDF semantic similarity, while resolving linked frames and telemetry records cleanly.

---

## 12. Intelligent Alert System
Implemented in `backend/app/alerts/rule_engine.py`:

| Rule | Trigger Condition | Default Threshold | Severity |
| :--- | :--- | :--- | :--- |
| **Loitering Detection (`rule_loitering`)** | Same tracked person (`tracking_id`) remains inside a zone longer than threshold across frames | `loitering_threshold_sec = 180` | `high` / `critical` (if restricted/night) |
| **Restricted-Zone Entry (`rule_restricted_zone`)** | Object enters a zone flagged `restricted: true` (e.g., `Main Gate`, `Restricted Storage Area`) | Zone boolean flag | `medium` / `high` |
| **Custom Polygon Geofence (`rule_custom_geofence`)** | Drone/event GPS falls inside a user-drawn restricted polygon via ray-casting (`point_in_polygon`) | Polygon vertex array | `high` |
| **Unusual-Hours Activity (`rule_unusual_hours`)** | Object detected within configured restricted overnight/daytime window | `22:00` – `05:00` | `high` |
| **Repeated Vehicle Detection (`rule_repeated_vehicle`)** | Same tracked vehicle (`tracking_id`) observed >= threshold times across frames/zones | `repeated_vehicle_threshold = 2` | `medium` |
| **Low-Battery Warning (`rule_drone_battery`)** | Drone battery falls at or below configured threshold; automatically triggers standby drone handoff if available | `battery_warning_threshold = 25%` | `high` / `critical` |

- **Severity Levels**: `critical`, `high`, `medium`, `low`.
- **Alert Lifecycle**: `open` -> `acknowledged` (sets `acknowledged_at`) -> `resolved` (sets `resolved_at`), all persisted and logged to `audit_logs`.

---

## 13. Dashboard Modules
All 9 functional modules exist in `frontend/src/pages/`. To eliminate redundant tab clutter, the active top navigation ribbon (`AppLayout.tsx`) surfaces the **5 core operational workflows** plus a **Settings gear shortcut**, while legacy specialized views remain implemented in the codebase and consolidated into Overview & AI Analyst:

1. **Overview (`/`, [OverviewPage.tsx](frontend/src/pages/OverviewPage.tsx))**: Active default console showing dynamic KPI cards, date/zone filters, live WebSocket + Supabase Realtime auto-sync, **Perimeter Tactical Map** (Dark/OSM toggle + zone click dispatch), **Risk Distribution**, **Live Incident Triage** (Acknowledge/Resolve), and filterable **Detections Table** with frame modal inspection.
2. **Live Monitoring (`/live`, [LiveMonitoringPage.tsx](frontend/src/pages/LiveMonitoringPage.tsx))**: Simulated patrol control (`Start`/`Pause`/`Stop`), live browser webcam capture (`/api/monitoring/ingest-frame`), RTSP/HTTP stream connection, live MJPEG viewport, real-time object detection list, and frame timeline playback.
3. **Video Intelligence (`/videos`, [VideoIntelligencePage.tsx](frontend/src/pages/VideoIntelligencePage.tsx))**: Video uploader, sample clip selector, OpenCV + YOLOv8 processing trigger, AI-generated whole-video narrative summary, and extracted frame gallery with interactive bounding-box modal inspection.
4. **Security Alerts (`/alerts`, [SecurityAlertsPage.tsx](frontend/src/pages/SecurityAlertsPage.tsx))**: Filterable incident queue by severity/category/status with supporting frame evidence viewer, rule explanations, recommended actions, and one-click `Acknowledge` / `Resolve` mutations.
5. **AI Security Agent (`/agent`, [AIAgentPage.tsx](frontend/src/pages/AIAgentPage.tsx))**: Conversational analyst with suggested queries, reasoning trace disclosure, clickable evidence frame references, and chat-triggered drone dispatch/alert actions (linked from top-bar global search `/agent?q=...`).
6. **Settings (`/settings`, [SettingsPage.tsx](frontend/src/pages/SettingsPage.tsx) — accessible via top-bar gear icon)**: Property configuration, restricted zone toggles, loitering/battery/confidence thresholds, patrol mission scheduler, Slack/Discord/custom alert webhooks, notification toggles, and **Supabase Postgres Cloud & Realtime** status/sync controls.
7. **Event Explorer ([EventExplorerPage.tsx](frontend/src/pages/EventExplorerPage.tsx))**: Historical database event query UI, TF-IDF semantic search, and Visual Re-ID entity profile inspector *(consolidated out of the top tab bar in favor of Overview + AI Analyst; backend `/api/events*` and `/api/entities` remain active)*.
8. **Drone Telemetry ([DroneTelemetryPage.tsx](frontend/src/pages/DroneTelemetryPage.tsx))**: Dedicated multi-drone fleet table, waypoint flight path map, OpenStreetMap geocoding/relocation, and altitude/battery/speed Recharts graphs *(consolidated into Overview tactical map; backend `/api/telemetry*`, `/api/drones*`, and `/api/osm/*` remain active)*.
9. **Reports & Analytics ([AnalyticsPage.tsx](frontend/src/pages/AnalyticsPage.tsx))**: Daily/weekly trend charts, CSV data export (`/api/analytics/export`), AI executive shift briefing, audit logs, and live pytest test report viewer *(consolidated out of top navigation; backend `/api/analytics/*`, `/api/audit-logs`, and `/api/system/tests` remain active)*.

---

## 14. Installation and Setup

### Prerequisites
- **Python**: `3.11+` (verified on Python `3.13.5`)
- **Node.js & npm**: `Node 18+` (verified with Vite `6.4.6`)
- **Git**

### 1. Clone Repository
```bash
git clone https://github.com/Master66999/DroneGuard.git
cd DroneGuard
```

### 2. Environment Configuration
Copy both root and frontend templates and fill in your credentials locally (do not commit `.env` files):
```bash
cp .env.example .env
cp frontend/.env.example frontend/.env
```

### 3. Backend Installation
```bash
cd backend
pip install -r requirements.txt
```

### 4. Frontend Installation
```bash
cd frontend
npm install
```

### 5. Database Initialization
No manual migration command is required for local startup: launching FastAPI runs `init_db()` and `seed_demo_data()` automatically, creating `data/droneguard.db`, building indexes, generating demo `.mp4` videos in `data/videos/`, and populating initial **Apex Industrial Warehouse** records.
For cloud sync, apply your PostgreSQL schema migration on Supabase and configure `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` (plus optional `SUPABASE_SERVICE_ROLE_KEY`).

### 6. Running the Application
Start the backend (port `8001` matches the proxy target in `frontend/vite.config.ts`):
```bash
# Terminal 1 (from backend/)
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```
Start the frontend dev server:
```bash
# Terminal 2 (from frontend/)
npm run dev -- --host --port 5173
```
Open `http://localhost:5173` in your browser and inspect Swagger docs at `http://127.0.0.1:8001/docs`.

---

## 15. Environment Variables

Root backend variables (`.env` — loaded server-side only; never exposed to the browser):

| Variable | Purpose |
| :--- | :--- |
| `APP_ENV` | Runtime mode (`development` / `production`) |
| `API_HOST`, `API_PORT` | FastAPI listen address and port |
| `DATABASE_URL` | SQLAlchemy connection string (default `sqlite:///./data/droneguard.db`) |
| `CORS_ORIGINS` | Allowed frontend origins for CORS |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional OpenAI credentials (`gpt-4o-mini`) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional Google Gemini credentials (`gemini-flash-latest`) |
| `LLM_PROVIDER` | `auto`, `gemini`, `openai`, or `deterministic` |
| `YOLO_MODEL_PATH`, `YOLO_CONFIDENCE_THRESHOLD` | Ultralytics weights path (`../data/yolov8n.pt`) and min score |
| `FRAME_EXTRACTION_INTERVAL_SEC`, `YOLO_CONFIG_DIR` | Frame sampling rate and local Ultralytics config path |
| `DEFAULT_PROPERTY_NAME`, `LOITERING_THRESHOLD_SEC`, `BATTERY_WARNING_THRESHOLD`, `RESTRICTED_HOURS_START`, `RESTRICTED_HOURS_END` | Default perimeter security thresholds |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PROJECT_REF` | Server-side Supabase REST/sync settings (`service_role` stays server-only) |

Frontend public variables (`frontend/.env`):
- `VITE_SUPABASE_URL` — Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Public publishable client key

Reference [.env.example](.env.example):
```dotenv
# Backend Server
APP_ENV=development
API_HOST=0.0.0.0
API_PORT=8000
DATABASE_URL=sqlite:///./data/droneguard.db
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173

# AI / LLM Configuration (Optional - deterministic grounded fallback runs if unset)
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
GEMINI_API_KEY=
GEMINI_MODEL=gemini-flash-latest
LLM_PROVIDER=auto

# Computer Vision Configuration
YOLO_MODEL_PATH=../data/yolov8n.pt
YOLO_CONFIDENCE_THRESHOLD=0.35
FRAME_EXTRACTION_INTERVAL_SEC=1.0
YOLO_CONFIG_DIR=./data/.yolo_config

# Default Property & Security Thresholds
DEFAULT_PROPERTY_NAME=Apex Industrial Warehouse
LOITERING_THRESHOLD_SEC=180
BATTERY_WARNING_THRESHOLD=25
RESTRICTED_HOURS_START=22:00
RESTRICTED_HOURS_END=05:00

# Supabase Integration (Replace with your project values)
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_key_here
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_PROJECT_REF=your-project-ref
```

Reference [frontend/.env.example](frontend/.env.example):
```dotenv
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_key_here
```

---

## 16. API Documentation

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Service health check |
| `GET` | `/api/dashboard/summary` | Overview KPIs, timeline, risk/event/object breakdowns, telemetry, and incidents |
| `GET` | `/api/events`, `/api/events/{event_id}` | Filtered historical event search and single-event detail |
| `GET` | `/api/events/semantic-search` | TF-IDF semantic search across indexed frame captions and detections |
| `GET`, `PATCH` | `/api/alerts`, `/api/alerts/{alert_id}` | List rule-generated alerts and update status (`open` / `acknowledged` / `resolved`) |
| `GET` | `/api/telemetry` | Drone fleet status, zone geometry, and timestamped telemetry samples |
| `POST` | `/api/telemetry/simulate-step`, `/return-home`, `/recharge`, `/relocate` | Advance simulation, return drone to dock, recharge battery, or relocate coordinates |
| `GET`, `POST` | `/api/monitoring/status`, `/start`, `/pause`, `/stop` | Live monitoring engine state and playback speed control |
| `POST`, `GET` | `/api/monitoring/ingest-frame`, `/stream/start`, `/mjpeg` | Live camera frame YOLOv8 inference, RTSP/HTTP stream ingestion, and MJPEG stream |
| `WS` | `/ws/monitoring` | Real-time monitoring ticks, new events, and live alerts |
| `GET`, `POST` | `/api/videos`, `/api/video/upload`, `/api/video/process`, `/api/video/frames` | Upload videos, extract frames with OpenCV, run detection/tracking, and query frames |
| `GET` | `/api/frames/{frame_id}`, `/api/frames/{frame_id}/image`, `/api/videos/{video_id}/stream` | Frame metadata inspection, JPEG thumbnail retrieval, and video streaming |
| `POST`, `GET` | `/api/agent/chat`, `/api/agent/history` | Grounded natural-language security queries and conversation history |
| `GET` | `/api/analytics/summary`, `/export`, `/shift-briefing` | Aggregated analytics, CSV export, and AI shift summary |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/drones/*`, `/api/schedules/*`, `/api/entities`, `/api/audit-logs` | Multi-drone activation/dispatch/handoff, scheduled patrols, Re-ID profiles, and audit trail |
| `GET`, `PUT`, `POST` | `/api/settings`, `/api/webhooks/test`, `/api/system/tests` | Policy thresholds/zones, outbound webhook dry-run/test, and pytest JSON report |
| `GET`, `POST` | `/api/supabase/status`, `/api/supabase/sync` | Supabase Postgres connectivity, cloud vs. local table counts, and sync bridge |
| `GET` | `/api/osm/search`, `/api/osm/reverse`, `/api/osm/nearby` | OpenStreetMap Nominatim geocoding and Overpass perimeter context |

---

## 17. Testing and Validation

Automated verification is driven by `backend/tests/run_and_report.py` executing `backend/tests/test_droneguard.py`, alongside TypeScript/Vite build validation and headless browser DOM verification.

### Test Scenarios, Expected Results & Latest Run (`reports/test_results.json`)
All **16 automated backend test cases passed (`16 passed, 0 failed`)** in isolated temporary SQLite databases:

1. `test_01_truck_detection_stored` — Confirms truck detection metadata, confidence, and bbox persist accurately.
2. `test_02_person_detection_stored` — Confirms person detection persistence and frame linkage.
3. `test_03_frame_timestamps_associated` — Verifies extracted frame timestamps align monotonically with video offsets.
4. `test_04_telemetry_linked_to_correct_frame` — Confirms each frame links to its closest timestamped telemetry row.
5. `test_05_loitering_alert_generated_after_threshold` — Ensures same tracked person remaining beyond `loitering_threshold_sec` triggers `rule_loitering`.
6. `test_06_restricted_zone_entry_generates_alert` — Verifies zone entry into `restricted: true` area fires `rule_restricted_zone`.
7. `test_07_battery_warning_generated` — Confirms low battery triggers `rule_drone_battery`.
8. `test_08_event_search_returns_relevant_results` — Validates filtered SQL search by object, location, and text.
9. `test_09_agent_answers_using_stored_historical_events` — Confirms `SecurityQueryAgent` cites stored events and frame IDs.
10. `test_10_missing_data_does_not_produce_fabricated_answers` — Confirms agent refuses to invent detections when matching records do not exist.
11. `test_11_video_processing_and_alert_update_api` — End-to-end API upload/process + alert acknowledgement status transition.
12. `test_12_agent_tool_dispatch_and_audit_log` — Validates chat action `"Dispatch drone to Loading Zone"` updates drone location and logs to `audit_logs`.
13. `test_13_semantic_search_and_reid_profiles` — Verifies Re-ID signature deduplication (`visit_count == 2`) and TF-IDF frame search.
14. `test_14_custom_polygon_geofence_and_low_battery_handoff` — Confirms ray-casting polygon alerts and automatic standby drone promotion.
15. `test_15_schedules_and_webhook_dry_run_api` — Verifies patrol schedule creation/execution and webhook dry-run validation.
16. `test_16_supabase_status_and_sync_endpoint` — Verifies `/api/supabase/status` telemetry and `/api/supabase/sync` response schema.

### Edge Cases & Failure Handling
- **Missing LLM API Keys or Offline Network**: `SecurityQueryAgent` deterministically synthesizes grounded answers directly from database queries rather than crashing or returning empty prose.
- **Unreadable Video / Missing Weights**: `VideoProcessor` gracefully falls back from Ultralytics YOLOv8 to OpenCV contour/motion detection when weights are unavailable, and returns structured HTTP errors on corrupt files.
- **Concurrent Supabase Realtime Channels**: Channel subscription names increment sequentially (`droneguard-live-ops-<seq>`) so multiple mounted React views (`AppLayout` and `OverviewPage`) never collide on shared `.subscribe()` state.
- **Frontend Production Build & Headless DOM**: Verified `npm run build` (`tsc -b && vite build`) succeeds (`0` errors, `2077` modules, `791.28 kB` bundle) and headless Chrome renders `Overview` and `Settings` cleanly with zero JS console errors.

---

## 18. Sample Demonstration
Seeded scenario (`data/sample_events/warehouse_scenario.json`, marked `is_simulated: true`) for **Apex Industrial Warehouse**:

- **Sample Telemetry & Video Frames**:
  - `demo-night-gate/frame_0001.jpg` (`2026-12-09 23:58:00 UTC`, `Main Gate`, telemetry alt `37.3m`, battery `89.0%`) -> `Person (TRK-PER-003)` detected (`conf 0.89`).
  - `demo-night-gate/frame_0002.jpg` (`2026-12-10 00:01:00 UTC`, `Main Gate`, telemetry alt `37.4m`, battery `88.2%`) -> `TRK-PER-003` remains stationary (`180s elapsed`, `conf 0.91`).
  - `demo-night-gate/frame_0003.jpg` (`2026-12-10 00:03:00 UTC`, `Main Gate`, telemetry alt `36.2m`, battery `87.5%`) -> Loitering threshold exceeded (`300s`, `conf 0.93`).
  - `demo-day-patrol/frame_0001.jpg`..`frame_0004.jpg` (`12:00`–`12:10 UTC`) -> Blue truck (`TRK-TRK-001`) enters `Main Gate`, two people (`TRK-PER-001`, `TRK-PER-002`) appear near entrance, truck moves to `Loading Zone`, then exits via `Main Gate`.
- **Sample Generated Alerts**:
  - `CRITICAL` — *Possible Loitering Detected near Main Gate* (`rule_loitering`, dwell `180s` >= threshold `180s`, frames `[3, 4]`, tracking ID `TRK-PER-003`).
  - `HIGH` — *After-Hours Activity at Main Gate* (`rule_unusual_hours`, window `22:00-05:00`, frame `[3]`).
  - `MEDIUM` — *Repeated Vehicle Tracking: TRK-TRK-001* (`rule_repeated_vehicle`, 3 frames across `Main Gate` & `Loading Zone`).
- **Sample AI Security Analyst Response**:
  - **Query**: *"Was anyone near the main gate at midnight?"*
  - **Response**: Returns the 3 verified events (`23:58`, `00:01`, `00:03`) with exact telemetry annotations (`alt 36.2m–37.4m`, `battery 88%–89%`), intent classification (`time_window_query`), reasoning trace, and clickable frame links (`/api/frames/3/image`–`/api/frames/5/image`).

---

## 19. Screenshots and Demo
- **Local Web Console**: `http://localhost:5173` (active 5-tab console + Settings gear + Supabase Auth modal)
- **Interactive API Docs (Swagger UI)**: `http://127.0.0.1:8001/docs`
- **Hosted Repository**: `https://github.com/Master66999/DroneGuard`
- **Status Note**: No static `.png` screenshot assets or external public production deployment URL are currently committed in this repository; run Section 14 locally to inspect all interactive pages, live Leaflet maps, MJPEG camera streams, and Supabase sync status.

---

## 20. Performance and Scalability
- **Frame Processing Efficiency**: Sampling via configurable `interval_sec` avoids redundant frame inference on static scenes, and metadata lives in indexed SQL/Postgres rows separated from JPEG binaries (`data/frames/`).
- **Database Indexing & Concurrent Cloud Probes**: Composite SQL indexes prevent full-table scans on timestamped queries, while `/api/supabase/status` inspects all 12 Postgres tables concurrently via `ThreadPoolExecutor` (`~3.6s` total round-trip).
- **Asynchronous Execution**: FastAPI async WebSocket broadcasts (`MonitoringManager`) and MJPEG multipart generators decouple telemetry updates from UI rendering.
- **Multi-Drone & Production Migration Path**: `Telemetry`, `Event`, and `Drone` schemas already scope by `drone_id` (demonstrated via standby low-battery fleet handoff). Production scaling can route frame inference onto dedicated Redis/Celery GPU workers, swap `data/frames/` to S3/Supabase Storage signed URLs, and replace SQLite with Postgres + `pgvector` for semantic indexing.

---

## 21. Limitations
- **Prototype Drone & Stream Simulation**: Telemetry and demo patrols run on a stateful Python simulator unless an RTSP/HTTP/webcam source is explicitly connected.
- **Single-Host Local Write Primary**: The backend currently writes to SQLite (`data/droneguard.db`) as its primary transactional store and pushes snapshots to Supabase Postgres via `POST /api/supabase/sync` (requiring either `SUPABASE_SERVICE_ROLE_KEY` server-side or an authenticated Supabase operator JWT).
- **Tracker Assumptions**: `CentroidIOUTracker` is CPU-lightweight and deterministic for moderate frame rates, but does not implement deep appearance embeddings (DeepSORT/ByteTrack) under heavy occlusion.
- **Re-ID Heuristic**: Cross-session visual Re-ID relies on HSV color histograms and aspect ratios rather than dedicated neural Re-ID embeddings or OCR license-plate models.
- **In-Process Scheduler & Semantic Index**: TF-IDF semantic search recomputes cleanly over bounded history (`<= 500` frames) without a dedicated vector index, and patrol schedules execute on manual/API triggers or monitoring ticks.

---

## 22. Future Enhancements
- **Full Multi-Drone Fleet Orchestration**: Concurrent live streams, shared airspace collision avoidance, and automated waypoint routing across 5+ active aircraft.
- **Hardware SDK Bridge**: Direct MAVLink / DJI Cloud API adapters replacing simulated flight steps with real PX4 telemetry.
- **Temporal Action & Anomaly Recognition**: Pose estimation and trajectory models for perimeter fence climbing, tailgating, and abandoned-package classification.
- **Multi-Camera Fixed + Aerial Fusion**: Correlate fixed PTZ gate cameras with overhead drone views under shared global coordinates.
- **ByteTrack + Neural Re-ID**: Robust occlusion survival and automatic license-plate OCR extraction.
- **Mobile Push & Native Incident App**: Mobile WebPush / FCM alerts with one-tap dispatch and guard acknowledgement.
- **Direct Postgres Backend Switching**: Unified `DATABASE_URL` cutover to Supabase Postgres pooler with `pgvector` semantic indexing.

---

## 23. AI Tools and Development Process
- **AI Coding Workflow**: Iterative human-in-the-loop engineering using agentic coding tools to scaffold modular FastAPI services, React TypeScript interfaces, Leaflet tactical mapping, OpenCV/YOLOv8 processing, pytest coverage, and Supabase migrations.
- **Modifications & Quality Engineering**: Refactored the UI away from generic SaaS clutter into an Obsidian/Copper operational aesthetic, consolidated redundant top-level navigation tabs from 9 down to 5 core pages + Settings gear, removed redundant Overview viewport sub-tabs, and tuned live YOLOv8 detection to capture small carried objects cleanly.
- **Debugging Highlights**:
  - Diagnosed and resolved a Supabase Realtime crash (`cannot add postgres_changes callbacks after subscribe()`) by assigning unique per-subscriber channel IDs (`droneguard-live-ops-${++channelSeq}`) across mounted components.
  - Replaced sequential table checks in `/api/supabase/status` with `ThreadPoolExecutor` parallel PostgREST requests (`trust_env=False`), eliminating >15s HTTP read timeouts.
  - Resolved Vite TypeScript isolation issues cleanly so `tsc -b && vite build` succeeds cleanly.
- **Key Technical Decisions**: Chose deterministic rule-based alerting over ungrounded LLM alert generation to guarantee predictable, auditable SOC behavior; kept SQLite WAL locally for instant zero-config demos while mirroring relational tables, RLS policies, Auth, and Realtime to Supabase Postgres.

---

## 24. Project Results
DroneGuard AI delivers a verified, end-to-end prototype that satisfies every core requirement of the original surveillance problem statement:
- **Perception + Tracking + Memory**: Real `yolov8n.pt` + OpenCV video ingestion creates persistent tracked entities, visual Re-ID profiles, and TF-IDF searchable frames.
- **Telemetry + Rule Correlation**: Every frame and event ties to GPS/altitude/battery telemetry and configurable 6-rule security reasoning with zero random alert generation.
- **Grounded Natural-Language Investigation**: Operators query historical events conversationally, trigger safe drone/alert actions, and inspect exact frame evidence without hallucinated records.
- **Cloud-Ready Operations Console**: Streamlined 5-tab React interface backed by 16/16 passing pytest checks, verified production build, and live Supabase Postgres + Auth + Realtime connectivity.

---

## 25. Author and Acknowledgements
- **Author**: **Atharva Lawange** (`Master6699` — `lawangeatharva8@gmail.com`)
- **Repository**: `https://github.com/Master66999/DroneGuard`
- **Acknowledgements**:
  - [FastAPI](https://fastapi.tiangolo.com/), [SQLAlchemy](https://www.sqlalchemy.org/), and [Pydantic](https://docs.pydantic.dev/) for the typed backend API and ORM layer.
  - [Ultralytics YOLOv8](https://github.com/ultralytics/ultralytics) and [OpenCV](https://opencv.org/) for aerial object detection and frame processing.
  - [Supabase](https://supabase.com/) for Postgres cloud hosting, Row Level Security, Auth, and Realtime subscriptions.
  - [React](https://react.dev/), [Vite](https://vite.dev/), [Tailwind CSS](https://tailwindcss.com/), [Lucide Icons](https://lucide.dev/), and [Leaflet](https://leafletjs.com/) + [OpenStreetMap](https://www.openstreetmap.org/) contributors for tactical perimeter visualization.
