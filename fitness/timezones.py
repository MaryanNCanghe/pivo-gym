"""Makes "today" follow the user's clock instead of UTC."""
from urllib.parse import unquote
from zoneinfo import ZoneInfo

from django.utils import timezone


def parse_zone(name):
    """The named time zone, or None if it doesn't exist."""
    try:
        return ZoneInfo(name)
    except (KeyError, ValueError, OSError):  # unknown name, bad characters, directory
        return None


class UserTimezoneMiddleware:
    """Uses the time zone the browser reports in the "tz" cookie (set in script.js)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        zone = parse_zone(unquote(request.COOKIES.get("tz", "")))
        with timezone.override(zone):  # None means the default, UTC
            return self.get_response(request)
