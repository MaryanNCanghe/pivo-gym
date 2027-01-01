"""Water, workout and medication reminders, sent to phones as push notifications.

Something outside the app must open /api/reminders/send/ every minute (see README).
"""
import base64
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta
from urllib.parse import urlsplit

from django.contrib.auth.decorators import login_required
from django.db.models import Q
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from . import fasting
from .models import Notification, PushKey, PushSubscription, Reminder, Workout, WorkoutSession
from .timezones import parse_zone

logger = logging.getLogger(__name__)

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MAX_REMINDERS = 40
GRACE = timedelta(minutes=30)   # a reminder later than this is skipped
MAX_RINGS = 3                   # medication repeats until the user taps Done
REPEAT = timedelta(minutes=5)
IDLE = timedelta(minutes=15)    # how long to leave the database alone when nothing is due
CONTACT = "https://pivo-gym.vercel.app"
# Only the browsers' own push services, so the server can't be pointed at other addresses
PUSH_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com", ".push.apple.com", ".notify.windows.com")
TEXTS = {
    Reminder.WATER: ("Time for water", "Have a glass and log it in Pivo.", "/#water"),
    Reminder.WORKOUT: ("You have a workout today", "Tap to see your workout and get ready.", "/log-workout/"),
}


# The push libraries are imported where they are used: they slow down the first page after a quiet time

# ── Push ─────────────────────────────────────────────────────────

def _vapid():
    """The server's push identity, created the first time it is needed."""
    from py_vapid import Vapid
    key = PushKey.objects.first()
    if key is None:
        vapid = Vapid()
        vapid.generate_keys()
        key, _ = PushKey.objects.get_or_create(pk=1, defaults={"private_pem": vapid.private_pem().decode()})
    return Vapid.from_pem(key.private_pem.encode())


def _public_key(vapid):
    from cryptography.hazmat.primitives import serialization
    raw = vapid.public_key.public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _allowed_endpoint(url):
    parts = urlsplit(url)
    host = parts.hostname or ""
    return parts.scheme == "https" and any(
        host.endswith(h) if h.startswith(".") else host == h for h in PUSH_HOSTS)


def _push(job):
    """Send one message; returns "ok", "gone" or "failed". Runs in a thread, so no database use."""
    from pywebpush import WebPushException, webpush
    vapid, sub, message = job
    try:
        webpush({"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                json.dumps(message), vapid_private_key=vapid, vapid_claims={"sub": CONTACT},
                ttl=1800, headers={"Urgency": "high"}, timeout=5)
        return "ok"
    except WebPushException as e:
        if e.response is not None and e.response.status_code in (404, 410):
            return "gone"
        logger.warning("Push failed: %s", e.response.status_code if e.response is not None else "no answer")
    except Exception as e:
        logger.warning("Push failed: %s", type(e).__name__)
    return "failed"


def _push_all(messages):
    """Send [(subscription, message)] and forget devices that unsubscribed."""
    if not messages:
        return 0
    vapid = _vapid()
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_push, [(vapid, sub, message) for sub, message in messages]))
    gone = [sub.pk for (sub, _), result in zip(messages, results) if result == "gone"]
    PushSubscription.objects.filter(pk__in=gone).delete()
    return results.count("ok")


# ── Reminders ────────────────────────────────────────────────────

def _workout_days(user):
    planned = {d for days in Workout.objects.filter(user=user).values_list("days", flat=True) for d in days or []}
    return [d for d in WEEKDAYS if d in planned]


def _local_now(reminder):
    return timezone.now().astimezone(parse_zone(reminder.time_zone) or timezone.get_default_timezone())


def _is_due(reminder, now, grace=GRACE):
    """Whether today's time has come; grace None means any time later today counts."""
    at = datetime.combine(now.date(), reminder.time, tzinfo=now.tzinfo)
    if now < at or grace and now - at >= grace:
        return False
    days = _workout_days(reminder.user) if reminder.kind == Reminder.WORKOUT else reminder.days
    return WEEKDAYS[now.weekday()] in days


def _message(reminder):
    title, body, url = TEXTS.get(reminder.kind) or (
        "Pivo reminder", f"Time for: {reminder.name}", f"/reminders/?ring={reminder.pk}")
    return {"title": title, "body": body, "url": url, "tag": f"reminder-{reminder.pk}"}


