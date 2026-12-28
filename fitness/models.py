from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone
from django.db.models import Sum

from .recipe_photos import photo_url

OBJECTIVE_CHOICES = [
    ("lose", "Lose Weight"),
    ("gain", "Gain Weight"),
    ("maintain", "Maintain Weight"),
]

GENDER_CHOICES = [
    ("female", "Female"),
    ("male", "Male"),
]

def today_localdate():
    return timezone.localdate()

class Profile(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    # No longer asked or used: the app is only for women
    gender = models.CharField(max_length=10, choices=GENDER_CHOICES, null=True, blank=True)
    age = models.PositiveIntegerField(null=True, blank=True)
    weight = models.FloatField(null=True, blank=True)
    height = models.FloatField(null=True, blank=True)
    objective = models.CharField(max_length=10, choices=OBJECTIVE_CHOICES, default="maintain")
    avatar = models.ImageField(upload_to="avatars/", null=True, blank=True)

    def __str__(self):
        return f"{self.user} Profile"


class ProgressPhoto(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    photo = models.ImageField(upload_to="progress/%Y/%m/")
    note = models.CharField(max_length=200, blank=True)
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-uploaded_at"]

    def __str__(self):
        return f"{self.user} progress photo {self.uploaded_at:%Y-%m-%d}"

class DailyGoal(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    calories = models.PositiveIntegerField(default=2200)
    protein_g = models.PositiveIntegerField(default=150)
    carbs_g = models.PositiveIntegerField(default=250)
    fat_g = models.PositiveIntegerField(default=70)
    steps = models.PositiveIntegerField(default=10000)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Goals({self.user}) kc:{self.calories} P:{self.protein_g} C:{self.carbs_g} F:{self.fat_g} steps:{self.steps}"

class DailySummary(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    date = models.DateField()
    calories = models.PositiveIntegerField(default=0)
    protein_g = models.FloatField(default=0)
    carbs_g = models.FloatField(default=0)
    fat_g = models.FloatField(default=0)
    steps = models.PositiveIntegerField(default=0)
    active_calories = models.PositiveIntegerField(default=0)   # burned, from Apple Health; 0 when unknown

    class Meta:
        unique_together = ("user", "date")

    def __str__(self):
        return f"Summary({self.user}, {self.date}) kc:{self.calories} P:{self.protein_g} C:{self.carbs_g} F:{self.fat_g} steps:{self.steps}"

class MealEntry(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    created_at = models.DateTimeField(default=timezone.now)
    name = models.CharField(max_length=255)

    calories = models.PositiveIntegerField(default=0)
    protein_g = models.FloatField(default=0)
    carbs_g = models.FloatField(default=0)
    fat_g = models.FloatField(default=0)

    logged_at = models.DateTimeField(default=timezone.now)
    date = models.DateField(default=today_localdate)

    class Meta:
        ordering = ['-logged_at', '-created_at']

    def __str__(self):
        return f"Meal({self.user}, {self.name}, {self.calories} kcal)"

class StepSample(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    start = models.DateTimeField()
    end = models.DateTimeField()
    steps = models.PositiveIntegerField(default=0)
    source = models.CharField(max_length=64, default="manual")

    def __str__(self):
        return f"Steps({self.user}, {self.steps} @ {self.start}–{self.end}, src:{self.source})"

def set_day_steps(user, steps, source="manual", add=False):
    """Set today's steps from one source, or add to them."""
    now = timezone.localtime()
    sample = StepSample.objects.filter(user=user, source=source, start__date=now.date()).first()
    if sample is None:
        midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
        StepSample.objects.create(user=user, source=source, start=midnight, end=now, steps=steps)
    else:
        StepSample.objects.filter(pk=sample.pk).update(
            end=now, steps=models.F("steps") + steps if add else steps)


class StepSyncKey(models.Model):
    """Lets a Shortcut on the user's iPhone send steps without logging in."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="step_sync")
    key_hash = models.CharField(max_length=64, unique=True)
    time_zone = models.CharField(max_length=64, default="UTC")
    last_synced = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return f"Step sync for {self.user}"


class VisitDay(models.Model):
    """A day on which the user opened the app."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="visit_days")
    date = models.DateField()

    class Meta:
        ordering = ["date"]
        unique_together = ("user", "date")

    def __str__(self):
        return f"Visit({self.user_id}, {self.date})"


def update_today_summary(user, date=None):
    if date is None:
        date = timezone.localdate()
    today = date
    summary, _ = DailySummary.objects.get_or_create(user=user, date=today)

    agg = MealEntry.objects.filter(user=user, date=today).aggregate(
        kc=Sum("calories"), p=Sum("protein_g"), c=Sum("carbs_g"), f=Sum("fat_g")
    )
    summary.calories = agg["kc"] or 0
    summary.protein_g = agg["p"] or 0
    summary.carbs_g = agg["c"] or 0
    summary.fat_g = agg["f"] or 0

    # Apple Health already includes steps typed in or counted here, so never add the two
    samples = StepSample.objects.filter(user=user, start__date=today)
    apple = samples.filter(source="apple_health").aggregate(s=Sum("steps"))["s"] or 0
    own = samples.exclude(source="apple_health").aggregate(s=Sum("steps"))["s"] or 0
    summary.steps = max(apple, own)

    summary.save()
    return summary

class Workout(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    name = models.CharField(max_length=120)
    days = models.JSONField(default=list)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name

class WorkoutExercise(models.Model):
    workout = models.ForeignKey(Workout, related_name="exercises", on_delete=models.CASCADE)

    api_id = models.CharField(max_length=120)
    name = models.CharField(max_length=120)
    category = models.CharField(max_length=80, blank=True)
    target = models.CharField(max_length=80, blank=True)
    equipment = models.CharField(max_length=80, blank=True)
    media_url = models.URLField(blank=True)

    def __str__(self):
        return f"{self.name}"

class ExerciseSet(models.Model):
    exercise = models.ForeignKey(WorkoutExercise, related_name="sets", on_delete=models.CASCADE)
    reps = models.IntegerField(default=0)
    reps_max = models.PositiveIntegerField(default=0)   # the top of a range like 8–12; 0 when there is none
    minutes = models.FloatField(default=0)
    weight_value = models.FloatField(default=0)
    weight_unit = models.CharField(max_length=5, default="kg")

    def __str__(self):
        return f"{self.reps} reps"

GOAL_CHOICES = [
    ("gain", "Gain Weight"),
    ("maintain", "Maintain"),
    ("lose", "Lose Weight"),
]

MEAL_TYPE_CHOICES = [
    ("breakfast", "Breakfast"),
    ("lunch", "Lunch"),
    ("dinner", "Dinner"),
    ("snack", "Snack"),
    ("pre_training", "Pre-Training"),
    ("post_training", "Post-Training"),
]


class Recipe(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE)
    name = models.CharField(max_length=200)
    goal = models.CharField(max_length=20, choices=GOAL_CHOICES, blank=True)
    meal_type = models.CharField(max_length=20, choices=MEAL_TYPE_CHOICES)
    description = models.TextField(blank=True)
    ingredients = models.TextField(blank=True)
    instructions = models.TextField(blank=True)
    calories = models.PositiveIntegerField(default=0)
    protein_g = models.FloatField(default=0)
    carbs_g = models.FloatField(default=0)
    fat_g = models.FloatField(default=0)
    image = models.ImageField(upload_to="recipes/", null=True, blank=True)
    is_default = models.BooleanField(default=False)
    # Users who added this built-in recipe to their book
    saved_by = models.ManyToManyField(settings.AUTH_USER_MODEL, blank=True, related_name="saved_recipes")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["goal", "meal_type", "name"]

    def __str__(self):
        return f"{self.name} ({self.goal or 'any'})"

    @property
    def cover_url(self):
        """The uploaded photo, else the stock photo of a built-in recipe, else empty."""
        if self.image:
            return self.image.url
        return photo_url(self.name) if self.is_default else ""


class WorkoutSession(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    name = models.CharField(max_length=120, default="Workout")
    date = models.DateField(default=timezone.localdate)
    duration_minutes = models.PositiveIntegerField(default=0)
    calories = models.PositiveIntegerField(default=0)   # burned, estimated
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date",]

    def __str__(self):
        return f"{self.user} session on {self.date}"


class Post(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='posts')
    content = models.TextField(blank=True)
    image = models.FileField(upload_to='posts/', blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    likes = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name='liked_posts', blank=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Post({self.user}, {self.created_at:%Y-%m-%d})"


class Comment(models.Model):
    post = models.ForeignKey(Post, on_delete=models.CASCADE, related_name='comments')
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='post_comments')
    # The comment this one answers
    parent = models.ForeignKey('self', on_delete=models.CASCADE, null=True, blank=True, related_name='replies')
    content = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f"Comment({self.user} on Post {self.post_id})"


class Notification(models.Model):
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='notifications')
    # Replies have a sender and a post; reminders have a text and a link instead
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, null=True, blank=True,
                               related_name='sent_notifications')
    post = models.ForeignKey(Post, on_delete=models.CASCADE, null=True, blank=True)
    text = models.CharField(max_length=200, blank=True)
    url = models.CharField(max_length=200, blank=True)
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Notification({self.recipient} from {self.sender or 'Pivo'})"


class Challenge(models.Model):
    creator = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='created_challenges')
    title = models.CharField(max_length=120)
    description = models.TextField(blank=True)
    end_date = models.DateField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return self.title


class ChallengeParticipant(models.Model):
    challenge = models.ForeignKey(Challenge, on_delete=models.CASCADE, related_name='participations')
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ('challenge', 'user')


class CustomExercise(models.Model):
    name = models.CharField(max_length=200, db_index=True)
    body_part = models.CharField(max_length=100, blank=True, db_index=True)
    equipment = models.CharField(max_length=100, blank=True, db_index=True)
    target = models.CharField(max_length=100, blank=True)
    secondary_muscles = models.JSONField(default=list, blank=True)
    instructions = models.JSONField(default=list, blank=True)
    level = models.CharField(max_length=50, blank=True)
    force = models.CharField(max_length=50, blank=True)
    mechanic = models.CharField(max_length=50, blank=True)
    category = models.CharField(max_length=100, blank=True)
    external_id = models.CharField(max_length=50, blank=True, unique=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class StoredFile(models.Model):
    """Stores uploaded files as base64 in PostgreSQL — no external storage needed."""
    name = models.CharField(max_length=255, unique=True, db_index=True)
    content_type = models.CharField(max_length=100, default="application/octet-stream")
    data = models.TextField()  # base64-encoded bytes
    uploaded_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name



class CycleSettings(models.Model):
    """Starting values used until there are enough logged cycles to average."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='cycle_settings')
    cycle_length = models.PositiveSmallIntegerField(default=28)
    period_length = models.PositiveSmallIntegerField(default=5)


class CycleDay(models.Model):
    """What a user logged for one day of their cycle."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='cycle_days')
    date = models.DateField()
    is_period = models.BooleanField(default=False)
    is_auto = models.BooleanField(default=False)     # marked by the forecast, not yet touched by the user
    no_period = models.BooleanField(default=False)   # unmarked by the user, so never mark it automatically
    flow = models.CharField(max_length=10, blank=True)
    symptoms = models.JSONField(default=list, blank=True)
    moods = models.JSONField(default=list, blank=True)
    note = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ['date']
        unique_together = ('user', 'date')

    def __str__(self):
        return f"CycleDay({self.user_id}, {self.date})"


class Reminder(models.Model):
    WATER, WORKOUT, MEDICATION = "water", "workout", "medication"
    KINDS = [(WATER, "Water"), (WORKOUT, "Workout"), (MEDICATION, "Medication")]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reminders")
    kind = models.CharField(max_length=12, choices=KINDS)
    name = models.CharField(max_length=80, blank=True)
    time = models.TimeField()
    days = models.JSONField(default=list)   # "Mon"...; workout reminders use the workout plan instead
    sound = models.CharField(max_length=20, blank=True)
    enabled = models.BooleanField(default=True)
    time_zone = models.CharField(max_length=64, default="UTC")
    last_sent = models.DateField(null=True, blank=True)
    last_listed = models.DateField(null=True, blank=True)   # under the bell in the app
    rings = models.PositiveSmallIntegerField(default=0)     # notifications sent for the last_sent day
    last_ring = models.DateTimeField(null=True, blank=True)
    done_on = models.DateField(null=True, blank=True)       # the user tapped Done, so stop repeating

    class Meta:
        ordering = ["time", "pk"]

    def __str__(self):
        return f"Reminder({self.user_id}, {self.kind}, {self.time:%H:%M})"


class PushSubscription(models.Model):
    """A phone or browser that receives a user's notifications."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="push_subscriptions")
    endpoint = models.CharField(max_length=1000, unique=True)
    p256dh = models.CharField(max_length=200)
    auth = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True)


class PushKey(models.Model):
    """The key that identifies this server to push services. One row, created automatically."""
    private_pem = models.TextField()


class ChatGroup(models.Model):
    """A group chat that any user can open and others can join, known by its #tag."""
    tag = models.CharField(max_length=30, unique=True)   # lowercase, without the #
    description = models.CharField(max_length=140, blank=True)
    # The group goes on when its creator deletes their account
    creator = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="created_groups")
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"#{self.tag}"


class GroupMember(models.Model):
    group = models.ForeignKey(ChatGroup, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="group_memberships")
    last_read = models.PositiveBigIntegerField(default=0)   # id of the newest message seen

    class Meta:
        unique_together = ("group", "user")


class GroupMessage(models.Model):
    group = models.ForeignKey(ChatGroup, on_delete=models.CASCADE, related_name="messages")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="group_messages")
    text = models.TextField(max_length=1000, blank=True)   # may be empty when there is a picture
    image = models.FileField(upload_to="groups/", blank=True)
    image_width = models.PositiveSmallIntegerField(default=0)
    image_height = models.PositiveSmallIntegerField(default=0)
    reply_to = models.ForeignKey("self", on_delete=models.SET_NULL, null=True, blank=True, related_name="replies")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class WeightEntry(models.Model):
    """The body weight on a day."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    date = models.DateField()
    kg = models.FloatField()

    class Meta:
        unique_together = ("user", "date")


class LiftLog(models.Model):
    """The heaviest set of an exercise, from the day its weight changed. Kept by name, as editing a workout makes its exercises anew."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    name = models.CharField(max_length=120)
    date = models.DateField()
    kg = models.FloatField(default=0)
    reps = models.PositiveIntegerField()

    class Meta:
        unique_together = ("user", "name", "date")


class Fast(models.Model):
    """One fast, from the last food to the next. `end` is empty while it is running."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="fasts")
    start = models.DateTimeField()
    end = models.DateTimeField(null=True, blank=True)
    goal_hours = models.PositiveSmallIntegerField(default=14)
    planned_end = models.DateTimeField(null=True, blank=True)   # typed by the user, instead of the plan's hours
    announced = models.BooleanField(default=False)   # the user was told that the goal is reached

    class Meta:
        ordering = ["-start"]
        constraints = [models.UniqueConstraint(
            fields=["user"], condition=models.Q(end=None), name="one_running_fast")]

    @property
    def goal_at(self):
        return self.planned_end or self.start + timedelta(hours=self.goal_hours)
