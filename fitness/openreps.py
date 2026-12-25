"""Female 3D exercise animations by OpenReps (CC BY 4.0), https://github.com/murillowelsi/openreps"""
import json
from pathlib import Path

from django.conf import settings

# CustomExercise.external_id -> OpenReps id, only where it is clearly the same movement
MATCHES = json.loads((Path(__file__).parent / "fixtures" / "openreps_matches.json").read_text())


def media(external_id):
    """Addresses of the still image and the animation, empty when there is no match."""
    match = MATCHES.get(external_id)
    base = f"{settings.OPENREPS_MEDIA}/female"
    return {
        "still": f"{base}/still/{match}.png" if match else "",
        "animation": f"{base}/small/{match}.webp" if match else "",
    }


def animations_by_name(names):
    """{exercise name: address of its animation}, for exercises saved in workouts."""
    from .models import CustomExercise
    found = CustomExercise.objects.filter(name__in=names)
    return {name: media(external_id)["animation"] for name, external_id in found.values_list("name", "external_id")}
