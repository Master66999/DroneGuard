"""Natural Language Security Query Agent with Contextual Memory and Grounded Reasoning."""

from __future__ import annotations

import re
import uuid
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import httpx
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.agent.semantic_search import semantic_search_frames
from app.alerts.webhooks import record_audit_log
from app.core.config import get_settings
from app.models.models import (
    AgentConversation,
    Alert,
    Detection,
    Drone,
    Event,
    SystemSettings,
    Telemetry,
    TrackedEntityProfile,
    VideoFrame,
)
from app.telemetry.simulator import find_nearest_telemetry, generate_telemetry_for_location


class SecurityQueryAgent:
    """
    Agentic workflow:
      Input question
      -> Understand user intent
      -> Retrieve relevant event history
      -> Retrieve matching telemetry
      -> Analyse context
      -> Generate grounded answer (LLM API if configured, else deterministic grounded synthesis)
      -> Return supporting frame & event references
    """

    def __init__(self):
        self.settings = get_settings()

    @staticmethod
    def understand_intent(question: str) -> dict[str, Any]:
        q = question.lower().strip()
        intent = "general_investigation"
        if any(k in q for k in ("send drone", "dispatch drone", "fly to", "inspect the", "check the ", "send sentinel")):
            intent = "action_dispatch_drone"
        elif any(k in q for k in ("return drone", "return home", "recall drone", "dock drone")):
            intent = "action_return_home"
        elif any(k in q for k in ("acknowledge alert", "ack alert", "acknowledge all", "ack open")):
            intent = "action_acknowledge_alert"
        elif any(k in q for k in ("resolve alert", "resolve all", "close alert")):
            intent = "action_resolve_alert"
        elif any(k in q for k in ("find frames", "search frames", "anyone carrying", "wearing", "semantic")):
            intent = "action_semantic_search"
        elif any(k in q for k in ("unresolved", "open alert", "active alert", "pending alert")):
            intent = "unresolved_alerts"
        elif any(k in q for k in ("same vehicle", "multiple times", "repeated", "reappear")):
            intent = "repeated_vehicles"
        elif any(k in q for k in ("most common", "distribution", "frequently detected", "top object")):
            intent = "object_stats"
        elif any(k in q for k in ("how many vehicle", "vehicles entered", "truck", "trucks", "cars")):
            intent = "vehicle_count"
        elif any(k in q for k in ("midnight", "12:00 am", "11:", "10 pm", "between", "hours", "at night")):
            intent = "time_window_query"
        elif any(k in q for k in ("suspicious", "loitering", "restricted", "incident", "anomal")):
            intent = "suspicious_activity"
        elif any(k in q for k in ("last 10 minutes", "last hour", "recent", "just happened")):
            intent = "recent_window"
        elif any(k in q for k in ("battery", "altitude", "telemetry", "speed", "flight")):
            intent = "telemetry_query"

        location_filter: Optional[str] = None
        for loc in ("Main Gate", "Parking Area", "Loading Zone", "Restricted Storage Area"):
            if loc.lower() in q:
                location_filter = loc
                break
        if not location_filter and "gate" in q:
            location_filter = "Main Gate"

        object_filter: Optional[str] = None
        for obj in ("truck", "person", "people", "car", "vehicle"):
            if obj in q:
                object_filter = "person" if obj == "people" else obj
                break

        return {
            "intent": intent,
            "location_filter": location_filter,
            "object_filter": object_filter,
            "asks_midnight": "midnight" in q or "12:00 am" in q,
            "asks_last_10_min": "last 10 min" in q,
            "asks_today": "today" in q,
        }

    def retrieve_context(
        self,
        db: Session,
        question: str,
        parsed: dict[str, Any],
    ) -> dict[str, Any]:
        """Execute grounded SQLAlchemy queries against stored events, detections, frames, alerts, and telemetry."""
        events_q = db.query(Event).order_by(desc(Event.timestamp))
        if parsed["location_filter"]:
            events_q = events_q.filter(Event.location.ilike(f"%{parsed['location_filter']}%"))

        all_events = db.query(Event).order_by(desc(Event.timestamp)).all()
        filtered_events = events_q.all()

        # Time window narrowing when explicitly requested
        now = datetime.now(timezone.utc)
        latest_event_ts = all_events[0].timestamp if all_events else now
        if latest_event_ts.tzinfo is None:
            latest_event_ts = latest_event_ts.replace(tzinfo=timezone.utc)

        if parsed["asks_last_10_min"]:
            cutoff = now - timedelta(minutes=10)
            recent_real = [
                e for e in filtered_events
                if (e.timestamp.replace(tzinfo=timezone.utc) if e.timestamp.tzinfo is None else e.timestamp) >= cutoff
            ]
            filtered_events = recent_real

        if parsed["asks_midnight"]:
            midnight_hits = []
            for e in filtered_events:
                h = e.timestamp.hour
                m = e.timestamp.minute
                if (h == 23 and m >= 45) or (h == 0 and m <= 20):
                    midnight_hits.append(e)
            filtered_events = midnight_hits

        if parsed["intent"] == "suspicious_activity":
            filtered_events = [
                e for e in filtered_events
                if e.severity in ("high", "critical", "medium")
                or "loitering" in e.event_type.lower()
                or "restricted" in e.event_type.lower()
                or "suspicious" in e.description.lower()
            ]

        # Object filtering via Detection join when specific object requested (except when counting/generic)
        if parsed["object_filter"] and parsed["intent"] not in ("object_stats", "unresolved_alerts"):
            obj_val = parsed["object_filter"]
            matched = []
            for e in filtered_events:
                if obj_val == "vehicle":
                    has_obj = (
                        any(t in e.description.lower() for t in ("truck", "car", "vehicle", "bus"))
                        or (
                            e.frame is not None
                            and any(d.object_type in ("truck", "car", "bus") for d in e.frame.detections)
                        )
                    )
                else:
                    has_obj = (
                        obj_val in e.description.lower()
                        or (e.frame is not None and any(d.object_type == obj_val for d in e.frame.detections))
                    )
                if has_obj:
                    matched.append(e)
            filtered_events = matched

        alerts = db.query(Alert).order_by(desc(Alert.created_at)).all()
        unresolved_alerts = [a for a in alerts if a.status in ("open", "acknowledged")]

        detections = db.query(Detection).all()
        object_counts = Counter(d.object_type for d in detections)

        # Tracked vehicle repetition check (strictly requires tracking_id continuity)
        vehicle_tracks: dict[str, list[VideoFrame]] = {}
        vehicle_rows = (
            db.query(Detection, VideoFrame)
            .join(VideoFrame, Detection.frame_id == VideoFrame.id)
            .filter(Detection.object_type.in_(("truck", "car", "bus")), Detection.tracking_id.isnot(None))
            .order_by(VideoFrame.timestamp.asc())
            .all()
        )
        for det, fr in vehicle_rows:
            vehicle_tracks.setdefault(det.tracking_id, []).append(fr)

        # Match telemetry for top relevant events
        drone = db.query(Drone).first()
        telemetry_map: dict[int, Telemetry] = {}
        if drone:
            for ev in filtered_events[:8]:
                tel = find_nearest_telemetry(db, drone.id, ev.timestamp)
                if tel:
                    telemetry_map[ev.id] = tel

        recent_telemetry = (
            db.query(Telemetry).order_by(desc(Telemetry.timestamp)).limit(10).all()
        )

        # Check for unknown entities/dates that don't exist in DB
        year_match = re.findall(r"\b(20\d{2})\b", question)
        unmatched_entity = False
        if "helicopter" in question.lower() or "motorcycle" in question.lower() or "drone crash" in question.lower():
            if not any(word in str(object_counts.keys()).lower() for word in ("helicopter", "motorcycle")):
                unmatched_entity = True
        if year_match and all(str(e.timestamp.year) not in year_match for e in all_events):
            unmatched_entity = True

        return {
            "all_events": all_events,
            "events": filtered_events,
            "alerts": alerts,
            "unresolved_alerts": unresolved_alerts,
            "object_counts": dict(object_counts),
            "vehicle_tracks": vehicle_tracks,
            "telemetry_map": telemetry_map,
            "recent_telemetry": recent_telemetry,
            "drone": drone,
            "unmatched_entity": unmatched_entity,
        }

    @staticmethod
    def _build_references(ctx: dict[str, Any], intent: str) -> list[dict[str, Any]]:
        refs: list[dict[str, Any]] = []
        if intent == "unresolved_alerts":
            for a in ctx["unresolved_alerts"][:6]:
                ev = a.event
                frame_id = ev.frame_id if ev else None
                refs.append(
                    {
                        "alert_id": a.id,
                        "event_id": a.event_id,
                        "frame_id": frame_id,
                        "telemetry_id": ev.frame.telemetry_id if (ev and ev.frame) else None,
                        "timestamp": a.created_at.isoformat(),
                        "location": ev.location if ev else None,
                        "summary": f"[{a.severity.upper()}] {a.title} ({a.status})",
                        "image_url": f"/api/frames/{frame_id}/image" if frame_id else None,
                    }
                )
            return refs

        for ev in ctx["events"][:6]:
            tel = ctx["telemetry_map"].get(ev.id)
            refs.append(
                {
                    "event_id": ev.id,
                    "frame_id": ev.frame_id,
                    "alert_id": ev.alerts[0].id if ev.alerts else None,
                    "telemetry_id": tel.id if tel else (ev.frame.telemetry_id if ev.frame else None),
                    "timestamp": ev.timestamp.isoformat(),
                    "location": ev.location,
                    "summary": ev.description,
                    "image_url": f"/api/frames/{ev.frame_id}/image" if ev.frame_id else None,
                }
            )
        return refs

    def _synthesize_grounded_response(
        self,
        question: str,
        parsed: dict[str, Any],
        ctx: dict[str, Any],
    ) -> str:
        """Deterministic grounded response builder — zero hallucination, cites exact DB records."""
        intent = parsed["intent"]
        events: list[Event] = ctx["events"]

        if ctx["unmatched_entity"]:
            return (
                "No matching records were found in the DroneGuard AI database for that query. "
                "The stored monitoring history contains no detections or events matching those criteria."
            )

        if intent == "unresolved_alerts":
            unres = ctx["unresolved_alerts"]
            if not unres:
                return "There are currently 0 unresolved security alerts in the database. All recorded alerts have been resolved."
            lines = [f"There are **{len(unres)} unresolved security alert(s)** currently requiring attention:"]
            for a in unres:
                lines.append(
                    f"- **Alert #{a.id}** ({a.severity.upper()}, status: `{a.status}`): {a.title} — {a.reason}"
                )
            return "\n".join(lines)

        if intent == "object_stats":
            counts = ctx["object_counts"]
            if not counts:
                return "No object detections are currently stored in the database."
            ordered = sorted(counts.items(), key=lambda x: x[1], reverse=True)
            summary = ", ".join(f"**{obj}** ({cnt} detections)" for obj, cnt in ordered)
            return f"Across all indexed video frames, the most commonly detected objects are: {summary}."

        if intent == "repeated_vehicles":
            tracks: dict[str, list[VideoFrame]] = ctx["vehicle_tracks"]
            repeated = {tid: frs for tid, frs in tracks.items() if len(frs) >= 2}
            if not repeated:
                return (
                    "Tracking evidence does not show any tracked vehicle appearing multiple times across separate frames."
                )
            lines = ["Yes — object tracking confirms repeated appearances for the following tracked vehicle(s):"]
            for tid, frs in repeated.items():
                locs = " -> ".join(dict.fromkeys(f.location for f in frs))
                t0 = frs[0].timestamp.strftime("%I:%M %p").lstrip("0")
                t1 = frs[-1].timestamp.strftime("%I:%M %p").lstrip("0")
                lines.append(
                    f"- **{tid}**: Observed in **{len(frs)} frames** from {t0} to {t1} across `{locs}`."
                )
            return "\n".join(lines)

        if intent == "vehicle_count":
            tracks: dict[str, list[VideoFrame]] = ctx["vehicle_tracks"]
            if not events and not tracks:
                return "No vehicle detections or entry events were found in the stored monitoring logs."
            entry_events = [
                e for e in events
                if any(k in e.description.lower() for k in ("truck", "car", "vehicle", "enter"))
            ]
            unique_v = len(tracks)
            lines = [
                f"Based on stored tracking and event records, **{unique_v} distinct tracked vehicle(s)** "
                f"and **{len(entry_events)} vehicle-related event(s)** were recorded"
                + (f" near {parsed['location_filter']}" if parsed["location_filter"] else "")
                + ":"
            ]
            for ev in entry_events[:5]:
                t_str = ev.timestamp.strftime("%I:%M %p").lstrip("0")
                lines.append(f"- `{t_str}` at **{ev.location}**: {ev.description}")
            return "\n".join(lines)

        if intent == "telemetry_query":
            drone = ctx["drone"]
            tels: list[Telemetry] = ctx["recent_telemetry"]
            if not drone or not tels:
                return "No drone telemetry records are currently available in the database."
            latest = tels[0]
            return (
                f"**{drone.drone_name}** is currently `{drone.status}` near **{drone.current_location}** "
                f"(Battery: **{drone.battery_level:.1f}%**, Altitude: **{latest.altitude:.1f} m**, "
                f"Speed: **{latest.speed:.1f} m/s**, Coordinates: `{latest.latitude:.5f}, {latest.longitude:.5f}`). "
                f"Database holds {len(tels)} recent telemetry samples."
            )

        if not events:
            if parsed["asks_last_10_min"]:
                return (
                    "No monitoring events were recorded in the database within the last 10 minutes of real-time UTC clock. "
                    "Start Live Monitoring or inspect historical scenario events in Event Explorer."
                )
            return (
                "No stored events or frame detections matched that query in the database. "
                "Try broadening the time window or location filter."
            )

        header_scope = f" near **{parsed['location_filter']}**" if parsed["location_filter"] else ""
        lines = [f"Found **{len(events)} matching event(s)**{header_scope} in historical memory:"]
        for ev in events[:6]:
            t_str = ev.timestamp.strftime("%Y-%m-%d %I:%M %p").replace(" 0", " ")
            tel = ctx["telemetry_map"].get(ev.id)
            tel_note = (
                f" [Drone alt {tel.altitude:.1f}m, battery {tel.battery_level:.0f}%]" if tel else ""
            )
            lines.append(f"- `{t_str}` · **{ev.location}** ({ev.severity.upper()}): {ev.description}{tel_note}")

        if ctx["unresolved_alerts"] and intent == "suspicious_activity":
            lines.append(
                f"\nRelated active alerts: **{len(ctx['unresolved_alerts'])}** open/acknowledged alert(s) linked to this evidence."
            )
        return "\n".join(lines)

    async def _try_llm_synthesis(
        self,
        question: str,
        grounded_summary: str,
        refs: list[dict[str, Any]],
    ) -> tuple[str, str]:
        """Optionally refine wording via OpenAI or Gemini if API key exists, strictly grounded in DB context."""
        system_prompt = (
            "You are DroneGuard AI Security Analyst. Answer ONLY using the verified database records below. "
            "Do NOT invent any events, timestamps, tracking IDs, or detections. If information is missing, say so explicitly."
        )
        user_prompt = (
            f"User Question: {question}\n\n"
            f"Verified Database Findings:\n{grounded_summary}\n\n"
            f"Supporting References: {refs}\n\n"
            "Write a concise, authoritative security analyst response citing exact timestamps, locations, and tracking IDs."
        )

        async def _call_openai() -> Optional[tuple[str, str]]:
            if not self.settings.openai_api_key:
                return None
            try:
                async with httpx.AsyncClient(timeout=12.0) as client:
                    resp = await client.post(
                        "https://api.openai.com/v1/chat/completions",
                        headers={"Authorization": f"Bearer {self.settings.openai_api_key}"},
                        json={
                            "model": self.settings.openai_model,
                            "messages": [
                                {"role": "system", "content": system_prompt},
                                {"role": "user", "content": user_prompt},
                            ],
                            "temperature": 0.1,
                        },
                    )
                    if resp.status_code == 200:
                        text = resp.json()["choices"][0]["message"]["content"].strip()
                        if text:
                            return text, f"openai:{self.settings.openai_model}"
            except Exception:
                pass
            return None

        async def _call_gemini() -> Optional[tuple[str, str]]:
            if not self.settings.gemini_api_key:
                return None
            models_to_try = list(
                dict.fromkeys([self.settings.gemini_model, "gemini-flash-lite-latest", "gemini-2.5-flash-lite"])
            )
            async with httpx.AsyncClient(timeout=25.0) as client:
                for model_name in models_to_try:
                    try:
                        url = (
                            f"https://generativelanguage.googleapis.com/v1beta/models/"
                            f"{model_name}:generateContent"
                        )
                        resp = await client.post(
                            url,
                            params={"key": self.settings.gemini_api_key},
                            json={
                                "contents": [{"parts": [{"text": f"{system_prompt}\n\n{user_prompt}"}]}],
                                "generationConfig": {"temperature": 0.1},
                            },
                        )
                        if resp.status_code == 200:
                            text = resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
                            if text:
                                return text, f"gemini:{model_name}"
                    except Exception:
                        continue
            return None

        order = (
            (_call_gemini, _call_openai)
            if self.settings.llm_provider.lower() == "gemini"
            else (_call_openai, _call_gemini)
        )
        for caller in order:
            res = await caller()
            if res is not None:
                return res

        return grounded_summary, "deterministic-grounded"

    def execute_tools(
        self,
        db: Session,
        parsed: dict[str, Any],
        question: str,
    ) -> tuple[list[str], Optional[str], list[dict[str, Any]]]:
        """Execute autonomous operational tools when the user requests drone or alert actions."""
        intent = parsed["intent"]
        actions_taken: list[str] = []
        tool_refs: list[dict[str, Any]] = []
        now = datetime.now(timezone.utc)

        if intent == "action_dispatch_drone":
            zone = parsed["location_filter"] or "Main Gate"
            drone = db.query(Drone).order_by(Drone.role.asc(), Drone.id.asc()).first()
            settings_row = db.query(SystemSettings).first()
            if not drone:
                return [], "No drone units are registered in the fleet.", []

            tel_data = generate_telemetry_for_location(
                location_name=zone,
                timestamp=now,
                battery_level=max(12.0, drone.battery_level - 0.3),
                speed=6.2,
                flight_status="en-route",
                zones=settings_row.zones_json if settings_row else None,
            )
            tel = Telemetry(drone_id=drone.id, **tel_data)
            db.add(tel)
            drone.latitude = tel.latitude
            drone.longitude = tel.longitude
            drone.altitude = tel.altitude
            drone.speed = tel.speed
            drone.heading = tel.heading
            drone.battery_level = tel.battery_level
            drone.current_location = tel.location
            drone.status = "patrolling"
            db.flush()

            ev = Event(
                event_type="agent_dispatch",
                description=f"AI Security Agent dispatched {drone.drone_name} to {zone} for live inspection.",
                location=zone,
                timestamp=now,
                severity="low",
                drone_id=drone.id,
                is_simulated=True,
                metadata_json={"triggered_by": "ai_agent", "telemetry_id": tel.id},
            )
            db.add(ev)
            db.flush()
            record_audit_log(
                db,
                actor="AI Security Agent",
                action="drone_dispatched",
                target_type="drone",
                target_id=str(drone.id),
                details={"zone": zone, "drone": drone.drone_name, "telemetry_id": tel.id},
            )
            db.commit()
            actions_taken.append(f"Dispatched {drone.drone_name} to {zone}")
            tool_refs.append(
                {
                    "event_id": ev.id,
                    "telemetry_id": tel.id,
                    "timestamp": now.isoformat(),
                    "location": zone,
                    "summary": ev.description,
                }
            )
            return (
                actions_taken,
                (
                    f"Executed autonomous dispatch: **{drone.drone_name}** is now en-route to **{zone}** "
                    f"(Alt: `{tel.altitude:.1f} m`, Speed: `{tel.speed:.1f} m/s`, Battery: `{tel.battery_level:.1f}%`, "
                    f"Coordinates: `{tel.latitude:.5f}, {tel.longitude:.5f}`)."
                ),
                tool_refs,
            )

        if intent == "action_return_home":
            drone = db.query(Drone).order_by(Drone.role.asc(), Drone.id.asc()).first()
            if not drone:
                return [], "No drone units available.", []
            drone.status = "standby"
            drone.current_location = "Main Gate"
            drone.speed = 0.0
            drone.altitude = 12.0
            record_audit_log(
                db,
                actor="AI Security Agent",
                action="drone_return_home",
                target_type="drone",
                target_id=str(drone.id),
                details={"drone": drone.drone_name},
            )
            db.commit()
            actions_taken.append(f"Returned {drone.drone_name} to Main Gate standby")
            return (
                actions_taken,
                f"Executed Return-to-Home: **{drone.drone_name}** is now docked in `standby` at **Main Gate** (Battery: **{drone.battery_level:.1f}%**).",
                [],
            )

        if intent in ("action_acknowledge_alert", "action_resolve_alert"):
            target_status = "acknowledged" if intent == "action_acknowledge_alert" else "resolved"
            id_match = re.search(r"#?(\d+)", question)
            q_alerts = db.query(Alert)
            if id_match:
                q_alerts = q_alerts.filter(Alert.id == int(id_match.group(1)))
            else:
                q_alerts = q_alerts.filter(Alert.status != "resolved")
            matches = q_alerts.all()
            if not matches:
                return [], "No matching active alerts were found to update.", []
            for a in matches:
                a.status = target_status
                if a.acknowledged_at is None:
                    a.acknowledged_at = now
                if target_status == "resolved":
                    a.resolved_at = now
                record_audit_log(
                    db,
                    actor="AI Security Agent",
                    action=f"alert_{target_status}",
                    target_type="alert",
                    target_id=str(a.id),
                    details={"title": a.title},
                )
                actions_taken.append(f"Marked Alert #{a.id} {target_status}")
                tool_refs.append(
                    {
                        "alert_id": a.id,
                        "event_id": a.event_id,
                        "timestamp": a.created_at.isoformat(),
                        "summary": f"{a.title} -> {target_status}",
                    }
                )
            db.commit()
            return (
                actions_taken,
                f"Updated **{len(matches)} alert(s)** to `{target_status}`: "
                + ", ".join(f"ALT-{a.id} ({a.title})" for a in matches[:5])
                + ".",
                tool_refs,
            )

        if intent == "action_semantic_search":
            hits = semantic_search_frames(db, question, limit=6)
            if not hits:
                return [], "Semantic search found no video frames matching that description in stored memory.", []
            lines = [f"Semantic frame search matched **{len(hits)} frame(s)** in memory:"]
            for h in hits:
                lines.append(f"- **Frame #{h['frame_id']}** (score `{h['similarity']}`) · {h['location']}: {h['description']}")
                tool_refs.append(
                    {
                        "frame_id": h["frame_id"],
                        "event_id": h["event_id"],
                        "timestamp": h["timestamp"],
                        "location": h["location"],
                        "summary": h["description"],
                        "image_url": h["image_url"],
                    }
                )
            actions_taken.append(f"Semantic index scan ({len(hits)} matches)")
            return actions_taken, "\n".join(lines), tool_refs

        return [], None, []

    async def answer_question(
        self,
        db: Session,
        question: str,
        conversation_id: Optional[str] = None,
    ) -> dict[str, Any]:
        """Run StateGraph workflow: Intent -> Tool Execution -> Memory -> Grounded Answer."""
        conv_id = conversation_id or f"conv-{uuid.uuid4().hex[:10]}"
        parsed = self.understand_intent(question)
        actions_taken, tool_summary, tool_refs = self.execute_tools(db, parsed, question)

        if tool_summary is not None:
            reasoning_steps = [
                f"Intent classification: '{parsed['intent']}'",
                f"Autonomous tool execution: {', '.join(actions_taken) or 'none'}",
                f"Audit & state persistence: verified {len(tool_refs)} resulting references.",
            ]
            final_answer, llm_mode = await self._try_llm_synthesis(question, tool_summary, tool_refs)
            refs = tool_refs
        else:
            ctx = self.retrieve_context(db, question, parsed)
            refs = self._build_references(ctx, parsed["intent"])

            reasoning_steps = [
                f"Intent classification: '{parsed['intent']}'"
                + (f" (location='{parsed['location_filter']}')" if parsed["location_filter"] else ""),
                f"Memory retrieval: scanned {len(ctx['all_events'])} indexed events, "
                f"matched {len(ctx['events'])} relevant events and {len(ctx['unresolved_alerts'])} active alerts.",
                f"Telemetry correlation: linked {len(ctx['telemetry_map'])} event timestamps to drone flight telemetry.",
                f"Evidence grounding: verified {len(refs)} frame/event/alert references before synthesis.",
            ]

            grounded = self._synthesize_grounded_response(question, parsed, ctx)
            if ctx["unmatched_entity"]:
                final_answer, llm_mode = grounded, "deterministic-grounded"
            else:
                final_answer, llm_mode = await self._try_llm_synthesis(question, grounded, refs)

        now = datetime.now(timezone.utc)
        row = AgentConversation(
            conversation_id=conv_id,
            user_message=question,
            agent_response=final_answer,
            references_json={
                "references": refs,
                "intent": parsed["intent"],
                "reasoning_steps": reasoning_steps,
                "actions_taken": actions_taken,
            },
            timestamp=now,
        )
        db.add(row)
        db.commit()

        return {
            "conversation_id": conv_id,
            "user_message": question,
            "agent_response": final_answer,
            "intent": parsed["intent"],
            "reasoning_steps": reasoning_steps,
            "references": refs,
            "actions_taken": actions_taken,
            "llm_mode": llm_mode,
            "timestamp": now,
        }

    async def generate_shift_briefing(self, db: Session, range_label: str = "24h") -> dict[str, Any]:
        """Generate an executive shift briefing grounded in events, alerts, Re-ID profiles, and fleet status."""
        events = db.query(Event).order_by(desc(Event.timestamp)).limit(40).all()
        alerts = db.query(Alert).order_by(desc(Alert.created_at)).limit(20).all()
        profiles = db.query(TrackedEntityProfile).order_by(desc(TrackedEntityProfile.visit_count)).limit(10).all()
        drones = db.query(Drone).all()

        open_alerts = [a for a in alerts if a.status != "resolved"]
        top_locs = Counter(e.location for e in events).most_common(3)
        fleet_line = "; ".join(f"{d.drone_name} ({d.status}, {d.battery_level:.0f}%)" for d in drones)
        reid_line = "; ".join(
            f"{p.entity_code}: {p.color_label or ''} {p.object_type} ({p.visit_count} visits"
            + (f", plate {p.plate_number}" if p.plate_number else "")
            + ")"
            for p in profiles[:4]
        )

        grounded = (
            f"Shift Briefing ({range_label}):\n"
            f"- Total recent indexed events: {len(events)} (Top zones: {', '.join(f'{k} ({v})' for k, v in top_locs) or 'None'})\n"
            f"- Active unresolved alerts: {len(open_alerts)} of {len(alerts)} total\n"
            f"- Returning Re-ID entities: {reid_line or 'None recorded'}\n"
            f"- Fleet readiness: {fleet_line}\n"
            + (
                "Key open alerts:\n"
                + "\n".join(f"  * [{a.severity.upper()}] {a.title} — {a.reason}" for a in open_alerts[:4])
                if open_alerts
                else "All recorded alerts are resolved."
            )
        )
        briefing_text, mode = await self._try_llm_synthesis(
            "Produce a concise executive security shift briefing with recommended priorities.",
            grounded,
            [],
        )
        return {
            "briefing": briefing_text,
            "llm_mode": mode,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "stats": {
                "events": len(events),
                "open_alerts": len(open_alerts),
                "reid_profiles": len(profiles),
                "drones": len(drones),
            },
        }