def _list_in_app(reminder, now):
    """Show the reminder under the bell, once a day, whether or not the phone was notified."""
    if reminder.last_listed == now.date() or not _is_due(reminder, now, grace=None):
        return
    if Reminder.objects.filter(pk=reminder.pk).filter(
            Q(last_listed=None) | ~Q(last_listed=now.date())).update(last_listed=now.date()):
        text = f"Time for: {reminder.name}" if reminder.kind == Reminder.MEDICATION else TEXTS[reminder.kind][0]
        Notification.objects.create(
            recipient=reminder.user, text=f"{text} ({reminder.time:%H:%M})", url=_message(reminder)["url"])


def list_missed(user):
    """Catch up when the user opens Pivo, in case the scheduler was late or down."""
    for r in Reminder.objects.filter(user=user, enabled=True).select_related("user"):
        _list_in_app(r, _local_now(r))
    fasting.announce(user)


def _claim_ring(reminder, now):
    """Reserve the next notification, so two calls at the same moment can't both send it."""
    row = Reminder.objects.filter(pk=reminder.pk)
    if reminder.last_sent != now.date():
        return row.filter(Q(last_sent=None) | ~Q(last_sent=now.date())).update(
            last_sent=now.date(), rings=1, last_ring=now)
    repeat = (reminder.kind == Reminder.MEDICATION and reminder.done_on != now.date()
              and 0 < reminder.rings < MAX_RINGS and now - reminder.last_ring >= REPEAT)
    return repeat and row.filter(rings=reminder.rings).update(rings=reminder.rings + 1, last_ring=now)


_quiet_until = None   # kept in memory, so most calls don't wake a sleeping database


def _next_due(reminder, now):
    at = datetime.combine(now.date(), reminder.time, tzinfo=now.tzinfo)
    return at if at > now else at + timedelta(days=1)


@csrf_exempt
def send_due(request):
    """Send what is due now. Safe to open by anyone: calling it more often sends nothing extra."""
    global _quiet_until
    if _quiet_until and timezone.now() < _quiet_until:
        return JsonResponse({"sent": 0})
    quiet_until = timezone.now() + IDLE
    messages = []
    reminders = Reminder.objects.filter(enabled=True)
    for r in reminders.select_related("user").prefetch_related("user__push_subscriptions"):
        now = _local_now(r)
        quiet_until = min(quiet_until, _next_due(r, now))
        _list_in_app(r, now)
        subs = r.user.push_subscriptions.all()
        if not subs or not _is_due(r, now):
            continue
        if _claim_ring(r, now):
            messages += [(sub, _message(r)) for sub in subs]
        if r.kind == Reminder.MEDICATION:
            quiet_until = min(quiet_until, timezone.now() + REPEAT)
    fasts, next_goal = fasting.announce()
    for fast in fasts:
        if timezone.now() - fast.goal_at < GRACE:
            messages += [(sub, fasting.message(fast)) for sub in fast.user.push_subscriptions.all()]
    if next_goal:
        quiet_until = min(quiet_until, next_goal)
    _quiet_until = quiet_until
    return JsonResponse({"sent": _push_all(messages)})


def _waiting(r):
    """Its time came in the last half hour and the user hasn't tapped Done. Not for one saved after its time."""
    now = _local_now(r)
    saved_late = r.last_sent == now.date() and not r.rings
    return r.enabled and r.done_on != now.date() and not saved_late and _is_due(r, now)


def _as_json(r):
    return {"id": r.pk, "kind": r.kind, "name": r.name, "time": r.time.strftime("%H:%M"),
            "days": r.days, "sound": r.sound, "enabled": r.enabled, "waiting": _waiting(r)}


@login_required
@require_GET
def page(request):
    return render(request, "fitness/reminders.html")


@login_required
@require_GET
def list_reminders(request):
    reminders = Reminder.objects.filter(user=request.user)
    if "tz" in request.COOKIES:   # follow the user when they travel
        zone = timezone.get_current_timezone_name()
        reminders.exclude(time_zone=zone).update(time_zone=zone)
    return JsonResponse({"reminders": [_as_json(r) for r in reminders], "workout_days": _workout_days(request.user)})


