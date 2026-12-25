import os as _os
OUT = _os.environ.get("QA_OUT", "/tmp/") 
import os
"""Dashboard check for the five roles with a fake session and mocked Supabase responses."""
import asyncio, base64, json, time, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures"))
from billing import overview as billing_overview, PLANS as BILLING_PLANS

B = "http://localhost:8080/"
SUPA = "https://jictreknoeqqfnzwzpvy.supabase.co"
ME = "11111111-1111-1111-1111-111111111111"
KID1, KID2, TUT = "22222222-2222-2222-2222-222222222222", "33333333-3333-3333-3333-333333333333", "44444444-4444-4444-4444-444444444444"

def jwt(aal):
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
    return enc({"alg": "HS256"}) + "." + enc({"sub": ME, "aal": aal, "exp": int(time.time()) + 3600}) + ".sig"

OVERVIEW = {
  KID1: {"child": {"id": KID1, "full_name": "Amara Diallo", "school": "Lincoln Middle School", "minor": True},
         "settings": {"circle_mode": "single", "allowed_subjects": ["Math"], "allow_meetings": True, "allow_camera": True, "allow_microphone": True, "allow_screen_share": False, "allow_chat": True, "allow_files": False},
         "lessons": [{"title": "Fractions review", "starts_at": "2026-12-22T16:00:00Z", "status": "scheduled", "tutor": "Grace Okafor"},
                     {"title": "Decimals", "starts_at": "2026-12-10T16:00:00Z", "status": "completed", "tutor": "Grace Okafor"}],
         "requests": [{"subject": "Math", "status": "accepted", "preferred_time": "Weekdays after 4 PM", "created_at": "2026-12-05T10:00:00Z", "tutor": "Grace Okafor", "by_parent": True},
                      {"subject": "Science", "status": "open", "preferred_time": "", "created_at": "2026-12-18T10:00:00Z", "tutor": None, "by_parent": False}],
         "homework": [{"title": "Fractions worksheet", "created_at": "2026-12-12T10:00:00Z", "reviewed": True, "feedback": "Great work. Check step 3 again.", "tutor": "Grace Okafor"},
                      {"title": "Lab report", "created_at": "2026-12-18T10:00:00Z", "reviewed": False, "feedback": "", "tutor": None}]},
  KID2: {"child": {"id": KID2, "full_name": "Ibrahima Diallo", "school": "", "minor": False}, "settings": None, "lessons": [], "requests": [], "homework": []},
}

CIRCLES = {
  "parent": [{"id": "c1", "name": "Algebra Club", "subject": "Math", "description": "Weekly practice", "tutor_id": TUT, "tutor": "Grace Okafor", "created_by": TUT, "mine": False, "code": None,
              "members": [{"student_id": KID1, "name": "Amara Diallo", "status": "pending_parent", "minor": True}]},
             {"id": "c2", "name": "Reading", "subject": "English", "description": "", "tutor_id": TUT, "tutor": "Grace Okafor", "created_by": ME, "mine": True, "code": "abc-defg-hij",
              "members": [{"student_id": KID2, "name": "Ibrahima Diallo", "status": "active", "minor": False}]}],
  "student": [{"id": "c1", "name": "Algebra Club", "subject": "Math", "description": "", "tutor_id": TUT, "tutor": "Grace Okafor", "created_by": TUT, "mine": False, "code": "abc-defg-hij",
               "members": [{"student_id": ME, "name": "Amara Diallo", "status": "active", "minor": True}]}],
  "tutor": [{"id": "c1", "name": "Algebra Club", "subject": "Math", "description": "Weekly practice", "tutor_id": ME, "tutor": "Grace Okafor", "created_by": ME, "mine": True, "code": "abc-defg-hij",
             "members": [{"student_id": KID1, "name": "Amara Diallo", "status": "pending_parent", "minor": True}, {"student_id": KID2, "name": "Ada Adult", "status": "active", "minor": False}]}],
}

PERSONAS = {
  "parent":    {"roles": ["parent"], "name": "Fatou Diallo", "family": [{"id": KID1, "full_name": "Amara Diallo", "relation": "child", "linked_at": "2026-12-01T00:00:00Z"},
                                                                         {"id": KID2, "full_name": "Ibrahima Diallo", "relation": "child", "linked_at": "2026-12-02T00:00:00Z"}]},
  "newparent": {"roles": ["parent"], "name": "New Parent", "family": []},
  "student":   {"roles": ["student"], "name": "Amara Diallo", "bd": "2012-03-04", "family": [{"id": KID2, "full_name": "Fatou Diallo", "relation": "parent", "linked_at": "2026-12-01T00:00:00Z"}]},
  "lockedkid": {"roles": ["student"], "name": "Sekou Bah", "bd": None, "family": [], "incoming": True},
  "adult":     {"roles": ["student"], "name": "Ada Adult", "bd": "1999-01-01", "family": [], "lvl": "college"},
  "kid":       {"roles": ["student"], "name": "Mia Diallo", "bd": "2017-04-02", "lvl": "elementary", "family": [{"id": KID2, "full_name": "Fatou Diallo", "relation": "parent", "linked_at": "2026-12-01T00:00:00Z"}], "consented": True},
  "kidwait":   {"roles": ["student"], "name": "Omar Diallo", "bd": "2018-02-02", "lvl": "elementary", "family": [{"id": KID2, "full_name": "Fatou Diallo", "relation": "parent", "linked_at": "2026-12-01T00:00:00Z"}], "consented": False},
  "tutor":     {"roles": ["tutor"], "name": "Grace Okafor", "family": []},
  "admin":     {"roles": ["admin"], "name": "Sam Admin", "family": [], "aal": "aal2"},
  "super":     {"roles": ["super_admin", "tutor"], "name": "Mahmoud Diallo", "family": [], "aal": "aal2"},
}

