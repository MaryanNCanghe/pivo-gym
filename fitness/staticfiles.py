"""Lets browsers keep design files for a year: their address changes whenever their content does."""
import hashlib
import os
from functools import lru_cache

from django.conf import settings
from django.contrib.staticfiles import finders
from django.contrib.staticfiles.storage import staticfiles_storage
from whitenoise.storage import CompressedStaticFilesStorage

YEAR = 365 * 24 * 3600


@lru_cache(maxsize=None)
def version(name):
    """Short fingerprint of a collected file, or "" when there is none."""
    try:
        with staticfiles_storage.open(name) as f:
            return hashlib.md5(f.read(), usedforsecurity=False).hexdigest()[:10]
    except (OSError, ValueError):
        return ""


def changed(name):
    """While developing: when the file was last saved, so browsers never mix old and new files."""
    path = finders.find(name)
    return str(int(os.path.getmtime(path))) if path else ""


class VersionedStaticFilesStorage(CompressedStaticFilesStorage):
    def url(self, name):
        url = super().url(name)
        v = "" if not name else changed(name) if settings.DEBUG else version(name)
        return f"{url}?v={v}" if v else url


class StaticCacheMiddleware:
    """Goes before WhiteNoise, which would have every file checked again after a minute."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if response.status_code == 200 and request.path.startswith(settings.STATIC_URL):
            name = request.path.removeprefix(settings.STATIC_URL)
            # The fingerprint must match, or a page from a newer version could store this older file
            if name.startswith("fonts/") or request.GET.get("v") and request.GET["v"] == version(name):
                response["Cache-Control"] = f"public, max-age={YEAR}, immutable"
                response["Vercel-CDN-Cache-Control"] = f"max-age={YEAR}"
        return response