@login_required
@require_GET
def today(request):
    """What the home page shows: the planned workouts, the pills and the next water of today.
    With nothing today, those of the next day that has something."""
    now = timezone.localtime()
    reminders = list(Reminder.objects.filter(user=request.user, enabled=True))   # in order of time
    workouts = list(Workout.objects.filter(user=request.user).order_by("pk"))
    clock = lambda r: r.time.strftime("%H:%M")
    workout_time = next((clock(r) for r in reminders if r.kind == Reminder.WORKOUT), "")
    trained = WorkoutSession.objects.filter(user=request.user, date=now.date()).exists()

    for ahead in range(8):   # a week from now is this weekday again
        day = now.date() + timedelta(days=ahead)
        weekday = WEEKDAYS[day.weekday()]
        mine = [r for r in reminders if weekday in r.days]
        items = [{"kind": Reminder.WORKOUT, "name": w.name, "time": workout_time, "done": trained and not ahead}
                 for w in workouts if weekday in (w.days or [])]
        items += [{"kind": r.kind, "name": r.name, "time": clock(r), "done": r.done_on == day}
                  for r in mine if r.kind == Reminder.MEDICATION]
        items += [{"kind": r.kind, "name": "Water", "time": clock(r), "done": False}
                  for r in mine if r.kind == Reminder.WATER and (ahead or r.time >= now.time())][:1]
        if items:
            items.sort(key=lambda i: (i["done"], i["time"]))
            name = "" if not ahead else "Tomorrow" if ahead == 1 else f"{day:%A}"
            return JsonResponse({"day": name, "items": items})
    return JsonResponse({"day": "", "items": []})


@login_required
@require_POST
def save_reminder(request):
    """Create a reminder, or change the given fields of an existing one."""
    global _quiet_until
    try:
        data = json.loads(request.body)
        if data.get("id"):
            reminder = Reminder.objects.get(pk=data["id"], user=request.user)
        elif Reminder.objects.filter(user=request.user).count() >= MAX_REMINDERS:
            return JsonResponse({"error": "You have reached the maximum number of reminders."}, status=400)
        else:
            reminder = Reminder(user=request.user, kind=data["kind"], days=WEEKDAYS)
            if reminder.kind not in dict(Reminder.KINDS):
                raise ValueError

        if "name" in data:
            reminder.name = str(data["name"]).strip()[:80]
        if "days" in data:
            reminder.days = [d for d in WEEKDAYS if d in data["days"]]
        if "sound" in data:
            reminder.sound = str(data["sound"])[:20]
        if "enabled" in data:
            reminder.enabled = data["enabled"] is True
        if "time" in data:
            reminder.time = time.fromisoformat(data["time"])
        if reminder.time is None or (reminder.kind == Reminder.MEDICATION and not reminder.name):
            raise ValueError
        if not reminder.days:
            return JsonResponse({"error": "Choose at least one day."}, status=400)
    except (ValueError, KeyError, TypeError, AttributeError, Reminder.DoesNotExist):
        return JsonResponse({"error": "Please check the reminder and try again."}, status=400)

    reminder.time_zone = timezone.get_current_timezone_name()
    if {"time", "enabled", "days"} & data.keys():
        # A time already past today starts tomorrow; a later one can still go out today
        now = _local_now(reminder)
        reminder.last_sent = reminder.last_listed = now.date() if now.time() > reminder.time else None
        reminder.rings, reminder.done_on = 0, None
    reminder.save()
    _quiet_until = None   # it may be due before the next planned look
    return JsonResponse(_as_json(reminder))


@login_required
@require_POST
def delete_reminder(request, pk):
    Reminder.objects.filter(pk=pk, user=request.user).delete()
    return JsonResponse({"ok": True})


@login_required
@require_POST
def done(request, pk):
    """The user has seen the alarm: no more repeats today."""
    for r in Reminder.objects.filter(pk=pk, user=request.user):
        Reminder.objects.filter(pk=r.pk).update(done_on=_local_now(r).date())
    return JsonResponse({"ok": True})


@login_required
@require_GET
def push_key(request):
    return JsonResponse({"key": _public_key(_vapid())})


@login_required
@require_POST
def subscribe(request):
    """Register this phone, and send a first notification to show that it works."""
    try:
        data = json.loads(request.body)
        endpoint, keys = data["endpoint"], data["keys"]
        if not _allowed_endpoint(endpoint) or len(endpoint) > 1000:
            raise ValueError
        sub, _ = PushSubscription.objects.update_or_create(endpoint=endpoint, defaults={
            "user": request.user, "p256dh": str(keys["p256dh"])[:200], "auth": str(keys["auth"])[:100]})
    except (ValueError, KeyError, TypeError, AttributeError):
        return JsonResponse({"error": "This browser can't receive notifications."}, status=400)
    if not data.get("welcome"):
        return JsonResponse({"ok": True})
    sent = _push_all([(sub, {"title": "Pivo reminders are on", "body": "You'll get them here.",
                            "url": "/reminders/", "tag": "welcome"})])
    return JsonResponse({"ok": bool(sent)}, status=200 if sent else 502)
