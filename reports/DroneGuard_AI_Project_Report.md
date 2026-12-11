# DroneGuard AI — Technical Project Report
### Intelligent Aerial Security. Real-Time Awareness. Autonomous Response.

**Document Version:** 1.0  
**Project Repository:** https://github.com/Master66999/DroneGuard  
**Author:** Atharva Lawange (`Master6699` · `lawangeatharva8@gmail.com`)  
**Target Environment:** Commercial / Industrial Perimeter Security (`Apex Industrial Warehouse`)

---

## 1. Project Overview

### What is DroneGuard AI?
**DroneGuard AI** is an autonomous drone security intelligence platform that monitors industrial and commercial properties using simulated or live aerial video feeds synchronized with drone flight telemetry. Rather than storing passive video clips, the platform extracts frames, detects and tracks people, vehicles, and small carried objects, maintains persistent cross-frame entity memory, evaluates deterministic perimeter security rules, and lets security operators ask natural-language historical questions backed by verifiable frame and telemetry evidence.

### Problem Statement
Conventional perimeter surveillance produces hours of unindexed footage, fragmented telemetry logs, and reactive alerts devoid of spatial or temporal context, forcing operators into slow manual scrubbing after incidents occur.

### Proposed Solution
DroneGuard AI automates end-to-end aerial security awareness through an integrated pipeline combining OpenCV frame extraction, Ultralytics YOLOv8n (`yolov8n.pt`) object detection, `CentroidIOUTracker` cross-frame identity continuity, visual Re-ID memory, TF-IDF semantic search, timestamp-aligned telemetry correlation, rule-driven alerting, Supabase Postgres/Realtime cloud sync, and an evidence-grounded AI Security Analyst.

### Project Objectives
- Deliver a production-structured dark-mode security operations console built in React, TypeScript, Tailwind CSS, and Leaflet.
- Run frame-by-frame object detection and tracking with persistent tracking IDs across video streams and live camera feeds.
- Align every extracted frame (`VideoFrame.telemetry_id`) to the nearest timestamped drone GPS/altitude/battery telemetry sample.
- Generate auditable security alerts strictly from deterministic policy rules (zero fabricated or random alerts).
- Enable conversational investigation grounded exclusively in stored events, telemetry, and frames, explicitly reporting when requested data is unavailable.

### Target Users
- **Security Operations Leads (SOC Operators)** triaging perimeter intrusions, loitering, and after-hours access.
- **Industrial Facility Managers** auditing vehicle entries, loading-zone activity, and guard response queues.
- **Autonomous Drone Fleet Operators** monitoring battery safety, automated low-battery drone handoffs, and waypoint routing.

### Key Value Proposition
Transforms unindexed drone video and telemetry into structured, searchable, rule-evaluated, evidence-cited security intelligence in real time.

---

## 2. Key Features
1. **Autonomous Drone Monitoring**: Simulated patrol loop (`MonitoringManager` over WebSockets `/ws/monitoring`) plus live webcam frame ingestion (`/api/monitoring/ingest-frame`), RTSP/HTTP stream ingestion, and low-latency MJPEG streaming (`/api/monitoring/mjpeg`).
2. **Real-Time Video Analysis**: Live bounding-box overlays (`FrameOverlayCanvas`), confidence scores, dominant object color tagging, and streaming telemetry HUD.
3. **Object Detection and Tracking**: Ultralytics YOLOv8n (`data/yolov8n.pt`) with OpenCV contour fallback plus `CentroidIOUTracker` maintaining persistent tracking IDs (`TRK-PER-*`, `TRK-TRK-*`).
4. **Drone Telemetry Processing**: Timestamped latitude, longitude, altitude, ground speed, heading, battery consumption, OpenStreetMap relocation, and automated standby drone handoff below low-battery threshold.
5. **Contextual Event Memory**: Visual Re-ID (`TrackedEntityProfile`) storing HSV color histograms, aspect ratios, and visit counts alongside TF-IDF semantic frame captions (`semantic_search.py`).
6. **Intelligent Security Alerts**: Configurable 6-rule engine (`loitering`, `restricted_zone`, `custom_geofence`, `unusual_hours`, `repeated_vehicle`, `drone_battery`) with Slack/Discord/custom webhook dispatch.
7. **Frame-by-Frame Indexing**: Separate JPEG binary storage (`data/frames/`) linked cleanly to normalized relational tables (`video_frames`, `detections`, `events`).
8. **Natural-Language AI Assistant**: `SecurityQueryAgent` performing intent routing, database retrieval, telemetry correlation, optional Gemini/OpenAI answer synthesis, and audit-logged drone/alert actions.
9. **Video Summarization**: Deterministic multi-frame narrative summaries generated automatically after clip processing.
10. **Security Analytics & Cloud Sync**: Real-time KPI summaries, risk distributions, CSV exports, executive shift briefings, and **Supabase Postgres + Auth + Realtime** synchronization.

---

## 3. Problem Statement
Traditional aerial and fixed surveillance installations face five critical operational bottlenecks:
- **Manual Video Monitoring**: Operators cannot scale human attention across continuous feeds, missing subtle dwell behavior or perimeter crossovers.
- **Delayed Security Responses**: Simple motion triggers lack dwell-duration calculation and zone-restriction awareness, delaying guard dispatch until after trespassers depart.
- **Difficulty Searching Historical Footage**: Unindexed `.mp4` archives cannot answer time-bound or entity-specific queries without linear playback.
- **Lack of Contextual Understanding**: Per-frame object bounding boxes cannot recognize that the same person remained inside a restricted gate across 180+ seconds or that the same truck visited three zones repeatedly.
- **Limited Integration Between Video and Telemetry**: GPS coordinates, flight altitude, and battery levels often reside outside video databases, disconnecting optical evidence from drone flight location.

