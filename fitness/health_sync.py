"""Receives the day's steps from Apple Health, sent by a Shortcut on the user's iPhone."""
import hashlib
import json
import re
import secrets
from pathlib import Path

from django.contrib.auth.decorators import login_required
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from .models import StepSyncKey, set_day_steps, update_today_summary
from .timezones import parse_zone

MAX_STEPS = 150_000
MAX_CALORIES = 20_000

# The shortcut's iCloud link, which opens straight in the Shortcuts app.
# While empty, the signed file made by tools/build_shortcut.py is offered instead.
SHORTCUT_LINK = ""
SHORTCUT_FILE = Path(__file__).parent / "shortcuts" / "pivo-walk.bin"   # a signed .shortcut; files of that type kept vanishing from the folder


def page_context(request):
    """What the step counter needs to know about the user's Apple Health link."""
    link = StepSyncKey.objects.filter(user=request.user).first()
    zone = timezone.get_current_timezone_name()
    if link and "tz" in request.COOKIES and link.time_zone != zone:  # the user travelled
        link.time_zone = zone
        link.save(update_fields=["time_zone"])
    return {"steps_synced": link and link.last_synced, "shortcut_link": SHORTCUT_LINK, "shortcut_page": reverse("get_shortcut")}


def _hash(key):
    return hashlib.sha256(key.encode()).hexdigest()


def parse_steps(value):
    """Whole steps from a number, or from text such as "5,432", "5 432 count" or "5432.7"."""
    if isinstance(value, bool) or value is None:
        raise ValueError
    if isinstance(value, str):
        value = re.sub(r"[^\d.,-]", "", value)
        if re.fullmatch(r"\d{1,3}([.,]\d{3})+", value):  # thousands separators
            value = re.sub(r"[.,]", "", value)
        value = value.replace(",", ".")
    try:
        steps = float(value)
    except (TypeError, ValueError):
        raise ValueError
    if not 0 <= steps <= MAX_STEPS:
        raise ValueError
    return round(steps)


def parse_calories(value):
    """Active calories, or None: shortcuts from before calories, and phones without any, send none."""
    try:
        calories = parse_steps(value)
    except ValueError:
        return None
    return calories if calories <= MAX_CALORIES else None


@login_required
@require_POST
def create_key(request):
    """Issue a new key. It is shown once; only its hash is stored, and any older key stops working."""
    key = "pivo_" + secrets.token_urlsafe(24)  # the shortcut looks for this prefix
    StepSyncKey.objects.update_or_create(user=request.user, defaults={
        "key_hash": _hash(key),
        "time_zone": timezone.get_current_timezone_name(),
        "last_synced": None,
    })
    return JsonResponse({"key": key})


@login_required
@require_POST
def delete_key(request):
    StepSyncKey.objects.filter(user=request.user).delete()
    return JsonResponse({"ok": True})


@require_GET
def shortcut_page(request):
    # Public: Safari doesn't share the home-screen app's login
    return render(request, "fitness/get-shortcut.html", {"shortcut_file": reverse("steps_shortcut")})


@require_GET
def shortcut_file(request):
    # Shortcuts names it after the file, and Connect opens it by that name
    return HttpResponse(SHORTCUT_FILE.read_bytes(), content_type="application/octet-stream",
                        headers={"Content-Disposition": 'attachment; filename="PivoWalk.shortcut"'})


def _reply(text, status=200):
    # Plain text, because the Shortcut shows it as a notification
    return HttpResponse(text, status=status, content_type="text/plain; charset=utf-8")


@csrf_exempt  # the secret key identifies the sender; no cookies are used
@require_POST
def sync_steps(request):
    try:
        data = json.loads(request.body)
        key = data["key"].strip()
    except (ValueError, KeyError, TypeError, AttributeError):
        return _reply("Not connected. Open Pivo and tap Connect your steps.", 400)

    link = StepSyncKey.objects.select_related("user").filter(key_hash=_hash(key)).first()
    if link is None or not link.user.is_active:
        return _reply("Not connected. Open Pivo and tap Connect your steps.", 403)

    try:
        steps = parse_steps(data.get("steps"))
    except ValueError:
        return _reply("Pivo didn't get a step count. Unlock your iPhone and try again.", 400)

    with timezone.override(parse_zone(link.time_zone)):
        set_day_steps(link.user, steps, source="apple_health")
        summary = update_today_summary(link.user)
        calories = parse_calories(data.get("calories"))
        if calories:
            summary.active_calories = calories
            summary.save(update_fields=["active_calories"])
    link.last_synced = timezone.now()
    link.save(update_fields=["last_synced"])
    burned = f" · {summary.active_calories:,} kcal burned" if summary.active_calories else ""
    return _reply(f"{summary.steps:,} steps today in Pivo{burned}")
