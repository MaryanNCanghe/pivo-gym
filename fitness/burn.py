"""Estimated calories burned: MET (effort) x body weight x hours."""
from .models import WorkoutSession

DEFAULT_WEIGHT = 65  # kg, until the user fills in their own
KCAL_PER_STEP_KG = 0.00057   # walking: about 40 kcal per 1,000 steps at 70 kg
DEFAULT_MET = 5      # a workout of unknown kind

# Typical effort for each category of the video library
VIDEO_MET = {
    "hiit": 7.5, "full-body": 6, "full-workout": 6, "equipment": 5, "glutes": 5, "upper": 4,
    "core": 3.5, "yoga": 2.8, "stretch": 2.3,
}


def _weight(user):
    return user.profile.weight or DEFAULT_WEIGHT


def calories(user, minutes):
    return round(DEFAULT_MET * _weight(user) * minutes / 60)


def per_step(user):
    return round(KCAL_PER_STEP_KG * _weight(user), 5)


def video_rates(user):
    """Calories per minute for each video category, for the live count in the player."""
    return {category: met * _weight(user) / 60 for category, met in VIDEO_MET.items()}


def session_calories(session):
    """What was saved with the session, or an estimate for sessions from before calories existed."""
    return session.calories or calories(session.user, session.duration_minutes)


def burned_on(user, date, summary):
    """Everything burned that day. Apple Health may include the workouts and steps, so never add them to it."""
    workouts = WorkoutSession.objects.filter(user=user, date=date, duration_minutes__gt=0).select_related("user__profile")
    steps = summary.steps * per_step(user) if summary else 0
    return max(summary.active_calories if summary else 0, sum(map(session_calories, workouts)) + round(steps))
