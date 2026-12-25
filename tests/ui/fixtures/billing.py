"""In-memory family billing data for the browser tests (the real rules are in tests/db/family_billing_test.sql)."""
import copy

PLANS = [
    {"id": "free", "name": "Free", "tagline": "Create your parent account and link your children.", "monthly_cents": 0, "annual_cents": 0, "currency": "USD", "max_circles": 0, "max_children": 0,
     "features": ["Parent registration and profile", "Link your children and give consent"], "entitlements": {"create_circles": False}, "ready": True, "active": True, "sort": 1},
    {"id": "family_basic", "name": "Family Basic", "tagline": "For one or two children learning with a tutor.", "monthly_cents": 999, "annual_cents": 9999, "currency": "USD", "max_circles": 2, "max_children": 2,
     "features": ["Up to 2 Study Circles", "Up to 2 linked children", "Live parent monitoring (Watch Live)"], "entitlements": {"create_circles": True, "live_monitoring": True}, "ready": True, "active": True, "sort": 2},
    {"id": "family_premium", "name": "Family Premium", "tagline": "Everything, for the whole family.", "monthly_cents": 1999, "annual_cents": 19999, "currency": "USD", "max_circles": None, "max_children": None,
     "features": ["Unlimited Study Circles (fair use)", "AI Tutor (daily limits apply)"], "entitlements": {"create_circles": True, "live_monitoring": True, "ai_tutor": True}, "ready": True, "active": True, "sort": 3},
]

def overview(kind="free"):
    """kind: free | basic | basic_year | basic_ending | grace | manual"""
    e = {"plan": "free", "name": "Free", "state": "none", "max_circles": 0, "max_children": 0, "unlimited_circles": False, "all_children": False, "entitlements": {}, "grace_until": None}
    sub = None
    if kind in ("basic", "basic_year", "basic_ending", "grace"):
        e = {"plan": "family_basic", "name": "Family Basic", "state": "grace" if kind == "grace" else "active", "interval": "year" if kind == "basic_year" else "month", "max_circles": 2, "max_children": 2,
             "unlimited_circles": False, "all_children": False, "entitlements": {"create_circles": True}, "grace_until": "2027-01-02T00:00:00Z" if kind == "grace" else None}
        sub = {"plan": "family_basic", "interval": "year" if kind == "basic_year" else "month", "status": "past_due" if kind == "grace" else "active", "provider": "stripe", "current_period_end": "2027-01-20T00:00:00Z",
               "cancel_at_period_end": kind == "basic_ending", "pending_plan": None, "pending_interval": None, "pending_at": None, "grace_until": e["grace_until"], "seats": None}
    if kind == "manual":
        e = {"plan": "family_premium", "name": "Family Premium", "state": "active", "max_circles": 25, "max_children": 10, "unlimited_circles": True, "all_children": True, "entitlements": {}, "grace_until": None}
        sub = {"plan": "family", "interval": None, "status": "active", "provider": "manual", "current_period_end": "2027-01-19T00:00:00Z", "cancel_at_period_end": False, "pending_plan": None}
    return {"entitlement": e, "subscription": sub, "plans": copy.deepcopy(PLANS),
            "usage": {"circles": 1, "children": 3, "covered": ["k1", "k2"]}, "config": {"grace_days": 7, "fair_use_circles": 25},
            "invoices": [{"id": "in_1", "number": "SSC-0001", "description": "Family Basic (monthly)", "amount_due": 999, "amount_paid": 999, "currency": "USD", "status": "paid",
                          "hosted_url": "https://invoice.stripe.com/i/acct/test", "pdf_url": "https://pay.stripe.com/invoice/acct/test/pdf", "paid_at": "2026-12-20T10:00:00Z", "created_at": "2026-12-20T10:00:00Z"},
                         {"id": "in_2", "number": "SSC-0002", "description": "", "amount_due": 999, "amount_paid": 0, "currency": "USD", "status": "open",
                          "hosted_url": "javascript:alert(1)", "pdf_url": None, "paid_at": None, "created_at": "2026-12-21T10:00:00Z"}] if sub else []}
