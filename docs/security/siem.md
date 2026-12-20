# Exporting security events to a SIEM

The server offers a pull feed: `GET https://<render-server>/api/security/feed?after=<last id>&limit=500` with header `Authorization: Bearer <SIEM_FEED_TOKEN>`. It returns newline-delimited JSON, oldest first, at most 2,000 rows per call. Store the last `id` you received and pass it as `after` next time. Wrong or missing tokens are refused and logged.

Each line:
```json
{"id": 1042, "time": "2026-12-20T09:14:03Z", "kind": "account_locked", "severity": "medium", "source": "auth",
 "actor_id": null, "target_id": "uuid", "ip_hash": "64 hex chars", "ip_prefix": "203.0.113.x", "user_agent": "Chrome on Windows",
 "route": "/api/auth/sign-in", "details": {"failures": 5, "minutes": 15}, "incident_id": 77}
```
No passwords, tokens, email addresses or full IP addresses are included. Kinds and severities are listed in the Security Center.

## Microsoft Sentinel
1. Create a Log Analytics workspace and a custom table `SmartShareSecurity_CL` (columns as above; `time` as TimeGenerated).
2. Create a Logic App (Recurrence every 5 minutes) → HTTP GET the feed with the bearer token (store it in Key Vault) → parse NDJSON → "Send Data" to the workspace → save the last id in a storage table.
3. Analytics rules to start with: `kind == "malware_detected"` (High), `kind == "privilege_change"` (High), more than 20 `login_failed` from one `ip_hash` in 15 minutes (Medium), `kind == "audit_chain_broken"` (High).

Any SIEM that can poll an HTTPS endpoint (Splunk HTTP input with a scripted input, Elastic Agent httpjson, Datadog) works the same way.