def handler_for(persona, calls):
    P = PERSONAS[persona]
    async def handle(route):
        req = route.request
        path = req.url.split(SUPA, 1)[1].split("?")[0]
        body = {}
        try: body = json.loads(req.post_data or "{}")
        except Exception: pass
        calls.append((path, body))
        data = []
        if path == "/auth/v1/user":
            data = {"id": ME, "email": persona + "@example.com", "factors": [{"id": "f1", "factor_type": "totp", "status": "verified"}] if P.get("aal") else []}
        elif path == "/rest/v1/profiles":
            data = [{"id": ME, "full_name": P["name"], "status": "active", "school": "", "bio": "", "subjects": [], "birth_date": P.get("bd", "1980-01-01"), "grade_level": P.get("lvl")}]
        elif path == "/rest/v1/rpc/my_link_requests":
            data = [{"id": "r1", "direction": "incoming", "other_name": "Mariama Bah", "other_email": "mariama@example.com", "status": "pending", "created_at": "2026-12-19T10:00:00Z"}] if P.get("incoming") else \
                   ([{"id": "r2", "direction": "outgoing", "other_name": None, "other_email": "kid@example.com", "status": "pending", "created_at": "2026-12-19T10:00:00Z"}] if persona == "newparent" else [])
        elif path == "/rest/v1/rpc/calendar_events":
            from datetime import datetime, timedelta, timezone
            n = datetime.now(timezone.utc)
            iso = lambda d: d.isoformat()
            role = "parent" if persona in ("parent",) else ("tutor" if persona == "tutor" else "student")
            data = [
              {"type": "lesson", "id": "l1", "title": "Fractions review", "subject": "Math", "starts_at": iso(n + timedelta(days=1)), "minutes": 45, "status": "pending_parent", "student": "Amara Diallo", "tutor": "Grace Okafor", "proposed_starts_at": None, "proposed_by_me": False, "proposed_by_tutor": False, "role": role, "can_act": True, "code": None},
              {"type": "lesson", "id": "l2", "title": "Decimals", "subject": "Math", "starts_at": iso(n + timedelta(days=3)), "minutes": 60, "status": "scheduled", "student": "Amara Diallo", "tutor": "Grace Okafor", "proposed_starts_at": iso(n + timedelta(days=4)), "proposed_by_me": False, "proposed_by_tutor": True, "role": role, "can_act": True, "code": None if role == "parent" else "abc-defg-hij"},
              {"type": "circle", "id": "s1", "title": "Week 1", "subject": "Math", "circle": "Algebra Club", "starts_at": iso(n + timedelta(days=2)), "minutes": 60, "status": "scheduled", "tutor": "Grace Okafor", "children": ["Amara Diallo"], "role": role, "code": None},
              {"type": "lesson", "id": "l3", "title": "Ratios", "subject": "Math", "starts_at": iso(n - timedelta(hours=2)), "minutes": 60, "status": "scheduled", "student": "Amara Diallo", "tutor": "Grace Okafor", "proposed_starts_at": None, "proposed_by_me": False, "proposed_by_tutor": False, "role": role, "can_act": True, "code": None}]
        elif path == "/rest/v1/rpc/progress_report":
            data = {"student": {"id": KID1, "name": "Amara Diallo", "school": ""}, "generated_at": "2026-12-19T22:00:00Z",
              "attendance": [
                {"title": "Fractions", "subject": "Math", "starts_at": "2026-12-16T16:00:00Z", "status": "completed", "tutor": "Grace Okafor", "attended": True, "progress": 4, "feedback": "Strong on equivalent fractions.", "recommendation": "Practice word problems."},
                {"title": "Decimals", "subject": "Math", "starts_at": "2026-12-09T16:00:00Z", "status": "completed", "tutor": "Grace Okafor", "attended": True, "progress": 3, "feedback": "", "recommendation": ""},
                {"title": "Lab safety", "subject": "Science", "starts_at": "2026-12-10T16:00:00Z", "status": "scheduled", "tutor": "Ken Sato", "attended": False, "progress": None, "feedback": "", "recommendation": ""},
                {"title": "Cells", "subject": "Science", "starts_at": "2026-12-03T16:00:00Z", "status": "completed", "tutor": "Ken Sato", "attended": True, "progress": 5, "feedback": "Great questions.", "recommendation": "Read chapter 3."}],
              "assignments": [
                {"title": "Worksheet 1", "subject": "Math", "due_at": "2026-12-12T00:00:00Z", "created_at": "2026-12-05T00:00:00Z", "submitted_at": "2026-12-11T00:00:00Z", "reviewed": True},
                {"title": "Worksheet 2", "subject": "Math", "due_at": "2026-12-20T00:00:00Z", "created_at": "2026-12-12T00:00:00Z", "submitted_at": None, "reviewed": False},
                {"title": "Lab report", "subject": "Science", "due_at": "2026-12-15T00:00:00Z", "created_at": "2026-12-05T00:00:00Z", "submitted_at": "2026-12-14T00:00:00Z", "reviewed": False}],
              "homework": [],
              "quizzes": [{"title": "Warm-up", "subject": "Math", "tutor": "Grace Okafor", "submitted_at": "2026-12-10T10:00:00Z", "best": 60, "passed": True, "attempts": 1, "pass_percent": 60},
                          {"title": "Cells", "subject": "Science", "tutor": "Ken Sato", "submitted_at": "2026-12-15T10:00:00Z", "best": 55, "passed": False, "attempts": 2, "pass_percent": 60},
                          {"title": "Fractions", "subject": "Math", "tutor": "Grace Okafor", "submitted_at": "2026-12-18T10:00:00Z", "best": 90, "passed": True, "attempts": 1, "pass_percent": 60}]}
        elif path == "/rest/v1/assignments":
            data = [{"id": "a1", "tutor_id": TUT, "student_id": ME, "circle_id": None, "title": "Worksheet 2", "subject": "Math", "instructions": "Questions 1-10", "due_at": "2026-12-28T00:00:00Z", "created_at": "2026-12-12T00:00:00Z"}] if req.method == "GET" else []
        elif path == "/rest/v1/rpc/child_live_status":
            data = [{"id": KID1, "name": "Amara Diallo", "status": "in_session", "title": "Algebra Club", "at": "2026-12-19T22:00:00Z", "code": "wat-chme-now"},
                    {"id": KID2, "name": "Ibrahima Diallo", "status": "missed", "title": "Reading", "at": "2026-12-19T15:00:00Z", "code": None}]
        elif path == "/rest/v1/rpc/unread_count":
            data = 2
        elif path == "/rest/v1/notifications":
            data = [{"id": 1, "kind": "session_started", "title": "Amara joined Algebra Club", "body": "Amara is in a live session now.", "link": "#parent/progress", "created_at": "2026-12-19T21:58:00Z", "read_at": None},
                    {"id": 2, "kind": "approval_needed", "title": "Approve a Study Circle for Amara", "body": "A professional invited Amara to “Algebra Club” (Math).", "link": "#parent/circles", "created_at": "2026-12-19T20:00:00Z", "read_at": None},
                    {"id": 3, "kind": "homework_reviewed", "title": "Feedback for Amara", "body": "“Fractions”: Great work.", "link": "#parent/progress", "created_at": "2026-12-18T20:00:00Z", "read_at": "2026-12-18T21:00:00Z"}] if req.method == "GET" else []
        elif path in ("/rest/v1/notification_prefs", "/rest/v1/push_subscriptions"):
            data = []
        elif path == "/rest/v1/rpc/my_circles":
            data = CIRCLES.get(persona, [])
        elif path == "/rest/v1/rpc/request_child_link":
            data = "If a student account uses that email, they'll see your request the next time they sign in."
        elif path == "/rest/v1/user_roles":
            data = [{"role": r} for r in P["roles"]]
        elif path == "/rest/v1/rpc/my_family":
            data = P["family"]
        elif path == "/rest/v1/rpc/child_overview":
            data = OVERVIEW[body["_child"]]
        elif path == "/rest/v1/rpc/list_tutors":
            data = [{"id": TUT, "full_name": "Grace Okafor", "bio": "Math teacher, 8 years.", "subjects": ["Math", "Physics"]}]
        elif path == "/rest/v1/rpc/get_display_names":
            data = [{"id": i, "full_name": "Fatou Diallo" if i == KID2 else "Someone"} for i in body.get("_ids", [])]
        elif path == "/rest/v1/rpc/create_parent_code":
            data = {"code": "XL7L-RFK4", "expires_at": "2026-12-20T21:00:00Z"}
        elif path == "/rest/v1/rpc/link_child":
            data = {"id": KID1, "full_name": "Amara Diallo"}
        elif path == "/rest/v1/rpc/request_tutoring_for_child":
            data = "55555555-5555-5555-5555-555555555555"
        elif path == "/rest/v1/rpc/admin_overview":
            data = {"users": 6, "pending_tutors": 1, "open_requests": 2, "meetings_total": 4, "suspended": 0, "no_mfa_staff": 0, "lessons_upcoming": 1,
                    "by_role": {"student": 3, "parent": 2, "tutor": 1, "admin": 1, "super_admin": 1}, "meetings_by_kind": {"lesson": 1, "meeting": 2, "presentation": 1}}
        elif path == "/rest/v1/rpc/admin_list_users":
            data = [{"id": KID1, "email": "amara@example.com", "full_name": "Amara Diallo", "status": "active", "roles": ["student"], "created_at": "2026-12-01", "last_sign_in_at": None, "mfa_enabled": False, "pending_tutor": False},
                    {"id": KID2, "email": "fatou@example.com", "full_name": "Fatou Diallo", "status": "active", "roles": ["parent"], "created_at": "2026-12-01", "last_sign_in_at": None, "mfa_enabled": False, "pending_tutor": False},
                    {"id": TUT, "email": "grace@example.com", "full_name": "Grace Okafor", "status": "active", "roles": [], "created_at": "2026-12-01", "last_sign_in_at": None, "mfa_enabled": False, "pending_tutor": True}]
        elif path == "/rest/v1/rpc/quiz_overview":
            data = [{"id": "q1", "title": "Fractions check", "subject": "Math", "status": "published", "source": "hybrid", "circle": "Algebra Club", "publish_at": None, "published_at": "2026-12-18T10:00:00Z", "due_at": "2026-12-28T20:00:00Z",
                     "questions": 5, "ai_unreviewed": 0, "assigned": 6, "submitted": 4, "avg_percent": 72.5, "results_visibility": "manual", "released": False, "updated_at": "2026-12-19T10:00:00Z"},
                    {"id": "q2", "title": "Decimals draft", "subject": "Math", "status": "draft", "source": "ai", "circle": None, "publish_at": None, "published_at": None, "due_at": None,
                     "questions": 3, "ai_unreviewed": 3, "assigned": 0, "submitted": 0, "avg_percent": None, "results_visibility": "immediate", "released": False, "updated_at": "2026-12-19T11:00:00Z"}]
        elif path == "/rest/v1/rpc/save_quiz":
            data = "q9"
        elif path == "/rest/v1/rpc/quiz_analytics":
            data = {"quiz": {"id": "q1", "title": "Fractions check", "subject": "Math", "status": "published", "pass_percent": 60, "results_visibility": "manual", "released": False, "due_at": "2026-12-28T20:00:00Z"},
                    "students": [{"student_id": KID1, "name": "Amara Diallo", "attempts": 1, "best": 80, "passed": True, "last_attempt": "a1"},
                                 {"student_id": KID2, "name": "Ada Adult", "attempts": 2, "best": 55, "passed": False, "last_attempt": "a2"},
                                 {"student_id": "x3", "name": "Bo Chen", "attempts": 1, "best": 92.5, "passed": True, "last_attempt": "a3"},
                                 {"student_id": "x4", "name": "Dee Park", "attempts": 0, "best": None, "passed": None, "last_attempt": None}],
                    "questions": [{"id": "qq1", "position": 1, "prompt": "1/2 + 1/4 = ?", "points": 2, "answered": 4, "correct": 3, "attempts": 4},
                                  {"id": "qq2", "position": 2, "prompt": "Which fraction is equivalent to 2/4?", "points": 1, "answered": 4, "correct": 1, "attempts": 4},
                                  {"id": "qq3", "position": 3, "prompt": "3/3 equals 1", "points": 1, "answered": 4, "correct": 4, "attempts": 4}]}
        elif path == "/rest/v1/rpc/tutor_gradebook":
            data = [{"student_id": KID1, "student": "Amara Diallo", "quiz_id": "q0", "title": "Warm-up", "subject": "Math", "submitted_at": "2026-12-10T10:00:00Z", "best_percent": 60, "passed": True, "attempts": 1},
                    {"student_id": KID1, "student": "Amara Diallo", "quiz_id": "q1", "title": "Fractions check", "subject": "Math", "submitted_at": "2026-12-18T10:00:00Z", "best_percent": 80, "passed": True, "attempts": 1},
                    {"student_id": KID2, "student": "Ada Adult", "quiz_id": "q0", "title": "Warm-up", "subject": "Math", "submitted_at": "2026-12-10T11:00:00Z", "best_percent": 70, "passed": True, "attempts": 1},
                    {"student_id": KID2, "student": "Ada Adult", "quiz_id": "q1", "title": "Fractions check", "subject": "Math", "submitted_at": "2026-12-18T11:00:00Z", "best_percent": 55, "passed": False, "attempts": 2}]
        elif path == "/rest/v1/question_bank":
            data = [{"id": "b1", "subject": "Math", "level": "middle", "kind": "tf", "prompt": "0.5 equals 1/2", "options": ["True", "False"], "correct_index": 0, "points": 1, "explanation": "", "ai_generated": False},
                    {"id": "b2", "subject": "Math", "level": "middle", "kind": "mcq", "prompt": "Which is a prime number?", "options": ["4", "6", "7", "9"], "correct_index": 2, "points": 2, "explanation": "7 has two factors.", "ai_generated": True}] if req.method == "GET" else ([{"id": "b9"}] if req.method == "POST" else [])
        elif path == "/rest/v1/rpc/student_quizzes":
            data = [{"quiz_id": "q1", "title": "Fractions check", "subject": "Math", "tutor": "Grace Okafor", "circle": "Algebra Club", "due_at": "2026-12-28T20:00:00Z", "time_limit_minutes": 10, "max_attempts": 2, "attempts_used": 0, "open_attempt": None, "state": "available", "released": False, "best_percent": None, "passed": None, "last_attempt": None, "pass_percent": 60, "question_count": 2},
                    {"quiz_id": "q0", "title": "Warm-up", "subject": "Math", "tutor": "Grace Okafor", "circle": "Algebra Club", "due_at": "2026-12-12T20:00:00Z", "time_limit_minutes": None, "max_attempts": 1, "attempts_used": 1, "open_attempt": None, "state": "submitted", "released": True, "best_percent": 85, "passed": True, "last_attempt": "a0", "pass_percent": 60, "question_count": 4}]
        elif path == "/rest/v1/rpc/start_quiz":
            from datetime import datetime, timedelta, timezone
            data = {"attempt_id": "att1", "attempt_no": 1, "max_attempts": 2, "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat(), "title": "Fractions check", "subject": "Math", "instructions": "Show your best work.", "time_limit_minutes": 10, "pass_percent": 60, "has_ai": True, "answers": {},
                    "questions": [{"id": "qq1", "kind": "mcq", "prompt": "1/2 + 1/4 = ?", "options": ["2/6", "3/4", "1/8"], "points": 2}, {"id": "qq3", "kind": "tf", "prompt": "3/3 equals 1", "options": ["True", "False"], "points": 1}]}
        elif path in ("/rest/v1/rpc/submit_quiz", "/rest/v1/rpc/quiz_result"):
            data = {"attempt_id": "att1", "quiz_id": "q1", "title": "Fractions check", "subject": "Math", "attempt_no": 1, "submitted_at": "2026-12-19T22:00:00Z", "auto_submitted": False, "released": True, "pass_percent": 60, "student": P["name"],
                    "score": 2, "max_score": 3, "percent": 66.7, "passed": True, "show_answers": True,
                    "questions": [{"prompt": "1/2 + 1/4 = ?", "kind": "mcq", "options": ["2/6", "3/4", "1/8"], "points": 2, "chosen": 1, "correct_index": 1, "is_correct": True, "ai_generated": True, "explanation": "Use a common denominator of 4."},
                                  {"prompt": "3/3 equals 1", "kind": "tf", "options": ["True", "False"], "points": 1, "chosen": 1, "correct_index": 0, "is_correct": False, "ai_generated": False, "explanation": None}]}
        elif path == "/rest/v1/rpc/gradebook":
            data = [{"attempt_id": "a0", "quiz_id": "q0", "title": "Warm-up", "subject": "Math", "tutor": "Grace Okafor", "attempt_no": 1, "submitted_at": "2026-12-10T10:00:00Z", "percent": 85, "passed": True, "pass_percent": 60},
                    {"attempt_id": "a5", "quiz_id": "q5", "title": "Cells", "subject": "Science", "tutor": "Ken Sato", "attempt_no": 1, "submitted_at": "2026-12-15T10:00:00Z", "percent": 58, "passed": False, "pass_percent": 60},
                    {"attempt_id": "a6", "quiz_id": "q6", "title": "Fractions 2", "subject": "Math", "tutor": "Grace Okafor", "attempt_no": 1, "submitted_at": "2026-12-18T10:00:00Z", "percent": 92, "passed": True, "pass_percent": 60}]
        elif path == "/rest/v1/rpc/billing_overview":
            data = billing_overview(P.get("billing", "free"))
        elif path == "/rest/v1/rpc/family_privacy":
            if persona == "parent":
                data = [{"id": ME, "full_name": P["name"], "relation": "self", "age_band": "adult", "grade_level": None, "needs_consent": False, "consented": False, "consented_at": None, "consent_version": None, "allow_ai": True, "allow_chat": True},
                        {"id": KID1, "full_name": "Amara Diallo", "relation": "child", "age_band": "under_13", "grade_level": "elementary", "needs_consent": True, "consented": False, "consented_at": None, "consent_version": None, "allow_ai": False, "allow_chat": False},
                        {"id": KID2, "full_name": "Ibrahima Diallo", "relation": "child", "age_band": "adult", "grade_level": "college", "needs_consent": False, "consented": False, "consented_at": None, "consent_version": None, "allow_ai": True, "allow_chat": True}]
            else:
                young = persona in ("kid", "kidwait")
                data = [{"id": ME, "full_name": P["name"], "relation": "self", "age_band": "under_13" if young else "teen", "grade_level": P.get("lvl"), "needs_consent": young, "consented": bool(P.get("consented")), "consented_at": None, "consent_version": None, "allow_ai": True, "allow_chat": True}]
        elif path == "/rest/v1/platform_settings":
            data = [{"announcement": "Maintenance Sunday 9-10 AM", "tutor_applications_open": True, "ai_tutor_enabled": True, "ai_daily_limit": 20, "payments_enabled": True, "currency": "USD", "support_email": "help@example.com",
                     "plans": [{"id": "free", "name": "Free", "price_cents": 0, "interval": "month", "features": ["Quick rooms"]}, {"id": "family", "name": "Family", "price_cents": 1900, "interval": "month", "audience": "family", "included_children": 2, "extra_child_cents": 700, "max_children": 6, "features": ["Study Circles", "Watch Live"]},
                               {"id": "student", "name": "College Student", "price_cents": 900, "interval": "month", "audience": "student", "features": ["AI tutor"]}]}]
        elif path == "/rest/v1/ai_usage":
            data = [{"count": 5}]
        elif path == "/rest/v1/child_settings":
            data = [{"allow_ai": True}]
        elif path == "/rest/v1/subscriptions":
            data = [{"user_id": ME, "plan": "family", "status": "active", "renews_on": "2027-01-19"}] if persona == "parent" else []
        elif path == "/rest/v1/rpc/my_invoices":
            base = {"tutor_id": TUT, "tutor_name": "Grace Okafor", "student_id": KID1, "student_name": "Amara Diallo", "lesson_id": None, "lesson_title": None, "currency": "USD", "reported_at": None, "paid_at": None, "created_at": "2026-12-18T10:00:00Z", "due_on": "2026-12-28"}
            if persona == "tutor":
                data = [dict(base, id="i1", description="Algebra lesson", amount_cents=4000, status="reported", can_report=False, is_tutor=True),
                        dict(base, id="i2", description="Circle month", amount_cents=2500, status="paid", paid_at="2026-12-19T10:00:00Z", can_report=False, is_tutor=True)]
            else:
                data = [dict(base, id="i1", description="Algebra lesson", amount_cents=4000, status="due", can_report=persona == "parent", is_tutor=False)]
        elif path == "/rest/v1/lessons" and persona == "tutor":
            data = [{"id": "l9", "title": "Fractions", "starts_at": "2026-12-16T16:00:00Z", "student_id": KID2, "status": "completed"}]
        elif path == "/rest/v1/rpc/circle_thread":
            data = {"can_post": persona != "student", "messages": [
                {"id": 1, "body": "Hello, can we move Thursday?", "created_at": "2026-12-19T18:00:00Z", "mine": persona == "parent", "author": "Fatou Diallo", "role": "Parent"},
                {"id": 2, "body": "Yes, Friday at 5 works.", "created_at": "2026-12-19T18:30:00Z", "mine": persona == "tutor", "author": "Grace Okafor", "role": "Professional"}]}
        elif path == "/rest/v1/support_tickets":
            data = [{"id": "t1", "subject": "Can't join lesson", "category": "technical", "status": "waiting", "updated_at": "2026-12-19T20:00:00Z"}]
        elif path == "/rest/v1/rpc/ticket_thread":
            data = {"ticket": {"id": "t1", "subject": "Can't join lesson", "category": "technical", "status": "waiting", "priority": "normal", "assigned_to": None, "user_name": "Ada Adult"},
                    "messages": [{"id": 1, "body": "The join button does nothing.", "from_staff": False, "mine": persona not in ("admin", "super"), "author": "Ada Adult", "created_at": "2026-12-19T19:00:00Z"},
                                 {"id": 2, "body": "Please refresh and try again.", "from_staff": True, "mine": False, "author": "Support · Sam", "created_at": "2026-12-19T20:00:00Z"}]}
        elif path == "/rest/v1/rpc/support_inbox":
            data = [{"id": "t1", "subject": "Can't join lesson", "category": "technical", "status": "open", "priority": "normal", "created_at": "2026-12-19T19:00:00Z", "updated_at": "2026-12-19T19:00:00Z", "user_id": KID2, "user_name": "Ada Adult", "user_email": "ada@example.com", "assigned_to": None, "assigned_name": None, "messages": 1, "last_from_staff": False},
                    {"id": "t2", "subject": "Worried about a message", "category": "safety", "status": "open", "priority": "high", "created_at": "2026-12-19T19:30:00Z", "updated_at": "2026-12-19T19:30:00Z", "user_id": KID1, "user_name": "Fatou Diallo", "user_email": "fatou@example.com", "assigned_to": None, "assigned_name": None, "messages": 1, "last_from_staff": False}]
        elif path == "/rest/v1/rpc/admin_reports":
            from datetime import date, timedelta
            mon = date.today() - timedelta(days=date.today().weekday())
            wk = [{"week": (mon - timedelta(weeks=12 - i)).isoformat(), "signups": [1,0,2,3,1,4,2,5,3,2,6,4,3][i], "lessons_completed": [0,1,1,2,3,2,4,3,5,4,6,5,7][i], "lessons_cancelled": i % 3, "tickets": i % 2, "ai": [0,0,3,5,8,6,9,12,10,14,11,15,18][i]} for i in range(13)]
            data = {"days": body.get("_days", 90), "weeks": wk, "lessons": {"completed": 43, "cancelled": 6, "scheduled": 9, "overdue": 1}, "homework": {"assignments": 20, "submissions": 31, "reviewed": 25},
                    "support": {"open": 2, "waiting": 1, "resolved": 7, "high": 1}, "payments": {"currency": "USD", "paid_cents": 182500, "due_cents": 40000, "invoices": 22}, "ai": {"requests": 111, "users": 14}, "circles": 4, "subscriptions": {"family": 3}}
        elif path == "/rest/v1/rpc/admin_subscriptions":
            data = [{"user_id": KID2, "full_name": "Fatou Diallo", "email": "fatou@example.com", "plan": "family", "status": "active", "renews_on": "2027-01-19", "note": "Bank transfer", "updated_at": "2026-12-19T10:00:00Z"}]
        elif path == "/rest/v1/rpc/security_overview":
            data = {"staff": [{"id": ME, "name": "Mahmoud Diallo", "email": "m@example.com", "roles": ["super_admin"], "mfa": True, "last_sign_in": "2026-12-19T20:00:00Z", "status": "active"},
                              {"id": TUT, "name": "Sam Admin", "email": "sam@example.com", "roles": ["admin"], "mfa": False, "last_sign_in": None, "status": "active"}],
                    "suspended": 0, "users_mfa": 2, "users": 10, "minors": 3, "minors_unlinked": 1, "staff_actions_7d": 12}
        await route.fulfill(status=200, content_type="application/json", body=json.dumps(data))
    return handle

