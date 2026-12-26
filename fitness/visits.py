"""Remembers the days each user opened the app, for the calendar on the home page."""
import json
from datetime import date

from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_POST

from .models import VisitDay

MAX_DATES = 2000


class VisitMiddleware:
    """Records today's visit. Needs the user's time zone, so it runs after UserTimezoneMiddleware."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        # Without the cookie the day is unknown; the page's next request will have it
        if "tz" in request.COOKIES and request.user.is_authenticated:
            today = timezone.localdate().isoformat()
            if request.session.get("visit") != today:
                VisitDay.objects.get_or_create(user=request.user, date=today)
                request.session["visit"] = today
        return self.get_response(request)


@login_required
@require_POST
def visits(request):
    """All visited days. Also takes days that older versions kept only in the browser."""
    try:
        sent = json.loads(request.body)["dates"][:MAX_DATES]
        days = {date.fromisoformat(d) for d in sent}
    except (ValueError, KeyError, TypeError):
        return JsonResponse({"error": "Invalid dates"}, status=400)

    today = timezone.localdate()
    VisitDay.objects.bulk_create(
        [VisitDay(user=request.user, date=d) for d in days if d <= today], ignore_conflicts=True)
    dates = VisitDay.objects.filter(user=request.user).values_list("date", flat=True)
    return JsonResponse({"dates": [d.isoformat() for d in dates]})
