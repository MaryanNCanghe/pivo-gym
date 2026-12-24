import json
from datetime import date, timedelta

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_POST

from .cycle import MIN_CYCLE, AutoDays, analyse, days_to_mark, group_periods
from .models import CycleDay, CycleSettings

FLOWS = ["light", "medium", "heavy"]
SYMPTOMS = ["cramps", "headache", "bloating", "back pain", "tender breasts", "acne", "fatigue", "cravings", "nausea", "insomnia"]
MOODS = ["happy", "calm", "energetic", "sensitive", "sad", "irritable", "anxious"]
MAX_DATES = 400
MARKED = {"is_period": True, "is_auto": False, "no_period": False}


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


def _mark_expected(user, settings, today):
    """Mark expected period days once they arrive, so the user only has to correct them."""
    days = list(CycleDay.objects.filter(user=user))
    for day in days_to_mark(
            [d.date for d in days if d.is_period and not d.is_auto], [d.date for d in days if d.is_period and d.is_auto],
            [d.date for d in days if d.no_period], today, settings.cycle_length, settings.period_length):
        CycleDay.objects.update_or_create(user=user, date=day, defaults={"is_period": True, "is_auto": True})


def _replace_guesses(user, added):
    """When the user logs a real period, unmark automatic ones less than a short cycle away."""
    rows = CycleDay.objects.filter(user=user, is_period=True)
    auto = AutoDays(rows.filter(is_auto=True).values_list("date", flat=True),
                    rows.filter(is_auto=False).values_list("date", flat=True))
    for start, end in group_periods(auto):
        touching = any(start - timedelta(days=1) <= d <= end + timedelta(days=1) for d in added)
        near = any(abs((d - start).days) < MIN_CYCLE for d in added)
        if near and not touching:
            rows.filter(date__range=(start, end), is_auto=True).update(is_period=False, is_auto=False, flow="")


def _confirm(user, changed):
    """A period the user corrected is theirs, including the days they left as they were."""
    rows = CycleDay.objects.filter(user=user, is_period=True)
    for start, end in group_periods(rows.values_list("date", flat=True)):
        if any(start - timedelta(days=1) <= d <= end + timedelta(days=1) for d in changed):
            rows.filter(date__range=(start, end)).update(is_auto=False)


def cycle_data(user, today):
    settings, _ = CycleSettings.objects.get_or_create(user=user)
    _mark_expected(user, settings, today)
    days = list(CycleDay.objects.filter(user=user))
    data = analyse([d.date for d in days if d.is_period], today, settings.cycle_length, settings.period_length,
                   [d.date for d in days if d.is_period and d.is_auto])
    data["settings"] = {"cycle_length": settings.cycle_length, "period_length": settings.period_length}
    data["days"] = {
        d.date.isoformat(): {
            "period": d.is_period, "flow": d.flow, "symptoms": d.symptoms, "moods": d.moods, "note": d.note,
            "auto": d.is_auto,
        } for d in days if d.is_period or d.symptoms or d.moods or d.note
    }
    return data


def _clear_empty(user):
    CycleDay.objects.filter(user=user, is_period=False, symptoms=[], moods=[], note="", no_period=False).delete()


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
        CycleDay.objects.update_or_create(user=user, date=day, defaults=MARKED)
    CycleDay.objects.filter(user=user, date__in=remove).update(is_period=False, is_auto=False, no_period=True, flow="")
    _replace_guesses(user, add)
    _confirm(user, add | remove)

    # The user saw the day after the period and left it empty: that is where it ended
    marked = CycleDay.objects.filter(user=user, is_period=True).values_list("date", flat=True)
    for _, end in group_periods(marked):
        after = end + timedelta(days=1)
        if end in add and after <= today:
            CycleDay.objects.update_or_create(user=user, date=after, defaults={"no_period": True})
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
    was_period = CycleDay.objects.filter(user=user, date=day, is_period=True).exists()
    refused = CycleDay.objects.filter(user=user, date=day, no_period=True).exists()
    CycleDay.objects.update_or_create(user=user, date=day, defaults={
        "is_period": is_period,
        "is_auto": False,
        "no_period": not is_period and (was_period or refused),
        "flow": flow if is_period else "",
        "symptoms": _choices(payload.get("symptoms", []), SYMPTOMS),
        "moods": _choices(payload.get("moods", []), MOODS),
        "note": note.strip(),
    })
    if is_period:
        _replace_guesses(user, {day})
    if is_period != was_period:
        _confirm(user, {day})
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
