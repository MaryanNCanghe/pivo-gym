"""The fasting tracker on the home page: one running fast per user, and the finished ones."""
import json
from datetime import datetime, timedelta

from django.contrib.auth.decorators import login_required
from django.db import IntegrityError, transaction
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET, require_POST

from .models import Fast, Notification

GOALS = (12, 14, 16, 18, 24)       # hours; nothing longer on purpose
HALF_DAY = timedelta(hours=12)
SHORTEST = timedelta(hours=1)      # shorter ones are slips of the finger and are not kept
LONGEST_PLAN = timedelta(hours=max(GOALS))
OLDEST_START = timedelta(hours=36)
CLOCK = timedelta(minutes=2)       # phones' clocks are a little off


def blocked(user):
    """Why this user should not fast, or "" when nothing in their profile speaks against it."""
    profile = getattr(user, "profile", None)
    if profile and profile.age and profile.age < 18:
        return "Fasting isn't suitable under 18, while your body is still growing."
    if profile and profile.weight and profile.height and profile.weight / (profile.height / 100) ** 2 < 18.5:
        return "Your profile shows a weight below the healthy range, so fasting isn't a good idea now. A doctor can help you."
    return ""


def _time(value, now):
    """A moment sent by the browser; raises ValueError if it is not one, or in the future."""
    if value is None:
        return now
    moment = datetime.fromisoformat(str(value))
    if timezone.is_naive(moment) or moment > now + CLOCK:
        raise ValueError("That time is still to come.")
    return min(moment, now)


def _planned_end(value, start):
    """When the user means to eat, up to a day after the start, or None to follow the plan."""
    if not value:
        return None
    moment = datetime.fromisoformat(str(value))
    if timezone.is_naive(moment):
        raise ValueError("Please check the time and try again.")
    if not SHORTEST <= moment - start <= LONGEST_PLAN:
        raise ValueError("Choose an end between 1 and 24 hours after you finished eating.")
    return moment


def _hours(fast):
    return (fast.end - fast.start).total_seconds() / 3600


def _days(fasts, now):
    """{day: its longest fast} and the days with a fast, which make the streak. The goal doesn't matter.

    A fast belongs to the day on which it ended, or passed 12 hours if that came first. So no day is lost when
    one fast ends just before midnight and the next just after. A running fast counts from 12 hours."""
    by_day, counted = {}, set()
    for fast in fasts:
        end = fast.end or now
        half = fast.start + HALF_DAY
        day = timezone.localtime(min(half, end)).date()
        if fast.end or now >= half:
            counted.add(day)
        hours = (end - fast.start).total_seconds() / 3600
        by_day[day] = max(by_day.get(day, 0), hours)
    return by_day, counted


def _streak(counted, today):
    """Days in a row, up to today, or to yesterday while today's fast is still to come."""
    streak, day = 0, today if today in counted else today - timedelta(days=1)
    while day in counted:
        streak, day = streak + 1, day - timedelta(days=1)
    return streak


def _state(user):
    now, today = timezone.now(), timezone.localdate()
    running = Fast.objects.filter(user=user, end=None).first()
    done = list(Fast.objects.filter(user=user).exclude(end=None).order_by("-end")[:400])
    by_day, counted = _days(done + [running] * bool(running), now)

    week = [today - timedelta(days=n) for n in range(6, -1, -1)]
    last = done[0] if done else None
    return {
        "now": now.isoformat(),
        "running": running and {"start": running.start.isoformat(), "goal": running.goal_hours,
                                "goal_at": running.goal_at.isoformat(), "planned": bool(running.planned_end)},
        "last": last and {"id": last.pk, "start": last.start.isoformat(), "end": last.end.isoformat(),
                          "goal": last.goal_hours, "reached": last.end >= last.goal_at},
        # The plan offered next. A whole day is for now and then, so it is never the suggestion.
        "goal": next((f.goal_hours for f in done if f.goal_hours < 24), 14),
        "week": [{"day": day.strftime("%a"), "hours": round(by_day.get(day, 0), 1),
                  "reached": day in counted} for day in week],
        "streak": _streak(counted, today),
        "count": len(done),
        "average": round(sum(map(_hours, done)) / len(done), 1) if done else 0,
        "blocked": blocked(user),
        "push": user.push_subscriptions.exists(),
    }