---

## 4. Proposed Solution
DroneGuard AI resolves each limitation through a tightly coupled Perception → Memory → Reasoning → Action architecture:
- **Automated Perception**: OpenCV extracts video frames at fixed intervals while YOLOv8n detects security-relevant objects and small items, assigning persistent tracking IDs via `CentroidIOUTracker`.
- **Event Correlation**: Each frame links automatically to its closest timestamped `Telemetry` record via `find_nearest_telemetry()`, preserving exact drone GPS and battery state at capture time.
- **Contextual Memory**: Dwell duration across sequential frames sharing `(tracking_id, location)`, repeat-appearance counts, Re-ID visual signatures, and TF-IDF semantic embeddings build continuous situational memory.
- **Deterministic Reasoning & Alerts**: `rule_engine.py` evaluates every indexed event against user-configured policy rules (`loitering_threshold_sec`, `restricted_hours`, `zones_json`, `geofences_json`, `battery_warning_threshold`), writing auditable alerts with structured `evidence_json`.
- **Natural-Language Analyst & Realtime Sync**: `SecurityQueryAgent` answers operator questions using retrieved records only, while FastAPI WebSockets and Supabase `postgres_changes` push live updates to the web console.

---

## 5. System Architecture

### 5.1 High-Level Architecture Diagram
```mermaid
flowchart LR
    V["Video Sources (.mp4 / Webcam / RTSP)"] --> VP["Video Perception Agent (OpenCV + YOLOv8n + CentroidIOUTracker)"]
    T["Telemetry Simulator & OSM Locator"] --> TP["Telemetry Processing Agent"]
    VP --> REID["Visual Re-ID & TF-IDF Semantic Indexer"]
    VP --> CE["Event Correlation Engine"]
    TP --> CE
    CE --> DB[("SQLite WAL + SQLAlchemy ORM")]
    CE --> RE["Security Reasoning & Rule Engine (6 Rules & Geofences)"]
    RE --> DB
    RE --> WH["Webhook Dispatcher (Slack / Discord / Custom)"]
    DB <-->|"supabase_sync.py (PostgREST)"| SB[("Supabase Postgres + Auth + Realtime")]
    DB --> AG["SecurityQueryAgent (Intent -> Memory -> Telemetry -> Grounded Synthesis)"]
    AG -->|"Optional LLM Synthesis"| LLM["Gemini / OpenAI API"]
    DB --> API["FastAPI REST + WebSocket + MJPEG API"]
    AG --> API
    API --> UI["React 18 + TypeScript + Tailwind + Leaflet Console"]
    SB -->|"postgres_changes & Session JWT"| UI
```

