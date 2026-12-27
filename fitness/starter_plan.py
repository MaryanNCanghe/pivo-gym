"""The 4-day plan that every new user gets in her workouts when she first fills in her profile."""
from django.db import transaction

from . import openreps
from .models import CustomExercise, ExerciseSet, Workout, WorkoutExercise

# (workout, days, [(name in the exercise library, sets, reps)]). Reps are the low end of each range.
PLAN = [
    ("Day 1 — Back + Biceps", ["Mon"], [
        ("Wide-Grip Lat Pulldown", 3, 8),
        ("Seated Cable Rows", 3, 8),
        ("Face Pull", 3, 12),
        ("Straight-Arm Pulldown", 3, 10),
        ("Dumbbell Bicep Curl", 3, 10),
    ]),
    ("Day 2 — Glutes + Quads", ["Tue"], [
        ("Barbell Hip Thrust", 4, 5),
        ("Barbell Squat", 3, 6),
        ("Dumbbell Rear Lunge", 3, 8),
        ("Stiff-Legged Barbell Deadlift", 3, 5),
        ("Thigh Abductor", 3, 12),
    ]),
    ("Day 3 — Shoulders + Triceps", ["Thu"], [
        ("Standing Military Press", 3, 8),
        ("Side Lateral Raise", 4, 12),
        ("Upright Barbell Row", 3, 10),
        ("Front Two-Dumbbell Raise", 2, 12),
        ("Triceps Pushdown", 3, 10),
    ]),
    ("Day 4 — Glutes + Hamstrings", ["Sat"], [
        ("Barbell Hip Thrust", 3, 8),
        ("Romanian Deadlift", 3, 8),
        ("Split Squat with Dumbbells", 3, 8),
        ("Plie Dumbbell Squat", 3, 8),
        ("Hyperextensions (Back Extensions)", 3, 10),
    ]),
]


@transaction.atomic
def add_for(user):
    """Give the plan to a user who has no workouts yet. The weights are left for her to fill in."""
    if Workout.objects.filter(user=user).exists():
        return
    names = {name for _, _, exercises in PLAN for name, _, _ in exercises}
    library = {ex.name: ex for ex in CustomExercise.objects.filter(name__in=names)}
    for title, days, exercises in reversed(PLAN):   # the Workouts page shows the newest first
        workout = Workout.objects.create(user=user, name=title, days=days)
        for name, sets, reps in exercises:
            ex = library.get(name)
            saved = WorkoutExercise.objects.create(
                workout=workout, name=name,
                api_id=ex.external_id if ex else "",
                category=ex.body_part if ex else "",
                target=ex.target if ex else "",
                equipment=ex.equipment if ex else "",
                media_url=openreps.media(ex.external_id)["animation"] if ex else "",
            )
            ExerciseSet.objects.bulk_create(ExerciseSet(exercise=saved, reps=reps) for _ in range(sets))