AUTO_CONFIRM = """setInterval(function () { if (window.__manualConfirm) return; var b = document.querySelector('dialog.confirm-dialog[open] [data-cf=yes]'); if (b) b.click(); }, 30);"""

async def open_as(br, persona, errs, calls, width=1280):
    ctx = await br.new_context(viewport={"width": width, "height": 900})
    session = {"access_token": jwt(PERSONAS[persona].get("aal", "aal1")), "refresh_token": "r", "expires_at": int(time.time()) + 3600, "user": None}
    await ctx.add_init_script("localStorage.setItem('ssc:auth', %s)" % json.dumps(json.dumps(session)))
    await ctx.add_init_script(AUTO_CONFIRM)  # press "confirm" in the app's confirmation dialog, like accepting window.confirm
    pg = await ctx.new_page()
    pg.on("pageerror", lambda e: errs.append(persona + ": " + str(e)))
    pg.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
    await pg.route(SUPA + "/**", handler_for(persona, calls))
    return pg

async def nav(pg):
    return [x.strip() for x in (await pg.inner_text("#side-nav")).split("\n") if x.strip()]


async def stage5(br, errs):
    out = {}
    # Student (minor): AI tutor page + messages read-only
    calls = []; pg = await open_as(br, "student", errs, calls)
    await pg.goto(B + "app.html#student/ai"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(500)
    print("\n[stage5 student] menu:", await nav(pg))
    print("  announcement:", await pg.inner_text(".announce"), "| ai h1:", await pg.inner_text("#view h1"), "| meter:", await pg.get_attribute("progress.meter", "value"), "/", await pg.get_attribute("progress.meter", "max"))
    await pg.goto(B + "app.html#student/messages"); await pg.wait_for_timeout(600)
    print("  messages:", await pg.locator(".msg").count(), "| post form:", await pg.locator("form[data-form=circle-message]").count(), "| note:", await pg.inner_text("#view .card p.hint"))
    await pg.goto(B + "app.html#student/support"); await pg.wait_for_timeout(600)
    print("  support h1:", await pg.inner_text("#view h1"), "| nav link:", "Help & support" in await pg.inner_text("#side-nav"))
    await pg.goto(B + "app.html#student/payments"); await pg.wait_for_timeout(500)
    print("  minor payments route falls back to:", await pg.inner_text("#view h1"))
    await pg.context.close()

    # Parent: payments, messages, AI toggle, support ticket
    calls = []; pg = await open_as(br, "parent", errs, calls)
    await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(600)
    print("\n[stage5 parent] payments tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()], "| plan:", (await pg.inner_text("#view section:last-of-type")).replace("\n", " ")[:80])
    await pg.screenshot(path=OUT + "s5_parent_payments.png", full_page=True)
    await pg.click("[data-action=invoice-paid]"); await pg.wait_for_timeout(500)
    print("  report_invoice_paid sent:", [c[1] for c in calls if c[0].endswith("report_invoice_paid")])
    await pg.goto(B + "app.html#parent/messages"); await pg.wait_for_timeout(600)
    await pg.fill("#msg-body", "See you Friday"); await pg.click("form[data-form=circle-message] button[type=submit]"); await pg.wait_for_timeout(500)
    print("  post sent:", [c[1] for c in calls if c[0].endswith("post_circle_message")], "| picker options:", await pg.eval_on_selector_all("#msg-circle option", "e=>e.map(x=>x.textContent)"))
    await pg.screenshot(path=OUT + "s5_parent_messages.png", full_page=True)
    await pg.goto(B + "app.html#parent/children"); await pg.wait_for_timeout(600)
    await pg.select_option("[data-child-pick]", KID1); await pg.wait_for_timeout(600)
    await pg.click("label.toggle-row:has(input[name=allow_ai])"); await pg.click("text=Save settings"); await pg.wait_for_timeout(600)
    print("  set_child_ai sent:", [c[1] for c in calls if c[0].endswith("set_child_ai")])
    await pg.goto(B + "app.html#parent/support"); await pg.wait_for_timeout(600)
    await pg.fill("#tk-subject", "Invoice question"); await pg.select_option("#tk-cat", "billing"); await pg.fill("#tk-body", "Was I charged twice?")
    await pg.click("form[data-form=ticket] button[type=submit]"); await pg.wait_for_timeout(500)
    print("  open_ticket sent:", [c[1] for c in calls if c[0].endswith("open_ticket")])
    await pg.click("[data-action=ticket-open]"); await pg.wait_for_timeout(500)
    print("  thread msgs:", await pg.locator("#modal .msg").count(), "| buttons:", await pg.eval_on_selector_all("#modal-body button", "e=>e.map(x=>x.textContent)"))
    await pg.fill("#tr-body", "Thanks!"); await pg.click("#modal button[type=submit]"); await pg.wait_for_timeout(500)
    print("  reply sent:", [c[1] for c in calls if c[0].endswith("reply_ticket")])
    await pg.screenshot(path=OUT + "s5_ticket.png")
    await pg.context.close()

    # Tutor: invoices
    calls = []; pg = await open_as(br, "tutor", errs, calls)
    await pg.goto(B + "app.html#tutor/payments"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(700)
    print("\n[stage5 tutor] tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()], "| invoice buttons:", await pg.eval_on_selector_all("[data-action=invoice]", "e=>e.map(x=>x.textContent)"))
    await pg.select_option("#iv-lesson", "l9"); await pg.wait_for_timeout(100)
    print("  lesson picks student:", await pg.input_value("#iv-student"))
    await pg.fill("#iv-desc", "Fractions lesson"); await pg.fill("#iv-amt", "45.50"); await pg.click("form[data-form=invoice] button[type=submit]"); await pg.wait_for_timeout(500)
    print("  create_invoice sent:", [c[1] for c in calls if c[0].endswith("create_invoice")])
    await pg.click("[data-action=invoice][data-do=paid]"); await pg.wait_for_timeout(400)
    print("  invoice_action sent:", [c[1] for c in calls if c[0].endswith("invoice_action")])
    await pg.screenshot(path=OUT + "s5_tutor_payments.png", full_page=True)
    await pg.context.close()

    # Admin: support inbox + reports
    calls = []; pg = await open_as(br, "admin", errs, calls)
    await pg.goto(B + "app.html#admin/support"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(700)
    print("\n[stage5 admin] menu:", await nav(pg), "| no help link:", "Help & support" not in await pg.inner_text("#side-nav"))
    print("  inbox rows:", await pg.locator(".data-table tbody tr").count(), "| tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()])
    await pg.click("[data-action=ticket-open] >> nth=0"); await pg.wait_for_timeout(500)
    await pg.click("[data-ticket=assign]"); await pg.wait_for_timeout(500)
    print("  assign sent:", [c[1] for c in calls if c[0].endswith("assign_ticket")])
    await pg.keyboard.press("Escape")
    await pg.goto(B + "app.html#admin/reports"); await pg.wait_for_timeout(800)
    print("  report tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()], "| charts:", await pg.locator("svg.chart").count())
    await pg.screenshot(path=OUT + "s5_reports.png", full_page=True)
    async with pg.expect_download() as dl:
        await pg.click("[data-action=reports-csv]")
    d = await dl.value; print("  csv:", d.suggested_filename)
    await pg.select_option("[data-report-days]", "30"); await pg.wait_for_timeout(600)
    print("  days sent:", [c[1] for c in calls if c[0].endswith("admin_reports")][-1])
    await pg.goto(B + "app.html#admin/settings"); await pg.wait_for_timeout(500)
    print("  admin settings blocked -> h1:", await pg.inner_text("#view h1"))
    await pg.context.close()

    # Super admin: settings, security, subscriptions
    calls = []; pg = await open_as(br, "super", errs, calls)
    await pg.goto(B + "app.html#super_admin/settings"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(900)
    print("\n[stage5 super] menu:", await nav(pg))
    print("  integrations:", [x.replace("\n", " ") for x in await pg.locator("#view section:last-of-type .item").all_inner_texts()])
    await pg.fill("#st-ann", ""); await pg.fill("#st-ai", "30"); await pg.fill("#pl-name-2", "School"); await pg.fill("#pl-price-2", "99"); await pg.fill("#pl-feat-2", "Up to 200 students, Reports")
    await pg.click("form[data-form=settings] button[type=submit]"); await pg.wait_for_timeout(600)
    sent = [c[1] for c in calls if c[0].endswith("update_platform_settings")]
    print("  settings sent:", json.dumps(sent[-1] if sent else None)[:400])
    await pg.screenshot(path=OUT + "s5_settings.png", full_page=True)
    await pg.goto(B + "app.html#super_admin/security"); await pg.wait_for_timeout(700)
    print("  security checklist:", [x.split("\n")[0] for x in await pg.locator("#view .grid-2 section:first-child .item").all_inner_texts()])
    await pg.screenshot(path=OUT + "s5_security.png", full_page=True)
    await pg.goto(B + "app.html#super_admin/subscriptions"); await pg.wait_for_timeout(700)
    await pg.fill("#sb-email", "fatou@example.com"); await pg.select_option("#sb-plan", "family"); await pg.click("form[data-form=subscription] button[type=submit]"); await pg.wait_for_timeout(600)
    print("  subscription sent:", [c[1] for c in calls if c[0].endswith("admin_set_subscription")])
    await pg.screenshot(path=OUT + "s5_subscriptions.png", full_page=True)
    await pg.context.close()

    # Mobile messages
    calls = []; pg = await open_as(br, "parent", errs, calls, width=390)
    await pg.goto(B + "app.html#parent/messages"); await pg.wait_for_selector(".msg"); await pg.wait_for_timeout(300)
    await pg.screenshot(path=OUT + "s5_mobile_messages.png", full_page=True)
    await pg.context.close()


async def stage6(br, errs):
    for persona in ("kid", "kidwait", "adult"):
        calls = []; pg = await open_as(br, persona, errs, calls)
        await pg.goto(B + "app.html"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(500)
        print(f"\n[stage6 {persona}] h1:", await pg.inner_text("#view h1"), "| sub:", await pg.inner_text("#view .view-head p"), "| menu:", await nav(pg))
        if persona == "kid":
            print("  kid tiles:", [t.split("\n")[0] for t in await pg.locator(".kid-tile h2").all_inner_texts()])
            await pg.screenshot(path=OUT + "s6_kid_home.png", full_page=True)
        if persona == "kidwait":
            print("  gate:", "parent's permission" in await pg.inner_text("#view"))
            await pg.screenshot(path=OUT + "s6_kidwait.png", full_page=True)
        if persona == "adult":
            print("  independent card:", "independent learning account" in (await pg.inner_text("#view")).lower())
            await pg.goto(B + "app.html#student/payments"); await pg.wait_for_timeout(600)
            print("  plans shown:", [t.split("\n")[0] for t in await pg.locator(".plan-card h3").all_inner_texts()])
            await pg.click("[data-action=request-plan]"); await pg.wait_for_timeout(500)
            print("  request_plan sent:", [c[1] for c in calls if c[0].endswith("request_plan")], "| now:", await pg.inner_text("#view h1"))
            await pg.goto(B + "app.html#account"); await pg.wait_for_timeout(600)
            await pg.select_option("#ml-level", "high"); await pg.click("form[data-form=my-level] button"); await pg.wait_for_timeout(400)
            print("  set_grade_level sent:", [c[1] for c in calls if c[0].endswith("set_grade_level")])
        await pg.context.close()

    calls = []; pg = await open_as(br, "parent", errs, calls)
    await pg.goto(B + "app.html"); await pg.wait_for_selector(".child-card"); await pg.wait_for_timeout(500)
    print("\n[stage6 parent] consent notice:", (await pg.inner_text(".notice-warn")).replace("\n", " "), "| badge:", await pg.locator(".child-card .pill.warn").count())
    await pg.screenshot(path=OUT + "s6_parent_home.png", full_page=True)
    await pg.goto(B + "app.html#parent/children"); await pg.wait_for_timeout(500)
    await pg.select_option("[data-child-pick]", KID1); await pg.wait_for_timeout(600)
    print("  consent card:", await pg.locator("form[data-form=consent]").count(), "| level select:", await pg.input_value("#cl-level"))
    await pg.screenshot(path=OUT + "s6_consent.png", full_page=True)
    await pg.click("form[data-form=consent] button[type=submit]"); await pg.wait_for_timeout(300)
    print("  blocked without tick:", len([c for c in calls if c[0].endswith("give_consent")]) == 0)
    await pg.click("label.consent-check"); await pg.click("form[data-form=consent] button[type=submit]"); await pg.wait_for_timeout(500)
    print("  give_consent sent:", [c[1] for c in calls if c[0].endswith("give_consent")])
    await pg.select_option("#cl-level", "middle"); await pg.click("form[data-form=child-level] button"); await pg.wait_for_timeout(400)
    print("  child level sent:", [c[1] for c in calls if c[0].endswith("set_grade_level")])
    await pg.goto(B + "app.html#parent/payments"); await pg.wait_for_timeout(700)
    print("  family plans:", await pg.locator("#bill-plans .plan-card").count(), "| status:", (await pg.inner_text(".bill-status")).replace("\n", " ")[:80])
    await pg.screenshot(path=OUT + "s6_family_plans.png", full_page=True)
    await pg.click("[data-action=bill-choose][data-plan=family_basic]"); await pg.wait_for_timeout(500)
    print("  family request sent (no card payments in this test):", [c[1] for c in calls if c[0].endswith("billing_request")])
    await pg.context.close()

    calls = []; pg = await open_as(br, "super", errs, calls)
    await pg.goto(B + "app.html#super_admin/settings"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(800)
    print("\n[stage6 super] plan 2 fields:", await pg.input_value("#pl-aud-1"), await pg.input_value("#pl-inc-1"), await pg.input_value("#pl-extra-1"), await pg.input_value("#pl-max-1"))
    await pg.fill("#pl-extra-1", "8"); await pg.click("form[data-form=settings] button[type=submit]"); await pg.wait_for_timeout(500)
    sent = [c[1] for c in calls if c[0].endswith("update_platform_settings")]
    print("  family plan saved:", [x for x in sent[-1]["_s"]["plans"] if x["id"] == "family"] if sent else None)
    await pg.goto(B + "app.html#super_admin/subscriptions"); await pg.wait_for_timeout(600)
    await pg.fill("#sb-email", "fatou@example.com"); await pg.select_option("#sb-plan", "family"); await pg.fill("#sb-seats", "3"); await pg.click("form[data-form=subscription] button[type=submit]"); await pg.wait_for_timeout(500)
    print("  seats sent:", [c[1] for c in calls if c[0].endswith("admin_set_subscription")])
    await pg.context.close()

    # signup level + homepage
    pg = await br.new_page(); pg.on("pageerror", lambda e: errs.append("signup: " + str(e)))
    await pg.goto(B + "auth.html?mode=signup"); await pg.click("#tab-signup")
    await pg.fill("#su-birth", "2015-06-01"); await pg.dispatch_event("#su-birth", "change")
    print("\n[stage6 signup] suggested level:", await pg.input_value("#su-level"), "| level hidden for parent:", end=" ")
    await pg.click('input[value="parent"]'); print(not await pg.is_visible("#student-level"))
    await pg.goto(B + "index.html"); await pg.wait_for_timeout(600)
    print("  home sections:", [t for t in await pg.locator("main h2").all_inner_texts()])
    print("  price cards:", await pg.locator(".price-card").count())
    await pg.screenshot(path=OUT + "s6_home.png", full_page=True)
    await pg.close()


async def stage7(br, errs):
    calls = []; pg = await open_as(br, "tutor", errs, calls)
    async def ai_route(route):
        calls.append(("/api/ai/quiz", json.loads(route.request.post_data or "{}")))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"questions": [
            {"kind": "mcq", "prompt": "What does chlorophyll absorb?", "options": ["Light", "Salt", "Sound", "Heat"], "correct_index": 0, "points": 1, "explanation": "Chlorophyll absorbs light.", "ai_generated": True, "reviewed": False},
            {"kind": "tf", "prompt": "Plants make glucose in photosynthesis.", "options": ["True", "False"], "correct_index": 0, "points": 1, "explanation": "", "ai_generated": True, "reviewed": False}], "remaining": 18}))
    await pg.route("**/api/ai/quiz", ai_route)
    await pg.goto(B + "app.html#tutor/quizzes"); await pg.wait_for_selector(".qz-big"); await pg.wait_for_timeout(400)
    print("\n[stage7 tutor] menu:", await nav(pg))
    print("  big buttons:", [t.split("\n")[1] for t in await pg.locator(".qz-big").all_inner_texts()], "| rows:", await pg.locator(".qz-table tbody tr").count())
    await pg.screenshot(path=OUT + "s7_center.png", full_page=True)
    await pg.click("[data-action=qz-new][data-mode=ai]"); await pg.wait_for_selector("#qz-editor"); await pg.wait_for_timeout(300)
    print("  editor h1:", await pg.inner_text("#view h1"), "| ai panel:", await pg.locator(".ai-panel").count())
    await pg.fill("#qz-title", "Photosynthesis quiz"); await pg.select_option("#qz-circle", "c1"); await pg.wait_for_timeout(200)
    print("  assign options after circle:", await pg.locator("input[name=qz-assign]").count())
    await pg.fill("#ai-text", "Photosynthesis is how plants use light, water and carbon dioxide to make glucose and oxygen. Chlorophyll absorbs light in the leaves.")
    await pg.fill("#ai-count", "2"); await pg.click("[data-action=qz-generate]"); await pg.wait_for_timeout(700)
    ai = [c[1] for c in calls if c[0] == "/api/ai/quiz"]
    print("  ai request:", {k: ai[-1][k] for k in ("level", "count", "types", "difficulty")} if ai else None, "| title kept:", await pg.input_value("#qz-title"))
    print("  questions:", await pg.locator(".q-card").count(), "| needs check:", await pg.locator(".q-card.needs-check").count(), "| AI badges:", await pg.locator(".q-card .ai-pill").count())
    await pg.click("[data-action=qz-publish] >> nth=0"); await pg.wait_for_timeout(300)
    print("  publish blocked while unchecked:", not any(c[0].endswith("publish_quiz") for c in calls))
    await pg.screenshot(path=OUT + "s7_editor_ai.png", full_page=True)
    for i in range(2):
        await pg.click(f".q-card[data-q='{i}'] label.check-row")
    await pg.click("[data-action=qz-add][data-kind=mcq]"); await pg.wait_for_timeout(200)
    await pg.fill(".q-card[data-q='2'] [data-f=prompt]", "Which gas do plants release?")
    for k, v in enumerate(["Oxygen", "Nitrogen", "Helium"]):
        await pg.fill(f".q-card[data-q='2'] [data-opt='{k}']", v)
    await pg.check(".q-card[data-q='2'] input[name=qc-2][value='0']")
    await pg.fill(".q-card[data-q='2'] [data-f=points]", "2")
    await pg.click("[data-action=qz-bank-pick]"); await pg.wait_for_timeout(300)
    await pg.check("#modal input[name=b1]"); await pg.click("#modal button[type=submit]"); await pg.wait_for_timeout(300)
    print("  after bank add:", await pg.locator(".q-card").count(), "| head:", await pg.inner_text("#view .view-head p"))
    await pg.click("[data-action=qz-preview] >> nth=0"); await pg.wait_for_timeout(200)
    print("  preview questions:", await pg.locator("#modal .take-q").count(), "| answers hidden:", await pg.locator("#modal .take-opt.correct").count())
    await pg.check("#modal [data-preview-answers]"); await pg.wait_for_timeout(100)
    print("  preview with answers:", await pg.locator("#modal .take-opt.correct").count())
    await pg.screenshot(path=OUT + "s7_preview.png")
    await pg.keyboard.press("Escape")
    await pg.fill("#qz-pass", "70"); await pg.select_option("#qz-vis", "manual")
    await pg.click("[data-action=qz-publish] >> nth=0"); await pg.wait_for_timeout(700)
    if await pg.locator("[data-rv=publish]").count():  # stage 9: final check dialog before publishing
        print("  final check dialog:", (await pg.inner_text("#modal-body .review-checks")).replace("\n", " | ")[:120])
        await pg.click("[data-rv=publish]"); await pg.wait_for_timeout(700)
    saved = [c[1] for c in calls if c[0].endswith("save_quiz")]
    if saved:
        sq = saved[-1]["_quiz"]
        print("  save payload:", {k: sq[k] for k in ("title", "circle_id", "source", "pass_percent", "results_visibility", "assign_all")}, "| q:", [(x["kind"], x["correct_index"], x["points"], x.get("ai_generated"), x.get("reviewed"), len(x["options"])) for x in sq["questions"]])
    print("  publish sent:", [c[1] for c in calls if c[0].endswith("publish_quiz")], "| now:", await pg.inner_text("#view h1"))
    if await pg.locator("#qz-problems").count(): print("  DEBUG problems:", await pg.inner_text("#qz-problems"), await pg.eval_on_selector_all(".q-card.has-error .rv-issues", "e=>e.map(x=>x.innerText)"), await pg.eval_on_selector_all(".toast", "e=>e.map(x=>x.innerText)"))
    await pg.click("[data-action=qz-results][data-id=q1]"); await pg.wait_for_timeout(700)
    print("  results tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()], "| charts:", await pg.locator("svg.chart").count())
    print("  most missed first:", (await pg.inner_text("#view .grid-2:last-of-type section:first-child .item")).split("\n")[0])
    await pg.screenshot(path=OUT + "s7_results.png", full_page=True)
    await pg.click("[data-action=qz-release]"); await pg.wait_for_timeout(400)
    print("  release sent:", [c[1] for c in calls if c[0].endswith("release_results")])
    await pg.click("[data-action=qz-review] >> nth=0"); await pg.wait_for_timeout(400)
    print("  tutor review modal answers:", await pg.locator("#modal .take-q").count()); await pg.keyboard.press("Escape")
    await pg.goto(B + "app.html#tutor/gradebook"); await pg.wait_for_timeout(700)
    print("  gradebook rows:", await pg.locator(".gradebook tbody tr").count(), "| trends:", [t for t in await pg.locator(".trend").all_inner_texts()])
    await pg.screenshot(path=OUT + "s7_gradebook.png", full_page=True)
    await pg.goto(B + "app.html#tutor/bank"); await pg.wait_for_timeout(600)
    print("  bank items:", await pg.locator(".bank-item").count())
    await pg.click("[data-action=bank-new]"); await pg.wait_for_timeout(200)
    await pg.fill("#bn-prompt", "2 x 3 = ?"); await pg.fill("#bn-opts", "5\n6\n8"); await pg.fill("#bn-correct", "2"); await pg.click("#modal button[type=submit]"); await pg.wait_for_timeout(400)
    print("  bank insert:", [c[1] for c in calls if c[0] == "/rest/v1/question_bank" and c[1]])
    await pg.context.close()

    calls = []; pg = await open_as(br, "adult", errs, calls)
    await pg.goto(B + "app.html#student/quizzes"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(500)
    print("\n[stage7 student] to do:", (await pg.inner_text("#view section:first-of-type")).replace("\n", " | ")[:150])
    await pg.click("[data-action=quiz-start]"); await pg.wait_for_timeout(300)
    print("  start modal:", (await pg.inner_text("#modal-body")).replace("\n", " | ")[:140])
    await pg.click("[data-quiz-go]"); await pg.wait_for_selector(".take"); await pg.wait_for_timeout(300)
    print("  take view questions:", await pg.locator(".take-q").count(), "| timer:", await pg.inner_text("#take-timer"), "| ai note:", "drafted with AI" in await pg.inner_text("#view"))
    await pg.click(".take-q >> nth=0 >> text=3/4"); await pg.click(".take-q >> nth=1 >> text=False")
    print("  progress:", await pg.inner_text("#take-progress"))
    await pg.wait_for_timeout(4600)
    print("  autosave sent:", [c[1] for c in calls if c[0].endswith("save_answers")][-1:] )
    await pg.screenshot(path=OUT + "s7_take.png", full_page=True)
    await pg.click("[data-action=quiz-submit]"); await pg.wait_for_timeout(700)
    print("  submit sent:", [c[1] for c in calls if c[0].endswith("submit_quiz")], "| result:", (await pg.inner_text(".result-score")).replace("\n", " "))
    await pg.screenshot(path=OUT + "s7_result.png", full_page=True)
    await pg.goto(B + "app.html#student/grades"); await pg.wait_for_timeout(700)
    print("  grades tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()], "| charts:", await pg.locator("svg.chart").count())
    await pg.screenshot(path=OUT + "s7_grades.png", full_page=True)
    await pg.context.close()

    calls = []; pg = await open_as(br, "parent", errs, calls)
    await pg.goto(B + "app.html#parent/grades"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(600)
    print("\n[stage7 parent] h1:", await pg.inner_text("#view h1"), "| gradebook arg:", [c[1] for c in calls if c[0].endswith("/gradebook")][-1:], "| to-do notice:", await pg.locator(".notice-info").count())
    await pg.click("[data-action=qz-review][data-for=parent] >> nth=0"); await pg.wait_for_timeout(400)
    print("  parent review modal:", await pg.locator("#modal .result-score").count())
    await pg.screenshot(path=OUT + "s7_parent_grades.png", full_page=True)
    await pg.context.close()


F = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "fixtures") + "/"
async def stage8(br, errs):
    calls = []; pg = await open_as(br, "tutor", errs, calls)
    async def ai_route(route):
        body = json.loads(route.request.post_data or "{}"); calls.append(("/api/ai/quiz", body))
        await route.fulfill(status=200, content_type="application/json", body=json.dumps({"questions": [
            {"kind": "mcq", "prompt": "What is 2 + 2?", "options": ["3", "4", "5"], "correct_index": 1, "points": 1, "explanation": "", "ai_generated": True, "reviewed": False},
            {"kind": "mcq", "prompt": "What is 5 - 1?", "options": ["4", "3"], "correct_index": -1, "points": 1, "explanation": "", "ai_generated": True, "reviewed": False}], "remaining": 10}))
    await pg.route("**/api/ai/quiz", ai_route)
    await pg.goto(B + "app.html#tutor/quizzes"); await pg.wait_for_selector(".qz-big"); await pg.wait_for_timeout(300)
    print("\n[stage8] center buttons:", [t.split("\n")[1] for t in await pg.locator(".qz-big").all_inner_texts()])
    await pg.click("[data-action=qz-new][data-mode=upload]"); await pg.wait_for_selector("#imp-file", state="attached"); await pg.wait_for_timeout(200)
    print("  add tiles:", [t.replace("\n", " ") for t in await pg.locator(".qz-tile").all_inner_texts()], "| upload panel:", await pg.locator(".drop").count())
    await pg.fill("#qz-title", "Science imports")
    await pg.set_input_files("#imp-file", F + "quiz_numbered.docx"); await pg.wait_for_selector(".rv-card"); await pg.wait_for_timeout(200)
    print("  docx review:", await pg.inner_text("#rv-summary"), "| cards:", await pg.locator(".rv-card").count(), "| unplaced:", (await pg.locator("#qz-import details summary").all_inner_texts()))
    await pg.screenshot(path=OUT + "s8_review_docx.png", full_page=True)
    await pg.click(".rv-card[data-r='0'] [data-action=rv-confirm]"); await pg.wait_for_timeout(150)
    await pg.uncheck(".rv-card[data-r='5'] [data-rf=include]"); await pg.wait_for_timeout(150)
    print("  after confirm+untick:", await pg.inner_text("#rv-summary"), "| button:", await pg.inner_text("#rv-add"))
    await pg.click("#rv-add"); await pg.wait_for_timeout(300)
    print("  questions in quiz:", await pg.locator(".q-card").count(), "| title kept:", await pg.input_value("#qz-title"))
    # Excel with an error
    await pg.click("[data-action=qz-panel][data-panel=upload]"); await pg.wait_for_timeout(150)
    await pg.set_input_files("#imp-file", F + "quiz.xlsx"); await pg.wait_for_selector(".rv-card"); await pg.wait_for_timeout(200)
    print("  xlsx review:", await pg.inner_text("#rv-summary"))
    print("  card 4 issues:", await pg.inner_text(".rv-card[data-r='3'] .rv-issues"))
    await pg.click("#rv-add"); await pg.wait_for_timeout(300)
    print("  add blocked, still reviewing:", await pg.locator(".rv-card").count())
    await pg.check(".rv-card[data-r='3'] input[data-rcorrect][value='0']"); await pg.wait_for_timeout(150)
    print("  card 4 after fix:", await pg.inner_text(".rv-card[data-r='3'] [data-rv-status]"), "| summary:", await pg.inner_text("#rv-summary"))
    await pg.click("#rv-add"); await pg.wait_for_timeout(300)
    print("  questions now:", await pg.locator(".q-card").count())
    # Paste
    await pg.click("[data-action=qz-panel][data-panel=paste]"); await pg.wait_for_timeout(150)
    await pg.fill("#imp-text", "1. Which gas do plants take in?\nA) Oxygen\nB) Carbon dioxide\nC) Helium\nAnswer: B\n\n2. Roots take up water. (T/F)\n\nAnswer key\n2. T")
    await pg.click("[data-action=imp-paste]"); await pg.wait_for_selector(".rv-card"); await pg.wait_for_timeout(150)
    print("  paste review:", await pg.inner_text("#rv-summary"))
    await pg.click("#rv-add"); await pg.wait_for_timeout(300)
    # Scanned PDF -> AI
    await pg.click("[data-action=qz-panel][data-panel=upload]"); await pg.wait_for_timeout(150)
    await pg.set_input_files("#imp-file", F + "scan.pdf"); await pg.wait_for_selector("[data-action=imp-ai-read]"); await pg.wait_for_timeout(150)
    print("  scan message:", (await pg.inner_text("#qz-import")).split("\n")[0])
    await pg.click("[data-action=imp-ai-read]"); await pg.wait_for_selector(".rv-card"); await pg.wait_for_timeout(200)
    ai = [c[1] for c in calls if c[0] == "/api/ai/quiz"][-1]
    print("  ai extract request:", ai.get("mode"), "pdf" if ai.get("pdf_base64") else "text", "| review:", await pg.inner_text("#rv-summary"), "| AI badges:", await pg.locator(".rv-card .ai-pill").count())
    await pg.check(".rv-card[data-r='1'] input[data-rcorrect][value='0']")
    await pg.check(".rv-card[data-r='0'] [data-rf=reviewed]")
    await pg.click("#rv-add"); await pg.wait_for_timeout(300)
    n = await pg.locator(".q-card").count()
    print("  questions:", n, "| needs-check cards:", await pg.locator(".q-card.needs-check").count())
    await pg.screenshot(path=OUT + "s8_editor.png", full_page=True)
    # Drag question 1 below question 3
    first = (await pg.input_value(".q-card[data-q='0'] [data-f=prompt]"))
    h = pg.locator("[data-drag='0']"); box = await h.bounding_box()
    t3 = await pg.locator(".q-card[data-q='2']").bounding_box()
    await pg.mouse.move(box["x"] + 10, box["y"] + 10); await pg.mouse.down()
    await pg.mouse.move(box["x"] + 10, box["y"] + 60, steps=5); await pg.mouse.move(box["x"] + 10, t3["y"] + t3["height"] - 5, steps=10)
    await pg.mouse.up(); await pg.wait_for_timeout(300)
    order = [await pg.input_value(f".q-card[data-q='{k}'] [data-f=prompt]") for k in range(4)]
    print("  drag: first was", repr(first[:30]), "-> now at index", [o[:30] for o in order].index(first[:30]) if first[:30] in [o[:30] for o in order] else None)
    await pg.focus("[data-drag='0']"); await pg.keyboard.press("ArrowDown"); await pg.wait_for_timeout(200)
    print("  keyboard move: q2 now", repr((await pg.input_value(".q-card[data-q='1'] [data-f=prompt]"))[:30]), "| focused handle:", await pg.evaluate("document.activeElement.dataset.drag"))
    await pg.click("[data-action=qz-dup][data-i='0']"); await pg.wait_for_timeout(200)
    print("  after duplicate:", await pg.locator(".q-card").count(), "| duplicate warning:", await pg.locator(".q-card[data-q='1'] .rv-issues").count())
    # Manual question without answer -> problems banner, publish blocked
    await pg.click("[data-action=qz-panel][data-panel=manual]"); await pg.wait_for_timeout(200)
    last = await pg.locator(".q-card").count() - 1
    await pg.fill(f".q-card[data-q='{last}'] [data-f=prompt]", "Name a planet with rings")
    await pg.fill(f".q-card[data-q='{last}'] [data-opt='0']", "Saturn"); await pg.wait_for_timeout(400)
    print("  banner:", (await pg.inner_text("#qz-problems")).strip()[:80])
    await pg.select_option("#qz-circle", "c1"); await pg.wait_for_timeout(200)
    await pg.click("[data-action=qz-publish] >> nth=0"); await pg.wait_for_timeout(300)
    print("  publish blocked:", not any(c[0].endswith("save_quiz") for c in calls), "| red cards:", await pg.locator(".q-card.has-error").count())
    await pg.click(f".q-card[data-q='{last}'] [data-action=qz-remove]"); await pg.wait_for_timeout(200)
    await pg.click("[data-action=qz-bank-all]"); await pg.wait_for_timeout(500)
    ins = [c[1] for c in calls if c[0] == "/rest/v1/question_bank" and isinstance(c[1], list)]
    print("  bank-all insert rows:", len(ins[-1]) if ins else 0)
    for el in await pg.locator(".q-card.needs-check [data-f=reviewed]").all(): await el.check()
    await pg.click("[data-action=qz-publish] >> nth=0"); await pg.wait_for_timeout(700)
    if await pg.locator("[data-rv=publish]").count(): await pg.click("[data-rv=publish]"); await pg.wait_for_timeout(700)
    sq = [c[1] for c in calls if c[0].endswith("save_quiz")]
    if sq:
        q = sq[-1]["_quiz"]; print("  saved:", q["source"], len(q["questions"]), "questions | ai flags:", [(x["ai_generated"], x["reviewed"]) for x in q["questions"] if x["ai_generated"]])
    print("  published:", bool([c for c in calls if c[0].endswith("publish_quiz")]), "| h1:", await pg.inner_text("#view h1"))
    await pg.context.close()

    # Mobile
    calls = []; pg = await open_as(br, "tutor", errs, calls, width=390)
    await pg.goto(B + "app.html#tutor/quizzes"); await pg.wait_for_selector(".qz-big"); await pg.wait_for_timeout(200)
    await pg.click("[data-action=qz-new][data-mode=paste]"); await pg.wait_for_selector("#imp-text")
    await pg.fill("#imp-text", "What color is the sky?\nRed\nBlue *\nGreen\n\nIs fire cold?\nTrue\nFalse\nAnswer: False")
    await pg.click("[data-action=imp-paste]"); await pg.wait_for_selector(".rv-card"); await pg.wait_for_timeout(200)
    ow = await pg.evaluate("document.documentElement.scrollWidth")
    print("\n[stage8 mobile] summary:", await pg.inner_text("#rv-summary"), "| page width:", ow)
    await pg.screenshot(path=OUT + "s8_mobile.png", full_page=True)
    await pg.context.close()

    calls = []; pg = await open_as(br, "parent", errs, calls)
    await pg.goto(B + "app.html#parent/progress"); await pg.wait_for_selector("#view h1"); await pg.wait_for_timeout(600)
    print("[stage8 parent progress] tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()][-1], "| charts:", await pg.locator("svg.chart").count())
    await pg.screenshot(path=OUT + "s8_progress.png", full_page=True)
    await pg.context.close()

async def main():
    errs = []
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        if os.environ.get("ONLY") == "7":
            await stage7(br, errs); await br.close(); print("\nERRORS:", errs or "none"); return
        if os.environ.get("ONLY") == "8":
            await stage8(br, errs); await br.close(); print("\nERRORS:", errs or "none"); return

        # Sign-up role picker
        pg = await br.new_page(); await pg.goto(B + "auth.html?mode=signup"); await pg.click("#tab-signup")
        opts = await pg.eval_on_selector_all('input[name="account_type"]', "els => els.map(e => e.value + ':' + e.parentElement.querySelector('strong').textContent)")
        print("signup options:", opts)
        await pg.click('input[value="tutor"]'); print("professional fields shown:", await pg.is_visible("#tutor-fields"))
        await pg.click('input[value="parent"]'); print("parent hides them:", not await pg.is_visible("#tutor-fields"))
        await pg.screenshot(path=OUT + "r_signup.png", full_page=True); await pg.close()

        for persona in ["parent", "newparent", "student", "lockedkid", "adult", "tutor", "admin", "super"]:
            calls = []
            pg = await open_as(br, persona, errs, calls)
            await pg.goto(B + "app.html"); await pg.wait_for_selector("#view h1", timeout=8000); await pg.wait_for_timeout(400)
            sw = await pg.eval_on_selector_all("#role-switch option", "els => els.map(e => e.textContent)")
            print(f"\n[{persona}] role: {await pg.inner_text('#side-role .role-name')} | switch: {sw} | h1: {await pg.inner_text('#view h1')}")
            print("  menu:", await nav(pg))
            await pg.screenshot(path=OUT + f"r_{persona}_home.png", full_page=True)

            if persona == "parent":
                print("  child cards:", await pg.locator(".child-card").count(), "| stats text:", (await pg.inner_text(".child-card .mini-stats")).replace("\n", " "))
                await pg.click('.child-card >> nth=1 >> text=Manage'); await pg.wait_for_timeout(500)
                print("  manage ->", await pg.inner_text("#view h1"))
                await pg.goto(B + "app.html#parent/progress"); await pg.wait_for_timeout(500)
                await pg.select_option("[data-child-pick]", KID1); await pg.wait_for_timeout(500)
                print("  picker ->", await pg.inner_text("#view h1"), "| lesson feedback shown:", "Strong on" in await pg.inner_text("#view"))
                await pg.screenshot(path=OUT + "r_parent_progress.png", full_page=True)
                await pg.goto(B + "app.html#parent/requests"); await pg.wait_for_timeout(600)
                await pg.click("[data-action=request-tutor]"); await pg.wait_for_timeout(200)
                print("  request form child options:", await pg.eval_on_selector_all("#rq-child option", "els => els.map(e => e.textContent + (e.selected ? '*' : ''))"))
                await pg.fill("#rq-subject", "Reading"); await pg.click("#modal button[type=submit]"); await pg.wait_for_timeout(500)
                sent = [c for c in calls if c[0].endswith("request_tutoring_for_child")]
                print("  sent request_tutoring_for_child:", sent[-1][1] if sent else None, "| now at:", await pg.inner_text("#view h1"))
                await pg.screenshot(path=OUT + "r_parent_requests.png", full_page=True)
                await pg.goto(B + "app.html#parent/find"); await pg.wait_for_timeout(600)
                print("  find button:", await pg.inner_text(".tutor-card button"))
                await pg.goto(B + "app.html#parent/family"); await pg.wait_for_timeout(600)
                await pg.fill("#lk-email", "kid@example.com"); await pg.click("text=Send link request"); await pg.wait_for_timeout(600)
                print("  request_child_link sent:", [c[1] for c in calls if c[0].endswith("request_child_link")])
                await pg.goto(B + "app.html#parent/circles"); await pg.wait_for_timeout(700)
                print("  approvals:", (await pg.inner_text("#view section:first-of-type")).replace("\n", " | ")[:160])
                await pg.click("[data-action=circle-respond][data-accept='1']"); await pg.wait_for_timeout(400)
                print("  approve sent:", [c[1] for c in calls if c[0].endswith("respond_circle_invite")])
                await pg.screenshot(path=OUT + "r_parent_circles.png", full_page=True)
                await pg.click("[data-action=new-circle]"); await pg.wait_for_timeout(200)
                print("  create form tutors:", await pg.eval_on_selector_all("#sc-tutor option", "e=>e.map(x=>x.textContent)"), "children:", await pg.eval_on_selector_all("#sc-child option", "e=>e.map(x=>x.textContent)"))
                await pg.fill("#sc-name", "Science Squad"); await pg.fill("#sc-subject", "Science"); await pg.click("#modal button[type=submit]"); await pg.wait_for_timeout(500)
                print("  create_circle sent:", [c[1] for c in calls if c[0].endswith("create_circle")])
                await pg.goto(B + "app.html#parent/children"); await pg.wait_for_timeout(700)
                await pg.click("label.choice:has(input[value=multiple])"); await pg.fill("#cs-subj", "Math, Science"); await pg.click("label.toggle-row:has(input[name=allow_screen_share])")
                await pg.click("text=Save settings"); await pg.wait_for_timeout(500)
                print("  settings sent:", [c[1] for c in calls if c[0].endswith("set_child_settings")])
                await pg.screenshot(path=OUT + "r_parent_children.png", full_page=True)
            if persona == "parent":
                await pg.goto(B + "app.html#parent/home"); await pg.wait_for_timeout(800)
                print("  live now:", (await pg.inner_text(".live-now")).replace("\n", " "), "| watch href:", await pg.get_attribute(".live-now a", "href"))
                print("  chips:", [x.replace("\n", " ") for x in await pg.locator(".live-chip").all_inner_texts()])
                await pg.screenshot(path=OUT + "r_parent_live.png")
                print("  bell count:", await pg.inner_text("#bell-count"), "| label:", await pg.inner_text("#bell-label"))
                await pg.click("#bell"); await pg.wait_for_timeout(500)
                print("  bell panel items:", await pg.locator("#bell-panel .note").count(), "| unread:", await pg.locator("#bell-panel .note.unread").count())
                await pg.screenshot(path=OUT + "r_bell.png")
                await pg.click("#bell-panel .note-btn >> nth=1"); await pg.wait_for_timeout(600)
                patches = [c for c in calls if c[0] == "/rest/v1/notifications" and c[1]]
                print("  clicked note -> at:", await pg.inner_text("#view h1"), "| marked read:", patches[-1][1] if patches else None)
                await pg.goto(B + "app.html#notifications"); await pg.wait_for_timeout(800)
                print("  center h1:", await pg.inner_text("#view h1"), "| pref rows:", await pg.locator(".prefs-table tbody tr").count(), "| sms boxes disabled:", await pg.locator(".prefs-table input[name$='.sms']:disabled").count())
                await pg.uncheck("input[name='session_ended.email']"); await pg.click("form[data-form=prefs] button[type=submit]"); await pg.wait_for_timeout(500)
                up = [c for c in calls if c[0] == "/rest/v1/notification_prefs" and c[1]]
                print("  prefs upsert rows:", len(up[-1][1]) if up else 0, "| session_ended:", [r for r in up[-1][1] if r["kind"] == "session_ended"] if up else None)
                await pg.screenshot(path=OUT + "r_center.png", full_page=True)
            if persona == "parent":
                await pg.goto(B + "app.html#parent/calendar"); await pg.wait_for_timeout(900)
                print("  calendar needs-answer:", (await pg.inner_text("#view section:first-of-type")).replace("\n", " | ")[:200])
                print("  chips in grid:", await pg.locator(".cal-grid .ev").count())
                await pg.screenshot(path=OUT + "r_calendar.png", full_page=True)
                await pg.click("[data-action=cal-open][data-key='lesson:l1'] >> nth=0"); await pg.wait_for_timeout(300)
                print("  modal buttons:", await pg.eval_on_selector_all("#modal-body button", "e=>e.map(x=>x.textContent)"))
                await pg.click("[data-cal=approve]"); await pg.wait_for_timeout(500)
                print("  approve sent:", [c[1] for c in calls if c[0].endswith("lesson_action")])
                await pg.click("[data-action=cal-open][data-key='lesson:l2'] >> nth=0"); await pg.wait_for_timeout(300)
                await pg.click("[data-cal=accept]"); await pg.wait_for_timeout(500)
                print("  accept new time sent:", [c[1] for c in calls if c[0].endswith("respond_reschedule")])
                await pg.goto(B + "app.html#parent/progress"); await pg.wait_for_timeout(900)
                print("  tiles:", [t.replace("\n", " ") for t in await pg.locator(".stat").all_inner_texts()])
                print("  charts:", await pg.locator("svg.chart").count(), "| bar labels:", await pg.eval_on_selector_all("svg.chart >> nth=0", "e=>Array.from(e[0].querySelectorAll('text')).map(t=>t.textContent)"))
                await pg.screenshot(path=OUT + "r_progress.png", full_page=True)
                async with pg.expect_download() as dl:
                    await pg.click("[data-action=report-csv]")
                d = await dl.value; pth = await d.path()
                print("  csv:", d.suggested_filename, "|", open(pth, encoding="utf-8-sig").read().splitlines()[4])
                await pg.emulate_media(media="print"); await pg.screenshot(path=OUT + "r_print.png", full_page=True); await pg.emulate_media(media="screen")
            if persona == "student":
                await pg.goto(B + "app.html#student/assignments"); await pg.wait_for_timeout(700)
                print("  assignments:", (await pg.inner_text("#view section:first-of-type")).replace("\n", " | ")[:160])
                await pg.click("[data-action=submit-assignment]"); await pg.wait_for_timeout(300)
                print("  submit modal hidden ids:", await pg.eval_on_selector_all("#modal-body input[type=hidden]", "e=>e.map(x=>x.name+'='+x.value)"))
                await pg.keyboard.press("Escape")
            if persona == "tutor":
                await pg.goto(B + "app.html#tutor/calendar"); await pg.wait_for_timeout(800)
                await pg.click("[data-action=cal-open][data-key='lesson:l3'] >> nth=0"); await pg.wait_for_timeout(300)
                print("  tutor past lesson buttons:", await pg.eval_on_selector_all("#modal-body button, #modal-body a", "e=>e.map(x=>x.textContent)"))
                await pg.click("[data-cal=complete]"); await pg.wait_for_timeout(300)
                await pg.click(".rating label:nth-of-type(4)"); await pg.fill("#cl-fb", "Good focus"); await pg.fill("#cl-rec", "Review chapter 2")
                await pg.click("#modal button[type=submit]"); await pg.wait_for_timeout(500)
                print("  complete sent:", [c[1] for c in calls if c[0].endswith("complete_lesson")])
            if persona == "newparent":
                print("  shows link-first:", "Link your child first" in await pg.inner_text("#view"))
                await pg.goto(B + "app.html#parent/find"); await pg.wait_for_timeout(500)
                print("  find without child -> link prompt:", "Link your child first" in await pg.inner_text("#view"))
            if persona == "student":
                await pg.goto(B + "app.html#student/circles"); await pg.wait_for_timeout(600)
                print("  circles:", (await pg.inner_text("#view")).replace("\n", " | ")[:200])
                await pg.goto(B + "app.html#student/family"); await pg.wait_for_timeout(600)
                print("  remove-parent button for minor:", await pg.locator("[data-action=unlink]").count())
                await pg.goto(B + "app.html#student/find"); await pg.wait_for_timeout(500)
                print("  find blocked for minor -> h1:", await pg.inner_text("#view h1"))
            if persona == "lockedkid":
                print("  shows birth date form:", await pg.locator("form[data-form=birth-date]").count(), "| link request card:", "Mariama Bah" in await pg.inner_text("#view"), "| gate:", "Ask a parent" in await pg.inner_text("#view"))
                await pg.click("[data-action=link-respond][data-accept='1']"); await pg.wait_for_timeout(500)
                print("  confirm sent:", [c for c in calls if c[0].endswith("respond_link_request")][-1][1])
                await pg.screenshot(path=OUT + "r_lockedkid.png", full_page=True)
            if persona in ("admin", "super"):
                print("  people by role:", (await pg.inner_text("#view .grid-2 section:first-child")).replace("\n", " "))
                await pg.goto(B + "app.html#" + ("admin" if persona == "admin" else "super_admin") + "/users"); await pg.wait_for_timeout(700)
                labels = await pg.eval_on_selector_all("tbody tr:first-child label.rt span", "els => els.map(e => e.textContent)")
                print("  role checkboxes:", labels)
                print("  Grace tutor box disabled (pending app):", await pg.is_disabled(f'[data-role-toggle=tutor][data-id="{TUT}"]'))
                await pg.screenshot(path=OUT + f"r_{persona}_users.png", full_page=True)
            if persona == "tutor":
                print("  has meetings card:", "Meetings & presentations" in await pg.inner_text("#view"))
                await pg.goto(B + "app.html#tutor/circles"); await pg.wait_for_timeout(700)
                print("  circle card:", (await pg.inner_text("#view section")).replace("\n", " | ")[:220])
                await pg.fill("form[data-form=circle-invite] input[name=email]", "amara@example.com"); await pg.click("form[data-form=circle-invite] button[type=submit]"); await pg.wait_for_timeout(400)
                print("  invite sent:", [c[1] for c in calls if c[0].endswith("invite_to_circle")])
                await pg.screenshot(path=OUT + "r_tutor_circles.png", full_page=True)
            await pg.context.close()

        await stage5(br, errs)
        await stage6(br, errs)
        await stage7(br, errs)
        await stage8(br, errs)
        # Mobile parent
        calls = []; pg = await open_as(br, "parent", errs, calls, width=390)
        await pg.goto(B + "app.html"); await pg.wait_for_selector(".child-card"); await pg.wait_for_timeout(300)
        await pg.screenshot(path=OUT + "r_parent_mobile.png", full_page=True)
        await br.close()
    print("\nERRORS:", errs or "none")

asyncio.run(main())