### 5.2 Frontend Architecture (`frontend/src/`)
- **Shell & Routing**: Built with React 18, TypeScript (`~5.6.2`), Vite `6.0.5`, React Router `7.1.1`, and Tailwind CSS `3.4.17`.
- **Layout Design (`AppLayout.tsx`, `App.tsx`)**: An Obsidian/Copper command deck (`#0B0C0E` background, `#121417` cards, `#E5854B` copper accent, `#38B583` emerald healthy state) streamlined to **5 core navigation tabs** (`Overview`, `Live Feed`, `Vision Lab`, `Incidents`, `AI Analyst`) plus top-bar global search, live drone status pill, notification triage drawer, Supabase Cloud Auth modal, and a Settings gear icon (`/settings`).
- **Live Data Layer**: Uses typed fetch wrappers in [api.ts](file:///c:/Users/lawan/Downloads/drone/frontend/src/services/api.ts), WebSocket `/ws/monitoring`, MJPEG `<img>` streaming, and `@supabase/supabase-js` `2.120.0` Realtime subscriptions ([supabase.ts](file:///c:/Users/lawan/Downloads/drone/frontend/src/lib/supabase.ts)).

### 5.3 Backend Architecture (`backend/app/`)
- **Entrypoint (`main.py`)**: Configures CORS, registers FastAPI routers (`routes.py`), mounts production `frontend/dist` SPA assets when built, initializes SQLite WAL (`init_db()`), synthesizes sample `.mp4` clips, and seeds initial demo data (`seed_demo_data()`).
- **Domain Packages**: Clean separation across `agent/`, `alerts/`, `api/`, `core/`, `database/`, `models/`, `schemas/`, `telemetry/`, and `vision/`.

### 5.4 AI Processing Pipeline
`Frame Capture` → `YOLOv8n Inference (or OpenCV Contour Fallback)` → `CentroidIOUTracker` → `HSV Re-ID Profile Match` → `Nearest Telemetry Correlation` → `Caption & TF-IDF Indexing` → `6-Rule Security Evaluation` → `Alert + Audit + Cloud Mirror`.

### 5.5 Database Architecture
- **Local Transactional Engine**: SQLite (WAL mode) via SQLAlchemy ORM across **12 relational tables** and composite time/object/zone indexes.
- **Cloud Database & Realtime Mirror**: **Supabase Postgres** (`pgkwtullxygkpofupqmu`) hosting identical relational tables, foreign-key/query indexes, Row Level Security (`SELECT` for `anon`/`authenticated`; operator mutations scoped to `authenticated`), and `supabase_realtime` publication on `drones`, `telemetry`, `events`, and `alerts`.

### 5.6 Agent Workflow Diagram
```mermaid
flowchart TD
    Q["User Natural-Language Query"] --> I["Intent & Entity Extraction (Time / Zone / Object / Action)"]
    I -->|"Action Intent"| ACT["Execute Safe Action (Dispatch Drone / Return Home / Triage Alerts) + Audit Log"]
    I -->|"Query Intent"| MEM["Retrieve Indexed Events, Detections, Alerts & Re-ID Memory"]
    ACT --> MEM
    MEM --> TEL["Correlate Nearest Timestamped Drone Telemetry"]
    TEL --> CHK{"Evidence Found?"}
    CHK -->|"No"| NONE["Return Explicit Unavailable Notice (Zero Fabrication)"]
    CHK -->|"Yes"| SYN["Synthesize Grounded Answer (Gemini / OpenAI or Deterministic Engine)"]
    SYN --> REF["Attach Verified Frame / Event / Alert / Telemetry Citations"]
```

---

## 6. Technology Stack

| Category | Stack & Versions |
| :--- | :--- |
| **Frontend** | React `18.3.1`, TypeScript `~5.6.2`, Vite `^6.0.5`, Tailwind CSS `^3.4.17`, React Router `^7.1.1`, Framer Motion `^11.15.0`, Lucide React `^0.469.0`, Leaflet `^2.0.0-beta.6`, `@supabase/supabase-js` `2.120.0`, Recharts `^2.15.0` |
| **Backend** | Python `3.13`, FastAPI `>=0.115.0`, Uvicorn `>=0.32.0`, Pydantic `>=2.9.0`, `pydantic-settings>=2.6.0`, SQLAlchemy `>=2.0.35`, `python-multipart`, `websockets`, Pandas `>=2.2.0`, `httpx` |
| **Artificial Intelligence** | Google Gemini (`gemini-flash-latest`), OpenAI (`gpt-4o-mini` optional), LangGraph `>=0.2.0`, `scikit-learn>=1.5.0` (`TfidfVectorizer`, `cosine_similarity`), grounded `SecurityQueryAgent` |
| **Computer Vision** | OpenCV (`opencv-python-headless>=4.10.0`), Ultralytics YOLOv8 (`ultralytics>=8.3.0`, `data/yolov8n.pt`), NumPy `>=1.26.0`, HSV color analysis, `CentroidIOUTracker`, Visual Re-ID (`reid.py`) |
| **Database** | SQLite (WAL mode) + SQLAlchemy ORM, **Supabase** (PostgreSQL 17, PostgREST, Supabase Auth, Supabase Realtime, Row Level Security) |
| **Deployment & DevOps** | Git/GitHub (`Master66999/DroneGuard`), Render Blueprint (`render.yaml`), `pytest>=8.3.0`, OpenStreetMap Nominatim & Overpass APIs, Vite dev proxy |

---

## 7. Project Workflow
1. **Drone Telemetry Simulation**: `telemetry/simulator.py` updates `Sentinel-01` coordinates, altitude, speed, heading, battery, and active zone along patrol waypoints.
2. **Video Input**: Operators pick seeded demonstration clips, upload `.mp4`/`.avi` video files, stream a browser webcam, or connect an OpenCV RTSP/HTTP feed.
3. **Frame Extraction**: `VisionProcessor` reads video frames with `cv2.VideoCapture` according to `interval_sec` and saves JPEG frames to `data/frames/<video_id>/`.
4. **Object Detection**: Runs `yolov8n.pt` across security classes (`person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`, `dog`, `backpack`, plus all 80 COCO classes in live camera mode) with an OpenCV contour/motion fallback.
5. **Object Tracking**: `CentroidIOUTracker` pairs bounding boxes between consecutive frames using centroid distance (`<= 160px`) and IoU (`>= 0.08`), assigning persistent IDs and updating `TrackedEntityProfile`.
6. **Event Generation**: Stores indexed `Event` records describing observations, location, timestamp, severity, `frame_id`, and `drone_id`.
7. **Contextual Memory**: Tracks entity dwell times, cross-frame vehicle repeats, Re-ID visit counts, and TF-IDF frame captions.
8. **Security Rule Evaluation**: `evaluate_event_rules()` checks zone restrictions, custom Leaflet polygon geofences, overnight windows, loitering duration, repeat vehicles, and battery warnings.
9. **Alert Generation**: Fires rule-grounded `Alert` records with reasons, recommended actions, and JSON evidence, dispatching outbound webhooks when enabled.
10. **Dashboard Visualization**: Updates the dark-mode React console via REST, WebSockets, MJPEG video, and Supabase Realtime channels.

---

## 8. Agentic AI Architecture
Implemented in `backend/app/agent/security_agent.py` and `backend/app/agent/semantic_search.py`:

- **Perception**: Consumes structured detections (`object_type`, `confidence`, `tracking_id`, HSV `color`), generated frame descriptions, and flight telemetry states.
- **Memory**: Searches across stored `Event`, `VideoFrame`, `Detection`, `Alert`, `TrackedEntityProfile`, and `AgentConversation` tables; complements exact SQL queries with TF-IDF cosine semantic search (`SYNONYM_MAP` expansion for terms like `"bag"`, `"intruder"`, `"night"`, `"vehicle"`).
- **Reasoning**: Parses question intent (`vehicle_count`, `time_window_query`, `suspicious_activity`, `repeated_vehicles`, `unresolved_alerts`, `object_stats`, `telemetry_query`, `action_*`), resolves zone/object filters, and correlates telemetry via `find_nearest_telemetry()`.
- **Action**: Supports chat-driven autonomous operations—dispatching drones (`"Dispatch drone to Loading Zone"`), recalling drones home, and acknowledging/resolving open alerts—while logging every mutation to `audit_logs`.
- **Context Management**: Preserves multi-turn `conversation_id` history and outputs inspectable `reasoning_steps` alongside each reply.
- **Event Correlation**: Connects `Event.frame_id -> VideoFrame.telemetry_id -> Telemetry` and `Alert.event_id` so every summary maps directly to raw timestamps and image URLs (`/api/frames/{id}/image`).
- **Natural-Language Interaction & Grounding Policy**: Optionally calls Gemini (`gemini-flash-latest`) or OpenAI (`gpt-4o-mini`) to compose polished prose over retrieved database facts, falling back cleanly to deterministic synthesis when keys are absent and refusing to fabricate nonexistent events when query results are empty.

---

## 9. Computer Vision Pipeline
Implemented in `backend/app/vision/processor.py` and `backend/app/vision/reid.py`:

- **Video Processing & Frame Extraction**: Opens video streams via `cv2.VideoCapture`, inspects source FPS (`CAP_PROP_FPS`) and total frame count, computes frame sampling stride `max(1, int(fps * interval_sec))`, writes JPEGs (`quality=90`), and assigns offset timestamps.
- **YOLO Object Detection**: Loads `data/yolov8n.pt` via Ultralytics `YOLO`. Filters standard perimeter security classes (`person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`, `dog`, `backpack`) in batch processing or full 80-class detection (`detect_all_classes=True`) in live camera monitoring to catch small items (`cell phone`, `handbag`, `bottle`, etc.). Includes a deterministic OpenCV background-differencing + HSV saturation contour fallback when weights are unavailable.
- **Object Tracking (`CentroidIOUTracker`)**: Computes blended distance/IoU matching across consecutive frames, preventing fragmented duplicate IDs and enabling dwell-time calculation.
- **Detection Confidence & Color Analysis**: Applies configurable `confidence_threshold` (`0.35`–`0.40`) and computes mean HSV region descriptors inside bounding boxes to label object colors (`blue`, `red`, `green`, `yellow`, `dark`, `light`, `gray`).
- **Frame Descriptions & Narrative Summaries**: Produces human-readable captions per frame (e.g., *"Blue truck (TRK-TRK-001) detected entering near Main Gate."*) and summarizes entire videos after processing completes.

---

## 10. Telemetry Processing
Implemented in `backend/app/telemetry/simulator.py` and `backend/app/telemetry/osm_service.py`:

- **GPS Coordinates**: Stores WGS84 `latitude` and `longitude` mapped onto an interactive Leaflet map centered around the configured property zones.
- **Altitude, Speed & Heading**: Tracks flight altitude (meters AGL, ~30–38 m), ground speed (m/s), and compass heading (0–360°).
- **Battery Level & Handoff**: Models battery drain during active patrols; when battery drops at or below `battery_warning_threshold` (`25%`), `check_and_handoff_low_battery()` generates an alert, transitions the low-battery unit to `returning`, and promotes an eligible standby drone (`>= 50%` battery) to `primary` `patrolling`.
- **Timestamp Synchronization**: `find_nearest_telemetry()` matches each frame timestamp to the temporally nearest telemetry row (`VideoFrame.telemetry_id`), ensuring telemetry plots and AI analyst responses reflect exact flight state at detection time.
- **OpenStreetMap Relocation**: Operators can search real addresses or reverse-geocode coordinates via OpenStreetMap Nominatim/Overpass APIs and relocate all property zones and drones dynamically.

---

## 11. Event Indexing and Database

### Relational Schema (`backend/app/models/models.py` & Supabase `public.*`)
DroneGuard AI manages **12 core tables** in SQLite WAL (`data/droneguard.db`) and **Supabase Postgres**:

| Table | Purpose & Key Columns |
| :--- | :--- |
| `drones` | Drone registry: `drone_name`, `role`, `status`, `battery_level`, `current_location`, `altitude`, `latitude`, `longitude` |
| `telemetry` | Flight logs: `drone_id` (FK), `timestamp`, `latitude`, `longitude`, `altitude`, `speed`, `heading`, `battery_level`, `flight_status`, `location` |
| `videos` | Video metadata: `id`, `filename`, `title`, `duration_sec`, `fps`, `total_frames`, `status`, `summary`, `detector_backend` |
| `video_frames` | Frame index: `video_id` (FK), `frame_number`, `timestamp`, `image_path`, `location`, `description`, `telemetry_id` (FK) |
| `detections` | Object records: `frame_id` (FK), `object_type`, `confidence`, `tracking_id`, `bounding_box` (JSON/JSONB) |
| `events` | Indexed events: `event_type`, `description`, `location`, `timestamp`, `severity`, `frame_id` (FK), `drone_id` (FK), `metadata_json` |
| `alerts` | Security alerts: `event_id` (FK), `title`, `category`, `severity`, `reason`, `recommended_action`, `rule_name`, `status`, `evidence_json` |
| `agent_conversations` | Chat memory: `conversation_id`, `user_message`, `agent_response`, `references_json`, `timestamp` |
| `system_settings` | Policy config: `property_name`, `zones_json`, `geofences_json`, thresholds, `notifications_json`, `agent_config_json`, `webhooks_json` |
| `tracked_entity_profiles` | Cross-session Re-ID: `entity_code`, `object_type`, `color_label`, `visual_signature_json`, `visit_count`, `first_seen`, `last_seen` |
| `patrol_schedules` | Scheduled missions: `name`, `zone_name`, `interval_minutes`, `active_hours_start`, `active_hours_end`, `enabled` |
| `audit_logs` | Accountability trail: `actor`, `action`, `target_type`, `target_id`, `details_json`, `timestamp` |

### Indexing, Search & Correlation
- **Composite Indexes**: `ix_events_timestamp_type`, `ix_events_location_timestamp`, `ix_detections_object_frame`, `ix_alerts_status_severity`, and `ix_telemetry_drone_timestamp`.
- **Object-Based & Time-Based Search**: Supports filtering by object class (`person`, `truck`, `car`, etc.), tracking ID, zone name, time windows (`Today`, `7D`, `30D`, custom ranges), and TF-IDF semantic keywords.
- **Telemetry–Event Correlation**: Joins `Event.frame_id -> VideoFrame.telemetry_id -> Telemetry` for every historical incident and live detection.

---

## 12. Intelligent Alert System
Implemented in `backend/app/alerts/rule_engine.py`:

| Alert Rule | Logic & Trigger Condition | Default Setting | Severity |
| :--- | :--- | :--- | :--- |
| **Loitering Detection (`rule_loitering`)** | Same tracked person (`tracking_id`) stays in the same zone >= threshold duration across sequential frames | `180s` | `high` / `critical` (if restricted/night) |
| **Restricted-Zone Entry (`rule_restricted_zone`)** | Detection inside a zone with `"restricted": true` (`Main Gate`, `Restricted Storage Area`) | Zone config flag | `medium` / `high` |
| **Custom Geofence (`rule_custom_geofence`)** | Drone/event GPS inside a custom Leaflet polygon (`point_in_polygon` ray-casting) | Polygon vertices | `high` |
| **Unusual-Hours Activity (`rule_unusual_hours`)** | Detection occurring during configured overnight/off-shift hours | `22:00` – `05:00` | `high` |
| **Repeated Vehicle (`rule_repeated_vehicle`)** | Same tracked vehicle (`tracking_id`) observed >= threshold times across frames/zones | `2` appearances | `medium` |
| **Low-Battery Warning (`rule_drone_battery`)** | Primary drone battery <= threshold; auto-promotes eligible standby unit | `25%` | `high` / `critical` |

Alerts support full lifecycle triage (`open` → `acknowledged` → `resolved`) across UI and REST APIs.

---

## 13. Dashboard Modules
All 9 functional modules are implemented in `frontend/src/pages/`. In the active top navigation bar ([AppLayout.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/layouts/AppLayout.tsx)), the interface is streamlined into **5 core navigation tabs** plus a **Settings gear shortcut** to eliminate clutter while keeping underlying page components and REST routes intact:

1. **Overview (`/`, [OverviewPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/OverviewPage.tsx))**: Central operations summary featuring KPI cards (`Events Today`, `People Detected`, `Vehicles Detected`, `Active Alerts`, `Drone Operational`), date/zone scope filters, interactive Leaflet **Perimeter Tactical Map** (Dark/OSM tiles & click-to-dispatch zones), **Risk Distribution**, **Live Incident Triage** (`Ack` / `Resolve`), and filterable **Detections Table**.
2. **Live Monitoring (`/live`, [LiveMonitoringPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/LiveMonitoringPage.tsx))**: Real-time patrol controls (`Start`, `Pause`, `Stop`, playback speed), live webcam YOLOv8n frame ingestion, RTSP/HTTP camera connector, MJPEG live viewport, and active detection telemetry panel.
3. **Video Intelligence (`/videos`, [VideoIntelligencePage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/VideoIntelligencePage.tsx))**: Video uploader, demo clip runner, OpenCV + YOLOv8 processing pipeline, AI narrative video summary, and interactive frame gallery with bounding-box overlay modal (`FrameDetailModal`).
4. **Security Alerts (`/alerts`, [SecurityAlertsPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/SecurityAlertsPage.tsx))**: Filterable security incident ledger by severity, category, date, and status with evidence inspection, triggering rule rationale, recommended action, and one-click `Acknowledge` / `Resolve`.
5. **AI Security Agent (`/agent`, [AIAgentPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/AIAgentPage.tsx))**: Natural-language investigation console with suggested prompts, expandable `Reasoning Trace`, clickable frame evidence cards, and chat-triggered drone/alert actions (integrated with header global search `?q=`).
6. **Settings (`/settings`, [SettingsPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/SettingsPage.tsx) — top-bar gear icon)**: Property metadata, restricted zone flags, rule thresholds, recurring patrol mission scheduler, Slack/Discord/custom webhooks, notification toggles, and **Supabase Postgres Cloud & Realtime** status/sync controls.
7. **Event Explorer ([EventExplorerPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/EventExplorerPage.tsx))**: Historical SQL event search, TF-IDF semantic search UI, and Visual Re-ID entity tracker *(consolidated from top tab bar into Overview + AI Analyst; backend `/api/events*` and `/api/entities` remain live)*.
8. **Drone Telemetry ([DroneTelemetryPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/DroneTelemetryPage.tsx))**: Multi-drone fleet dispatch table, GPS route map, OpenStreetMap location search/relocation, and Recharts altitude/battery/speed graphs *(consolidated into Overview map; backend `/api/telemetry*`, `/api/drones*`, and `/api/osm/*` remain live)*.
9. **Reports and Analytics ([AnalyticsPage.tsx](file:///c:/Users/lawan/Downloads/drone/frontend/src/pages/AnalyticsPage.tsx))**: Trend charts, CSV export, executive shift briefing generator, audit logs, and test report viewer *(consolidated out of top navigation; backend `/api/analytics/*`, `/api/audit-logs`, and `/api/system/tests` remain live)*.

---

## 14. Installation and Setup

### Prerequisites
- Python `3.11+` (tested on `3.13.5`; Render configured for `3.12.8`)
- Node.js `18+` & `npm`
- Git

### Setup Steps
```bash
# 1. Clone repository
git clone https://github.com/Master66999/DroneGuard.git
cd DroneGuard

# 2. Configure environment templates (never commit .env files)
cp .env.example .env
cp frontend/.env.example frontend/.env

# 3. Install backend dependencies
cd backend
pip install -r requirements.txt

# 4. Install frontend dependencies
cd ../frontend
npm install

# 5. Start FastAPI backend (initializes SQLite, indexes & demo scenario automatically)
cd ../backend
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload

# 6. Start Vite frontend (in a second terminal)
cd frontend
npm run dev -- --host --port 5173
```
Access the console at `http://localhost:5173` and interactive Swagger API docs at `http://127.0.0.1:8001/docs`.

---

## 15. Environment Variables

Root backend `.env` (server-side only):
- `APP_ENV`, `API_HOST`, `API_PORT`, `DATABASE_URL`, `CORS_ORIGINS`
- `OPENAI_API_KEY`, `OPENAI_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `LLM_PROVIDER`
- `YOLO_MODEL_PATH`, `YOLO_CONFIDENCE_THRESHOLD`, `FRAME_EXTRACTION_INTERVAL_SEC`, `YOLO_CONFIG_DIR`
- `DEFAULT_PROPERTY_NAME`, `LOITERING_THRESHOLD_SEC`, `BATTERY_WARNING_THRESHOLD`, `RESTRICTED_HOURS_START`, `RESTRICTED_HOURS_END`
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PROJECT_REF`

Frontend `frontend/.env` (public variables only):
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`

`.env.example` (placeholder-only, safe for version control):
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

---

## 16. API Documentation

| Method | Route | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Service health check |
| `GET` | `/api/dashboard/summary` | Overview KPIs, timeline, risk distribution, telemetry, and alerts |
| `GET` | `/api/events`, `/api/events/{event_id}`, `/api/events/semantic-search` | Filtered SQL event search, event inspection, and TF-IDF semantic search |
| `GET`, `PATCH` | `/api/alerts`, `/api/alerts/{alert_id}` | List security alerts and update status (`acknowledged` / `resolved`) |
| `GET`, `POST` | `/api/telemetry`, `/api/telemetry/simulate-step`, `/return-home`, `/recharge`, `/relocate` | Telemetry logs, step simulation, dock recall, recharge, and coordinate relocation |
| `GET`, `POST`, `WS` | `/api/monitoring/status`, `/start`, `/pause`, `/stop`, `/ingest-frame`, `/mjpeg`, `/ws/monitoring` | Live monitoring lifecycle, camera YOLOv8 frame inference, MJPEG & WebSocket streams |
| `GET`, `POST` | `/api/videos`, `/api/video/upload`, `/api/video/process`, `/api/video/frames` | Upload videos, extract frames with OpenCV, run detection/tracking, list frames |
| `GET` | `/api/frames/{frame_id}`, `/api/frames/{frame_id}/image`, `/api/videos/{video_id}/stream` | Frame analysis detail, JPEG images, and video file streaming |
| `POST`, `GET` | `/api/agent/chat`, `/api/agent/history` | Grounded AI Security Analyst Q&A and conversation logs |
| `GET` | `/api/analytics/summary`, `/export`, `/shift-briefing` | Trend metrics, CSV export, and AI shift summary |
| `GET`, `POST`, `PATCH`, `DELETE` | `/api/drones/*`, `/api/schedules/*`, `/api/entities`, `/api/audit-logs` | Fleet dispatch/handoff, scheduled patrols, Re-ID profiles, and audit trail |
| `GET`, `PUT`, `POST` | `/api/settings`, `/api/webhooks/test`, `/api/system/tests` | Security rules, outbound webhooks, and automated test JSON report |
| `GET`, `POST` | `/api/supabase/status`, `/api/supabase/sync` | Supabase Postgres status, table row counts, and sync bridge |
| `GET` | `/api/osm/search`, `/api/osm/reverse`, `/api/osm/nearby` | OpenStreetMap Nominatim & Overpass location services |

---

## 17. Testing and Validation
Executed via `python tests/run_and_report.py` (`reports/test_results.json`): **16 passed, 0 failed (`29.18s`)**.

| # | Test Scenario | Expected & Actual Outcome |
| :--- | :--- | :--- |
| 1 | `test_01_truck_detection_stored` | Truck detection, confidence, and bounding box persist in `detections` — **PASSED** |
| 2 | `test_02_person_detection_stored` | Person detection and tracking ID stored accurately — **PASSED** |
| 3 | `test_03_frame_timestamps_associated` | Video frame timestamps align sequentially with offsets — **PASSED** |
| 4 | `test_04_telemetry_linked_to_correct_frame` | Frame binds to nearest timestamped telemetry record — **PASSED** |
| 5 | `test_05_loitering_alert_generated_after_threshold` | Continuous dwell of tracked person beyond threshold fires `rule_loitering` — **PASSED** |
| 6 | `test_06_restricted_zone_entry_generates_alert` | Entry into restricted zone triggers `rule_restricted_zone` — **PASSED** |
| 7 | `test_07_battery_warning_generated` | Low drone battery generates `rule_drone_battery` — **PASSED** |
| 8 | `test_08_event_search_returns_relevant_results` | Indexed search returns matching location/object events — **PASSED** |
| 9 | `test_09_agent_answers_using_stored_historical_events` | Agent answers using real DB history with frame citations — **PASSED** |
| 10 | `test_10_missing_data_does_not_produce_fabricated_answers` | Missing-data queries explicitly report unavailable evidence — **PASSED** |
| 11 | `test_11_video_processing_and_alert_update_api` | `/api/video/process` + `PATCH /api/alerts/{id}` workflow passes — **PASSED** |
| 12 | `test_12_agent_tool_dispatch_and_audit_log` | Chat dispatch action updates drone zone and creates `audit_logs` row — **PASSED** |
| 13 | `test_13_semantic_search_and_reid_profiles` | Visual Re-ID deduplicates repeat entity (`visit_count=2`) & TF-IDF search matches — **PASSED** |
| 14 | `test_14_custom_polygon_geofence_and_low_battery_handoff` | Custom polygon geofence alert fires & standby drone auto-promotes — **PASSED** |
| 15 | `test_15_schedules_and_webhook_dry_run_api` | Patrol schedule create/run + webhook dry-run succeed — **PASSED** |
| 16 | `test_16_supabase_status_and_sync_endpoint` | `/api/supabase/status` and `/api/supabase/sync` return structured status — **PASSED** |

- **Edge Cases & Failure Handling**: Verified deterministic LLM fallback when API keys are omitted, OpenCV contour fallback if YOLO weights fail, SPA fallback returning `404` for unknown `/api/*` paths, and sequential Supabase Realtime channel IDs avoiding `subscribe()` callback collisions.
- **Frontend Verification**: `npm run build` (`tsc -b && vite build`) succeeded with 0 errors (`2077` modules, `791.28 kB` bundle), and headless Chrome DOM checks confirmed zero JS console errors across `/` and `/settings`.

---

## 18. Sample Demonstration
Using the **Apex Industrial Warehouse** demonstration dataset (`data/sample_events/warehouse_scenario.json`, `is_simulated: true`):
- **Video Frames & Detections**:
  - `demo-night-gate/frame_0001.jpg` (`23:58:00 UTC`, `Main Gate`) → `person` (`TRK-PER-003`, `conf 0.89`)
  - `demo-night-gate/frame_0002.jpg` (`00:01:00 UTC`, `Main Gate`) → `person` (`TRK-PER-003`, `conf 0.91`, stationary `180s`)
  - `demo-night-gate/frame_0003.jpg` (`00:03:00 UTC`, `Main Gate`) → `person` (`TRK-PER-003`, `conf 0.93`, dwell `300s`)
  - `demo-day-patrol/frame_0001.jpg..0004.jpg` (`12:00`–`12:10 UTC`) → `truck` (`TRK-TRK-001`, `blue`) entering `Main Gate`, `2 people` (`TRK-PER-001`, `TRK-PER-002`), truck moving to `Loading Zone`, then exiting via `Main Gate`.
- **Linked Telemetry**: Altitudes `30.6m`–`37.4m`, battery `86.5%`–`94.0%`, GPS `(37.7677..37.7692, -122.3906..-122.3880)`.
- **Generated Security Alerts**:
  - `CRITICAL` (`rule_loitering`): *"Possible Loitering Detected near Main Gate"* (`TRK-PER-003`, frames `[3, 4]`)
  - `HIGH` (`rule_unusual_hours`): *"After-Hours Activity at Main Gate"* (`23:58` inside `22:00–05:00`)
  - `MEDIUM` (`rule_repeated_vehicle`): *"Repeated Vehicle Tracking: TRK-TRK-001"* (3 frames across `Main Gate` & `Loading Zone`)
- **Sample AI Assistant Output**: Query *"Was anyone near the main gate at midnight?"* returns the 3 timestamped events with linked telemetry (`alt 36.2m–37.4m`, `battery 88%–89%`), `time_window_query` trace, and clickable frame links (`/api/frames/3/image`–`5`).

---

## 19. Screenshots and Demo

- **Local Console**: `http://localhost:5173/` · **Swagger API Docs**: `http://127.0.0.1:8001/docs`
- **GitHub Repository**: https://github.com/Master66999/DroneGuard
- **Render Blueprint**: [render.yaml](file:///c:/Users/lawan/Downloads/drone/render.yaml) *(public deployment URL depends on active Render service completion)*

### Application Screenshots (Captured Live at `1440×900`)

#### Overview Dashboard (`/`)
![Overview Dashboard](screenshots/overview.png)

#### Live Monitoring Feed (`/live`)
![Live Monitoring](screenshots/live_monitoring.png)

#### Video Intelligence Lab (`/videos`)
![Video Intelligence](screenshots/video_intelligence.png)

#### Security Alerts Triage (`/alerts`)
![Security Alerts](screenshots/security_alerts.png)

#### AI Security Analyst (`/agent`)
![AI Security Analyst](screenshots/ai_analyst.png)

#### Settings & Supabase Cloud Sync (`/settings`)
![Settings & Supabase Cloud](screenshots/settings.png)

---

## 20. Performance and Scalability
- **Frame Processing Efficiency**: Configurable temporal stride (`interval_sec`) avoids redundant inference on near-duplicate frames, while storing JPEGs separately from indexed SQL metadata keeps query footprints small.
- **Database Indexing & Concurrent Cloud Status**: Composite SQL indexes support rapid time-range and object filtering; `/api/supabase/status` queries all 12 Postgres tables in parallel via `ThreadPoolExecutor` (`~3.6s` total round-trip).
- **Asynchronous Execution**: FastAPI WebSockets (`MonitoringManager`) and multipart MJPEG generators stream updates concurrently without blocking REST handlers.
- **Scaling to Multi-Drone Production**: Because `Telemetry`, `Event`, and `Drone` models scope by `drone_id`, production scaling can offload CV inference to Celery/Redis GPU workers, move JPEGs to S3/Supabase Storage signed URLs, and switch `DATABASE_URL` directly to Supabase Postgres + `pgvector`.

---

## 21. Limitations
- **Simulated Patrols**: Telemetry and demonstration scenarios rely on synthetic simulator coordinates unless connected to an external RTSP/HTTP camera or webcam.
- **Hybrid SQLite / Supabase Sync Model**: FastAPI currently writes locally to SQLite (`data/droneguard.db`) and pushes snapshots to Supabase Postgres on sync (`POST /api/supabase/sync`, requiring `SUPABASE_SERVICE_ROLE_KEY` or an authenticated Supabase operator JWT).
- **CPU Centroid-IOU Tracker**: `CentroidIOUTracker` runs quickly on CPUs without GPU overhead, but does not survive prolonged heavy occlusions like deep appearance trackers (ByteTrack/DeepSORT).
- **Heuristic Visual Re-ID**: Cross-session matching uses HSV color histograms and bounding-box geometry rather than deep Re-ID neural embeddings or ANPR license-plate OCR.
- **Render Instance Memory**: Bundling PyTorch + Ultralytics (`ultralytics>=8.3.0`) requires at least a 2 GB RAM instance on Linux cloud hosts if full GPU/CUDA PyTorch wheels are installed.

---

## 22. Future Enhancements
- **Multi-Drone Autonomous Coordination**: Simultaneous multi-feed WebSockets, collision-free zone partitioning, and automated perimeter coverage handoffs.
- **Hardware Telemetry Integration**: Native MAVLink / PX4 and DJI Cloud API adapters replacing simulated patrol paths.
- **Advanced Activity Recognition**: Pose-estimation and temporal trajectory classifiers for perimeter climbing, tailgating, and unattended baggage.
- **Fixed + Aerial Camera Fusion**: Correlating fixed gate PTZ feeds with overhead drone detections under unified global GPS coordinates.
- **Upgraded Neural Tracking & ANPR**: ByteTrack occlusion recovery plus OCR license-plate indexing.
- **Mobile Operator Alerts**: Push notifications (FCM/WebPush) and one-tap mobile alert triage.
- **Unified Postgres + `pgvector` Backend**: Full cutover to Supabase Postgres with vector similarity indexes for multi-month semantic video search.

---

## 23. AI Tools and Development Process
- **AI-Assisted Engineering Workflow**: Built iteratively with agentic coding workflows to design modular FastAPI packages, React TypeScript interfaces, Leaflet mapping, YOLOv8/OpenCV pipelines, automated pytest verification, and Supabase migrations.
- **Customizations & Refinements**:
  - Replaced generic light/card-heavy templates with a bespoke dark Obsidian/Copper tactical aesthetic.
  - Streamlined top-bar navigation from 9 tabs down to 5 core operational views (`Overview`, `Live Feed`, `Vision Lab`, `Incidents`, `AI Analyst`) plus a Settings gear icon, and simplified Overview by removing 4 redundant viewport sub-tabs.
  - Tuned live camera detection to capture all 80 COCO classes (`detect_all_classes=True`) for small carried objects alongside persons and vehicles.
- **Debugging Highlights**:
  - Resolved a React runtime crash caused by reusing a static Supabase Realtime channel name across mounted components (`droneguard-live-ops-${++channelSeq}`).
  - Eliminated >15s HTTP read timeouts in `/api/supabase/status` by parallelizing PostgREST count checks via `ThreadPoolExecutor`.
  - Fixed Render deployment startup errors (`ModuleNotFoundError: No module named 'sklearn'`), switched to `opencv-python-headless`, and added FastAPI SPA serving for `frontend/dist`.
- **Technical Decisions**: Enforced deterministic rule-based alerting instead of probabilistic LLM alert generation so security incidents remain explainable, reproducible, and auditable.

---

## 24. Project Results
DroneGuard AI satisfies every functional objective of the problem statement with verified execution evidence:
- **Real Perception & Tracking**: Processes `.mp4` videos and live camera feeds through YOLOv8n + OpenCV + `CentroidIOUTracker`, storing detections, bounding boxes, and Re-ID signatures.
- **Unified Telemetry & Rule Reasoning**: Correlates frame timestamps to telemetry and enforces 6 deterministic alert rules without false/random alerts.
- **Evidence-Grounded AI Analyst**: Answers natural-language operational questions over historical data with clickable frame references while refusing to hallucinate missing events.
- **Verified Delivery**: Achieved **16/16 passing pytest tests**, **0 errors on production TypeScript/Vite build**, live **Supabase Postgres/Auth/Realtime** integration, **0 JS console errors** across captured screens, and live repository deployment readiness (`Master66999/DroneGuard`).

---

## 25. Author and Acknowledgements
- **Project Author**: **Atharva Lawange** (`Master6699` · `lawangeatharva8@gmail.com`)
- **Repository**: https://github.com/Master66999/DroneGuard
- **Acknowledgements**: Built upon open-source ecosystems including **FastAPI**, **SQLAlchemy**, **Ultralytics YOLOv8**, **OpenCV**, **scikit-learn**, **React**, **Vite**, **Tailwind CSS**, **Lucide Icons**, **Leaflet & OpenStreetMap contributors**, and **Supabase**.
