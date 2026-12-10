"""Alert Webhook Dispatcher (Slack / Discord / Custom JSON) and Audit Logger."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from sqlalchemy.orm import Session

from app.models.models import Alert, AuditLog, SystemSettings


def record_audit_log(
    db: Session,
    actor: str,
    action: str,
    target_type: str,
    target_id: Optional[str] = None,
    details: Optional[dict[str, Any]] = None,
) -> AuditLog:
    """Persist an immutable operator, rule-engine, or AI-agent audit log entry."""
    entry = AuditLog(
        actor=actor,
        action=action,
        target_type=target_type,
        target_id=str(target_id) if target_id is not None else None,
        details_json=details or {},
        timestamp=datetime.now(timezone.utc),
    )
    db.add(entry)
    db.flush()
    return entry


async def send_webhook_payload(url: str, payload: dict[str, Any]) -> tuple[bool, str]:
    """Send a JSON webhook notification safely without raising on network errors."""
    if not url or not url.startswith(("http://", "https://")):
        return False, "Invalid webhook URL"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(url, json=payload)
            return 200 <= resp.status_code < 300, f"HTTP {resp.status_code}"
    except Exception as exc:
        return False, str(exc)


async def dispatch_alert_webhooks(
    db: Session,
    alert: Alert,
    settings_row: SystemSettings,
) -> list[dict[str, Any]]:
    """Send configured Slack/Discord/custom webhooks for qualifying alert severities."""
    cfg = settings_row.webhooks_json or {}
    if not cfg.get("enabled"):
        return []
    allowed = [s.lower() for s in cfg.get("notify_on_severities", ["critical", "high"])]
    if alert.severity.lower() not in allowed:
        return []

    summary_text = (
        f"[DroneGuard AI · {alert.severity.upper()}] {alert.title}\n"
        f"Category: {alert.category} | Rule: {alert.rule_name}\n"
        f"Reason: {alert.reason}"
    )

    results: list[dict[str, Any]] = []
    targets = [
        ("slack", cfg.get("slack_webhook_url", ""), {"text": summary_text}),
        ("discord", cfg.get("discord_webhook_url", ""), {"content": summary_text}),
        (
            "custom",
            cfg.get("custom_webhook_url", ""),
            {
                "alert_id": alert.id,
                "title": alert.title,
                "severity": alert.severity,
                "category": alert.category,
                "reason": alert.reason,
                "created_at": alert.created_at.isoformat(),
            },
        ),
    ]
    for kind, url, body in targets:
        if url:
            ok, msg = await send_webhook_payload(url, body)
            results.append({"channel": kind, "ok": ok, "detail": msg})
            record_audit_log(
                db,
                actor="Webhook Dispatcher",
                action="webhook_dispatched" if ok else "webhook_failed",
                target_type="alert",
                target_id=str(alert.id),
                details={"channel": kind, "status": msg},
            )
    return results