@login_required
@require_GET
def state(request):
    return JsonResponse(_state(request.user))


@login_required
@require_GET
def history(request):
    """For the dashboard: the hours of each of the last 30 days, and the fasts themselves."""
    now, today = timezone.now(), timezone.localdate()
    fasts = list(Fast.objects.filter(user=request.user).order_by("-start")[:400])
    done = [f for f in fasts if f.end]
    by_day, counted = _days(fasts, now)
    return JsonResponse({
        "streak": _streak(counted, today),
        "count": len(done),
        "average": round(sum(map(_hours, done)) / len(done), 1) if done else 0,
        "longest": round(max(map(_hours, done)), 1) if done else 0,
        "days": [round(by_day.get(today - timedelta(days=ago), 0), 1) for ago in range(29, -1, -1)],
        "fasts": [{"start": f.start.isoformat(), "end": f.end and f.end.isoformat(),
                   "goal": round((f.goal_at - f.start).total_seconds() / 3600, 1),
                   "reached": (f.end or now) >= f.goal_at} for f in fasts[:100]],
    })


@login_required
@require_POST
def change(request, action):
    """start, edit, end or delete. Every answer is the new state."""
    now = timezone.now()
    try:
        data = json.loads(request.body or b"{}")
        if not isinstance(data, dict):
            raise ValueError("Please check the time and try again.")
        with transaction.atomic():
            _change(request.user, action, data, now)
    except IntegrityError:
        return JsonResponse({"error": "A fast is already running."}, status=409)
    except (ValueError, TypeError, OverflowError) as e:
        known = str(e) if str(e).endswith(".") else "Please check the time and try again."
        return JsonResponse({"error": known}, status=400)
    return JsonResponse(_state(request.user))


def _change(user, action, data, now):
    fasts = Fast.objects.filter(user=user)
    if action == "delete":
        fasts.exclude(end=None).filter(pk=int(data.get("id") or 0)).delete()
        return

    if action == "start":
        if blocked(user):
            raise ValueError(blocked(user))
        fast = Fast(user=user)
    else:
        fast = fasts.select_for_update().filter(end=None).first()
        if fast is None:
            raise ValueError("No fast is running.")

    if action == "end":
        fast.end = _time(data.get("end"), now)
        if fast.end < fast.start:
            raise ValueError("The end has to be after the start.")
        if fast.end - fast.start < SHORTEST:
            fast.delete()
            return
    else:
        if action == "start" or "start" in data:
            fast.start = _time(data.get("start"), now)
            if now - fast.start > OLDEST_START:
                raise ValueError("Please choose a time in the last 36 hours.")
            before = fasts.exclude(end=None).order_by("-end").first()
            if before and fast.start < before.end:
                raise ValueError("Your last fast was still going then. Choose a later time.")
        if action == "start" or "goal" in data:
            fast.goal_hours = data.get("goal", 14)
            if fast.goal_hours not in GOALS:
                raise ValueError("Please choose one of the plans.")
        # A new plan or start sets the end again, unless one was typed too
        fast.planned_end = _planned_end(data.get("planned_end"), fast.start)
        fast.announced = fast.goal_at <= now   # no news to someone who can see it on the page
    fast.save()


def announce(user=None):
    """List newly reached goals under the bell. Returns those fasts, and when the next goal is due."""
    now = timezone.now()
    waiting = Fast.objects.filter(end=None, announced=False).select_related("user")
    if user:
        waiting = waiting.filter(user=user)
    reached, upcoming = [], []
    for fast in waiting:
        if fast.goal_at > now:
            upcoming.append(fast.goal_at)
        elif Fast.objects.filter(pk=fast.pk, end=None, announced=False).update(announced=True):
            Notification.objects.create(recipient=fast.user, text=message(fast)["title"], url="/#fasting")
            reached.append(fast)
    return reached, min(upcoming, default=None)


def message(fast):
    goal = "fasting goal" if fast.planned_end else f"{fast.goal_hours}-hour fast"
    return {"title": f"You reached your {goal}",
            "body": "You can eat whenever you're ready. Tap to end your fast.", "url": "/#fasting", "tag": "fasting"}
