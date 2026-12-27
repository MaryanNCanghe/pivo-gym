"""What changes over time: the weights lifted in each exercise, and the body weight."""
from datetime import timedelta

from django.utils import timezone

from .models import LiftLog, WeightEntry


def record_weight(user, kg, before=None, date=None):
    """Keep the body weight of a day, today if not given. A second change for the same day replaces the first.
    `before` is the weight in the profile until now."""
    date = date or timezone.localdate()
    joined = timezone.localdate(user.date_joined)
    if before and before != kg and joined < date and not WeightEntry.objects.filter(user=user).exists():
        # The weight she began with, so the first change has something to compare with
        WeightEntry.objects.create(user=user, date=joined, kg=before)
    WeightEntry.objects.update_or_create(user=user, date=date, defaults={"kg": kg})


def weight_by_day(user, start, days, now):
    """The body weight on each day: the last one known then, or the first one known before that."""
    entries = list(WeightEntry.objects.filter(user=user).order_by("date").values_list("date", "kg"))
    known, rest, line = (entries[0][1] if entries else now), entries, []
    for day in (start + timedelta(days=i) for i in range(days)):
        while rest and rest[0][0] <= day:
            known, rest = rest[0][1], rest[1:]
        line.append(known)
    return line


def weight_points(user, start, days):
    """The body weight on the days it was entered, None on the others. The first day also gets the last one before it."""
    entries = dict(WeightEntry.objects.filter(user=user).order_by("date").values_list("date", "kg"))
    points = [entries.get(start + timedelta(days=i)) for i in range(days)]
    if points[0] is None:
        points[0] = next((kg for day, kg in reversed(entries.items()) if day < start), None)
    return points


def weight_history(user, limit=8):
    """The newest weights first, each with the change since the one before."""
    entries = list(WeightEntry.objects.filter(user=user).order_by("-date")[:limit + 1])
    for entry, before in zip(entries, entries[1:]):
        entry.change = round(entry.kg - before.kg, 1)
    return entries[:limit]


def heaviest_sets(workout):
    """{exercise name: (kg, reps) of its heaviest set}, for the exercises done with a weight."""
    found = {}
    for ex in workout.exercises.prefetch_related("sets"):
        best = max(((s.weight_value, s.reps) for s in ex.sets.all() if s.weight_value and s.reps), default=None)
        if best:
            found[ex.name] = max(best, found.get(ex.name, best))
    return found


def record_lifts(workout, before):
    """Keep the new weights of a workout that was just edited. `before` is its heaviest_sets() until then."""
    today = timezone.localdate()
    started = timezone.localdate(workout.created_at)
    for name, (kg, reps) in heaviest_sets(workout).items():
        old = before.get(name)
        if old and old[0] == kg:
            continue
        logs = LiftLog.objects.filter(user=workout.user, name=name)
        if old and started < today and not logs.exists():
            # The weight it began with, so the first change has something to compare with
            LiftLog.objects.create(user=workout.user, name=name, date=started, kg=old[0], reps=old[1])
        logs.update_or_create(user=workout.user, name=name, date=today, defaults={"kg": kg, "reps": reps})


def lifts_by_name(user, names, limit=4):
    """{exercise name: its newest weights first}"""
    found = {}
    for log in LiftLog.objects.filter(user=user, name__in=names, kg__gt=0).order_by("-date"):
        logs = found.setdefault(log.name, [])
        if len(logs) < limit:
            logs.append({"date": log.date.isoformat(), "kg": log.kg})
    return found
