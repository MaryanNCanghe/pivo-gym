import json
from datetime import date, timedelta

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_POST

from .cycle import analyse
from .models import CycleDay, CycleSettings

FLOWS = ["light", "medium", "heavy"]
SYMPTOMS = ["cramps", "headache", "bloating", "back pain", "tender breasts", "acne", "fatigue", "cravings", "nausea", "insomnia"]
MOODS = ["happy", "calm", "energetic", "sensitive", "sad", "irritable", "anxious"]
MAX_DATES = 400


def _user_today(value):
    """The browser's date, which can differ from the server's by a day across time zones."""
    server = timezone.now().date()
    try:
        day = date.fromisoformat(value)
    except (TypeError, ValueError):
        return server
    return day if abs((day - server).days) <= 1 else server


def _dates(values, today):
    if not isinstance(values, list) or len(values) > MAX_DATES:
        raise ValueError("Invalid list of dates.")
    try:
        days = {date.fromisoformat(v) for v in values}
    except (TypeError, ValueError):
        raise ValueError("Invalid date.")
    if any(d > today for d in days):
        raise ValueError("You can't log days in the future.")
    if any(d < today - timedelta(days=3650) for d in days):
        raise ValueError("That date is too far in the past.")
    return days


def _choices(values, allowed):
    if not isinstance(values, list):
        raise ValueError("Invalid selection.")
    return [c for c in allowed if c in values]


def cycle_data(user, today):
    settings, _ = CycleSettings.objects.get_or_create(user=user)
    days = list(CycleDay.objects.filter(user=user))
    data = analyse([d.date for d in days if d.is_period], today, settings.cycle_length, settings.period_length)
    data["settings"] = {"cycle_length": settings.cycle_length, "period_length": settings.period_length}
    data["days"] = {
        d.date.isoformat(): {
            "period": d.is_period, "flow": d.flow, "symptoms": d.symptoms, "moods": d.moods, "note": d.note,
        } for d in days
    }
    return data


def _clear_empty(user):
    CycleDay.objects.filter(user=user, is_period=False, symptoms=[], moods=[], note="").delete()


def _json_post(view):
    """Parse the body, turn ValueError into a 400 and answer with refreshed data."""
    @never_cache
    @login_required
    @require_POST
    def wrapper(request):
        try:
            payload = json.loads(request.body.decode("utf-8"))
        except ValueError:
            return JsonResponse({"error": "Invalid JSON"}, status=400)
        if not isinstance(payload, dict):
            return JsonResponse({"error": "Invalid JSON"}, status=400)
        today = _user_today(payload.get("today"))
        try:
            with transaction.atomic():
                view(request.user, payload, today)
        except ValueError as e:
            return JsonResponse({"error": str(e)}, status=400)
        return JsonResponse(cycle_data(request.user, today))
    return wrapper


@never_cache
@login_required
def period(request):
    return render(request, "fitness/period.html", {"flows": FLOWS, "symptoms": SYMPTOMS, "moods": MOODS})


@never_cache
@login_required
@require_GET
def api_cycle(request):
    return JsonResponse(cycle_data(request.user, _user_today(request.GET.get("today"))))


@_json_post
def api_cycle_periods(user, payload, today):
    """Mark and unmark several period days at once."""
    add = _dates(payload.get("add", []), today)
    remove = _dates(payload.get("remove", []), today) - add
    for day in add:
        CycleDay.objects.update_or_create(user=user, date=day, defaults={"is_period": True})
    CycleDay.objects.filter(user=user, date__in=remove).update(is_period=False, flow="")
    _clear_empty(user)


@_json_post
def api_cycle_day(user, payload, today):
    """Save everything logged for one day."""
    day = _dates([payload.get("date")], today).pop()
    is_period = payload.get("period") is True
    flow = payload.get("flow") or ""
    note = payload.get("note") or ""
    if flow and flow not in FLOWS:
        raise ValueError("Invalid flow.")
    if not isinstance(note, str) or len(note) > 500:
        raise ValueError("Notes can have up to 500 characters.")
    CycleDay.objects.update_or_create(user=user, date=day, defaults={
        "is_period": is_period,
        "flow": flow if is_period else "",
        "symptoms": _choices(payload.get("symptoms", []), SYMPTOMS),
        "moods": _choices(payload.get("moods", []), MOODS),
        "note": note.strip(),
    })
    _clear_empty(user)


@_json_post
def api_cycle_settings(user, payload, today):
    try:
        cycle, length = int(payload.get("cycle_length")), int(payload.get("period_length"))
    except (TypeError, ValueError, OverflowError):
        raise ValueError("Please enter whole numbers.")
    if not 15 <= cycle <= 90 or not 1 <= length <= 14:
        raise ValueError("Cycle must be 15 to 90 days and period 1 to 14 days.")
    CycleSettings.objects.update_or_create(user=user, defaults={"cycle_length": cycle, "period_length": length})
