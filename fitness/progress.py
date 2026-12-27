"""What changes over time: the weights lifted in each exercise, and the body weight."""
from datetime import timedelta

from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_POST

from .models import LiftLog, WeightEntry, WorkoutExercise


def record_weight(user, kg):
    """Keep today's body weight. A second change on the same day replaces the first."""
    WeightEntry.objects.update_or_create(user=user, date=timezone.localdate(), defaults={"kg": kg})


def weight_by_day(user, start, days, now):
    """The body weight on each day: the last one known then, or the first one known before that."""
    entries = list(WeightEntry.objects.filter(user=user).order_by("date").values_list("date", "kg"))
    known, rest, line = (entries[0][1] if entries else now), entries, []
    for day in (start + timedelta(days=i) for i in range(days)):
        while rest and rest[0][0] <= day:
            known, rest = rest[0][1], rest[1:]
        line.append(known)
    return line


def weight_history(user, limit=8):
    """The newest weights first, each with the change since the one before."""
    entries = list(WeightEntry.objects.filter(user=user).order_by("-date")[:limit + 1])
    for entry, before in zip(entries, entries[1:]):
        entry.change = round(entry.kg - before.kg, 1)
    return entries[:limit]


def lifts_by_name(user, names, limit=5):
    """{exercise name: its newest logs first}"""
    found = {}
    for log in LiftLog.objects.filter(user=user, name__in=names).order_by("-date"):
        logs = found.setdefault(log.name, [])
        if len(logs) < limit:
            logs.append({"date": log.date.isoformat(), "kg": log.kg, "reps": log.reps})
    return found


@login_required
@require_POST
def log_lift(request):
    from .views import _json_object, _number
    try:
        data = _json_object(request)
        name = str(data.get("name") or "")
        kg = round(_number(data.get("kg"), maximum=1000), 2)
        reps = _number(data.get("reps"), cast=int, maximum=1000)
        if not reps:
            raise ValueError("Enter how many reps you did.")
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    if not WorkoutExercise.objects.filter(workout__user=request.user, name=name).exists():
        return JsonResponse({"error": "This exercise is not in your workouts."}, status=404)
    LiftLog.objects.update_or_create(
        user=request.user, name=name, date=timezone.localdate(), defaults={"kg": kg, "reps": reps})
    return JsonResponse({"lifts": lifts_by_name(request.user, [name])[name]})
