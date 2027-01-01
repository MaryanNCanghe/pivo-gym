from .models import Profile
from collections import Counter
from datetime import datetime, timedelta
import json
import os
import urllib.parse
from django.conf import settings
from django.db import models
from django.db.models import Q, Sum

from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.decorators import login_required
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.views.decorators.csrf import ensure_csrf_cookie
from django.http import (
    HttpRequest, HttpResponse, JsonResponse, HttpResponseBadRequest
)
from django.shortcuts import render, redirect
from django.urls import reverse
from django.utils import timezone
from django.utils.formats import date_format
from django.utils.timezone import localdate
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_POST

from . import burn, foods, groups, health_sync, openreps, progress, reminders, search, starter_plan, topics
from .utils import get_daily_goal, profile_complete
from .models import (
    MealEntry, DailyGoal, DailySummary, Recipe, set_day_steps, update_today_summary,
    WorkoutSession, Workout, WorkoutExercise, ExerciseSet, Post, Comment,
    Notification, Challenge, ChallengeParticipant, ChatGroup,
)

def _number(value, default=0, cast=float, maximum=1_000_000):
    """Parse user input as a non-negative number; blank gives default, junk raises ValueError."""
    if value is None or value == "":
        return default
    try:
        number = float(str(value).replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError("Please enter valid numbers.")
    if not 0 <= number <= maximum:  # also rejects NaN and infinity
        raise ValueError("Please enter valid numbers.")
    return cast(number)


def _int_param(request, name, default):
    try:
        return max(1, int(request.GET.get(name, default)))
    except ValueError:
        return default


def _json_object(request):
    """Return the request body as a dict; raises ValueError if it is anything else."""
    data = json.loads(request.body.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object")
    return data


def csrf_failure(request: HttpRequest, reason: str = "") -> HttpResponse:
    """Shown instead of Django's 403 page when a form was out of date."""
    return render(request, "fitness/form-expired.html", status=403)


# never_cache: going back after a login must not show the old form, whose token no longer works
@never_cache
def login_view(request: HttpRequest) -> HttpResponse:
    if request.method == "POST":
        username = request.POST.get("username", "").strip()
        password = request.POST.get("password", "")
        user = authenticate(request, username=username, password=password)
        if user is None:
            # Phones like to capitalise the first letter: "Ana" also finds "ana",
            # unless several accounts differ only by capitals
            matches = User.objects.filter(username__iexact=username).values_list("username", flat=True)[:2]
            if len(matches) == 1 and matches[0] != username:
                user = authenticate(request, username=matches[0], password=password)
        if user is not None:
            login(request, user)
            return redirect("index")
        return render(request, "fitness/login.html", {
            "message": "Wrong username or password. Please try again, using your username and not your email.",
            "username": username,
        })
    if request.user.is_authenticated:
        return redirect("index")
    return render(request, "fitness/login.html")

def logout_view(request: HttpRequest) -> HttpResponse:
    logout(request)
    return redirect("index")

@never_cache
def register(request: HttpRequest) -> HttpResponse:
    if request.method == "POST":
        username = request.POST.get("username", "").strip()
        email = request.POST.get("email", "")
        password = request.POST.get("password", "")
        confirmation = request.POST.get("confirmation", "")

        typed = {"username": username, "email": email}   # kept in the form after a mistake

        if not username or not password:
            return render(request, "fitness/register.html", {**typed, "message": "Username and password are required."})

        if password != confirmation:
            return render(request, "fitness/register.html", {**typed, "message": "Passwords must match."})

        try:
            validate_password(password, User(username=username, email=email))
        except ValidationError as e:
            return render(request, "fitness/register.html", {**typed, "message": " ".join(e.messages)})

        try:
            user = User.objects.create_user(username, email, password)
            user.save()
        except IntegrityError:
            return render(request, "fitness/register.html", {**typed, "message": "Username already taken."})

        login(request, user)
        return redirect("questions")

    return render(request, "fitness/register.html")

@login_required
def profile(request: HttpRequest) -> HttpResponse:
    from .models import ProgressPhoto
    photos = ProgressPhoto.objects.filter(user=request.user)
    return render(request, "fitness/profile.html", {
        "photos": photos,
        "weights": progress.weight_history(request.user),
    })


@login_required
def delete_account(request: HttpRequest) -> HttpResponse:
    from django.contrib import messages
    if request.method != "POST":
        return render(request, "fitness/delete-account.html")
    user = request.user
    if not user.check_password(request.POST.get("password", "")):
        return render(request, "fitness/delete-account.html", {"message": "Wrong password. Nothing was deleted."})
    with transaction.atomic():
        # Uploaded pictures are stored apart, so they do not go with their owner. Group pictures: see signals.py
        pictures = [user.profile.avatar]
        pictures += [p.photo for p in user.progressphoto_set.all()]
        pictures += [p.image for p in user.posts.all()]
        pictures += [r.image for r in Recipe.objects.filter(user=user)]
        for picture in pictures:
            if picture:
                picture.delete(save=False)
        User.objects.get(pk=user.pk).delete()
    logout(request)
    messages.success(request, "Your account and your data were deleted.")
    return redirect("login")

@login_required
@require_POST
def api_update_weight(request: HttpRequest) -> JsonResponse:
    try:
        data = _json_object(request)
        weight = round(_number(data.get("weight"), maximum=500), 1)
        if weight < 20:
            raise ValueError
    except ValueError:
        return JsonResponse({"error": "Enter a weight between 20 and 500 kg."}, status=400)
    today = timezone.localdate()
    try:
        day = datetime.strptime(data.get("date") or today.isoformat(), "%Y-%m-%d").date()
        if not today - timedelta(days=3650) <= day <= today:
            raise ValueError
    except (TypeError, ValueError):
        return JsonResponse({"error": "Choose today or a day before."}, status=400)
    with transaction.atomic():
        profile, _ = Profile.objects.get_or_create(user=request.user)
        progress.record_weight(request.user, weight, before=profile.weight, date=day)
        # An older day fills in the history, and leaves the current weight alone
        if day == today or not profile.weight:
            profile.weight = weight
            profile.save(update_fields=["weight"])
    return JsonResponse({"weight": profile.weight})

@login_required
@require_POST
def upload_avatar(request: HttpRequest) -> HttpResponse:
    avatar_file = request.FILES.get("avatar")
    if avatar_file:
        try:
            prof = request.user.profile
            if prof.avatar:
                prof.avatar.delete(save=False)
            prof.avatar = avatar_file
            prof.save()
        except Exception as e:
            from django.contrib import messages
            messages.error(request, f"Upload failed: {e}")
    return redirect("profile")

@login_required
@require_POST
def upload_progress_photo(request: HttpRequest) -> HttpResponse:
    from .models import ProgressPhoto
    photo_file = request.FILES.get("photo")
    if photo_file:
        try:
            ProgressPhoto.objects.create(
                user=request.user,
                photo=photo_file,
                note=request.POST.get("note", "").strip(),
            )
        except Exception as e:
            from django.contrib import messages
            messages.error(request, f"Upload failed: {e}")
    return redirect("profile")

@login_required
@require_POST
def delete_progress_photo(request: HttpRequest, pk: int) -> HttpResponse:
    from .models import ProgressPhoto
    try:
        photo = ProgressPhoto.objects.get(pk=pk, user=request.user)
        photo.photo.delete(save=False)
        photo.delete()
    except ProgressPhoto.DoesNotExist:
        pass
    return redirect("profile")

@login_required
def recipes(request: HttpRequest) -> HttpResponse:
    from .models import Recipe
    default_recipes = Recipe.objects.filter(is_default=True)
    saved = set(request.user.saved_recipes.values_list("pk", flat=True))
    user_recipes = Recipe.objects.filter(Q(user=request.user) | Q(pk__in=saved))
    return render(request, "fitness/recipes.html", {
        "default_recipes": default_recipes,
        "user_recipes": user_recipes,
        "saved": saved,
        # Coming from the Recipes Book link: the user's own recipes go on top
        "book_first": "book" in request.GET,
    })

@login_required
@require_POST
def add_recipe(request: HttpRequest) -> HttpResponse:
    from django.contrib import messages
    from .models import Recipe
    name = request.POST.get("name", "").strip()
    try:
        if not name:
            raise ValueError("Recipe name is required.")
        nutrition = {
            "calories": _number(request.POST.get("calories"), cast=round),
            "protein_g": _number(request.POST.get("protein_g")),
            "carbs_g": _number(request.POST.get("carbs_g")),
            "fat_g": _number(request.POST.get("fat_g")),
        }
    except ValueError as e:
        messages.error(request, str(e))
        return redirect(f"{reverse('recipes')}?book=1")

    Recipe.objects.create(
        user=request.user,
        name=name,
        goal=request.POST.get("goal", ""),
        meal_type=request.POST.get("meal_type", "breakfast"),
        description=request.POST.get("description", "").strip(),
        ingredients=request.POST.get("ingredients", "").strip(),
        instructions=request.POST.get("instructions", "").strip(),
        image=request.FILES.get("image"),
        **nutrition,
    )
    return redirect(f"{reverse('recipes')}?book=1")

@login_required
@require_POST
def delete_recipe(request: HttpRequest, pk: int) -> HttpResponse:
    from .models import Recipe
    # A built-in recipe only leaves the user's book
    request.user.saved_recipes.remove(pk)
    try:
        recipe = Recipe.objects.get(pk=pk, user=request.user)
        if recipe.image:
            recipe.image.delete(save=False)
        recipe.delete()
    except Recipe.DoesNotExist:
        pass
    return redirect(f"{reverse('recipes')}?book=1")

@login_required
@require_POST
def save_recipe(request: HttpRequest, pk: int) -> HttpResponse:
    """Add a built-in recipe to the user's book, or take it out again."""
    from .models import Recipe
    recipe = Recipe.objects.filter(is_default=True, pk=pk).first()
    if recipe is None:
        return JsonResponse({"error": "Recipe not found."}, status=404)
    saved = not recipe.saved_by.filter(pk=request.user.pk).exists()
    if saved:
        recipe.saved_by.add(request.user)
    else:
        recipe.saved_by.remove(request.user)
    return JsonResponse({"saved": saved})

@login_required
@require_POST
def log_recipe_as_meal(request: HttpRequest, pk: int) -> HttpResponse:
    from .models import Recipe
    # Built-in recipes and the user's own, never someone else's
    recipe = Recipe.objects.filter(Q(is_default=True) | Q(user=request.user), pk=pk).first()
    if recipe is None:
        return JsonResponse({"error": "Recipe not found."}, status=404)
    MealEntry.objects.create(
        user=request.user,
        name=recipe.name,
        calories=recipe.calories,
        protein_g=recipe.protein_g,
        carbs_g=recipe.carbs_g,
        fat_g=recipe.fat_g,
    )
    update_today_summary(request.user)
    return JsonResponse({"ok": True})

@login_required
def questions(request: HttpRequest) -> HttpResponse:
    profile, _ = Profile.objects.get_or_create(user=request.user)
    if request.method == "POST":
        from django.contrib import messages
        old_weight = profile.weight
        first_time = not profile_complete(request.user)
        try:
            profile.age = _number(request.POST.get("age"), cast=int, maximum=120)
            profile.weight = _number(request.POST.get("weight"), maximum=1000)
            profile.height = _number(request.POST.get("height"), maximum=300)
            profile.objective = request.POST.get("objective")
            if not (profile.age and profile.weight and profile.height):
                raise ValueError("Please fill in all fields.")
            profile.full_clean(exclude=["user", "avatar", "gender"])
        except (ValueError, ValidationError) as e:
            text = " ".join(e.messages) if isinstance(e, ValidationError) else str(e)
            messages.error(request, text)
            return redirect("questions")
        with transaction.atomic():
            profile.save()
            if profile.weight != old_weight:
                progress.record_weight(request.user, profile.weight, before=old_weight)
            if first_time:   # only once, so a deleted plan does not come back
                starter_plan.add_for(request.user)
        return redirect("profile")
    return render(request, "fitness/questions.html", {
        "profile": profile,
        "objectives": Profile._meta.get_field("objective").choices,
        "editing": profile_complete(request.user),
    })

def steps_context(user):
    """Today's steps and the calories burned with them, for the steps cards."""
    summary = DailySummary.objects.filter(user=user, date=timezone.localdate()).first()
    return {
        "steps_today": summary.steps if summary else 0,
        "steps_goal": get_daily_goal(user).steps or 10000,
        "kcal_per_step": burn.per_step(user),
        "kcal_active": summary.active_calories if summary else 0,
    }

@login_required
@ensure_csrf_cookie   # fasting is saved without a form token
def index(request: HttpRequest) -> HttpResponse:
    Profile.objects.get_or_create(user=request.user)
    if not profile_complete(request.user):
        return redirect("questions")

    return render(request, "fitness/index.html", {
        **steps_context(request.user),
        **health_sync.page_context(request),
    })

@login_required
@ensure_csrf_cookie   # days are marked without a form
def workouts(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/workouts.html")

@login_required
def meals(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/meals.html")

@login_required
def steps(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/steps.html", {
        **steps_context(request.user),
        **health_sync.page_context(request),
    })

@login_required
@ensure_csrf_cookie   # the weight is saved without a form of its own
def dashboard(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/dashboard.html", {
        **steps_context(request.user),
    })

@login_required
def ai(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/ai.html")

def help_view(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/help.html")

def privacy(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/privacy.html")

@login_required
def videos(request: HttpRequest) -> HttpResponse:
    return render(request, "fitness/videos.html", {"burn_rates": burn.video_rates(request.user)})

@login_required
@require_GET
def meal_search(request: HttpRequest) -> JsonResponse:
    try:
        import requests   # here, not at the top: it slows down the first page after a quiet time
    except ImportError:
        return JsonResponse({"error": "Requests library not available on server."}, status=500)

    api_key = os.getenv("USDA_API_KEY")
    if not api_key:
        return JsonResponse({"error": "Missing USDA API key"}, status=500)

    query = request.GET.get("q", "").strip()
    if not query:
        return JsonResponse({"results": []})

    try:
        results = foods.search(requests, api_key, query)
    except Exception:
        # The exception text can include the API key, so it must not reach the browser
        return JsonResponse({"error": "Food search is unavailable right now."}, status=502)

    return JsonResponse({"results": results})

# The second model answers when the first is overloaded
FOOD_SCAN_MODELS = ("gemini-3.6-flash", "gemini-flash-lite-latest")


def _ask_food_scan(client, contents):
    for model in FOOD_SCAN_MODELS:
        try:
            return client.models.generate_content(model=model, contents=contents).text
        except Exception:
            if model == FOOD_SCAN_MODELS[-1]:
                raise


@login_required
@require_POST
def food_scan(request: HttpRequest) -> JsonResponse:
    try:
        # Here, not at the top: this large library slows down the first page after a quiet time
        from google import genai as google_genai
        from google.genai import types as genai_types
    except ImportError:
        return JsonResponse({"error": "google-genai library not available."}, status=500)

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return JsonResponse({"error": "Missing GEMINI_API_KEY"}, status=500)

    try:
        payload = _json_object(request)
    except Exception:
        return HttpResponseBadRequest("Invalid JSON")

    image_data = payload.get("image", "")
    mime_type = payload.get("mime_type", "image/jpeg")

    if not image_data:
        return JsonResponse({"error": "No image provided"}, status=400)

    try:
        import base64
        image_bytes = base64.b64decode(image_data)
        client = google_genai.Client(
            api_key=api_key, http_options=genai_types.HttpOptions(timeout=12000))
        prompt = (
            "Look at this plate of food. Estimate the total calories, protein (g), carbs (g), "
            "and fat (g). Reply ONLY with valid JSON in this exact format with no markdown: "
            '{"name": "...", "calories": 0, "protein": 0, "carbs": 0, "fat": 0}'
        )
        text = _ask_food_scan(client, [
            prompt,
            genai_types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
        ]).strip()
        # Strip markdown code fences if present
        if text.startswith("```"):
            text = text.split("```")[1]
            if text.startswith("json"):
                text = text[4:]
        result = json.loads(text.strip())
        food = {
            "name": str(result.get("name") or "Food"),
            "calories": _number(result.get("calories"), cast=round),
            "protein": _number(result.get("protein")),
            "carbs": _number(result.get("carbs")),
            "fat": _number(result.get("fat")),
        }
    except Exception as e:
        print("food_scan failed:", type(e).__name__)
        return JsonResponse({"error": "The photo reader is busy. Please try again in a moment."}, status=502)

    return JsonResponse(food)

@login_required
@require_POST
def meal_log(request: HttpRequest) -> JsonResponse:
    try:
        payload = _json_object(request)
    except Exception:
        return HttpResponseBadRequest("Invalid JSON")

    name = payload.get("name", "Food")
    try:
        kc = _number(payload.get("calories"), cast=round)
        p = _number(payload.get("protein_g"))
        c = _number(payload.get("carbs_g"))
        f = _number(payload.get("fat_g"))
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)

    dt = timezone.now()
    if payload.get("logged_at"):
        try:
            dt = datetime.fromisoformat(payload["logged_at"].replace("Z", "+00:00"))
            if timezone.is_naive(dt):
                dt = timezone.make_aware(dt, timezone.get_current_timezone())
        except Exception:
            dt = timezone.now()

    entry = MealEntry.objects.create(
        user=request.user,
        name=name,
        calories=kc,
        protein_g=p,
        carbs_g=c,
        fat_g=f,
        date=timezone.localdate(dt),
        logged_at=dt,
    )

    summary = update_today_summary(request.user, entry.date)

    return JsonResponse({
        "ok": True,
        "entry": {
            "id": entry.id,
            "name": entry.name,
            "calories": entry.calories,
            "protein_g": entry.protein_g,
            "carbs_g": entry.carbs_g,
            "fat_g": entry.fat_g,
            "logged_at": entry.logged_at.isoformat()
        },
        "summary": {
            "calories": summary.calories,
            "protein_g": summary.protein_g,
            "carbs_g": summary.carbs_g,
            "fat_g": summary.fat_g,
        }
    })

@login_required
@require_POST
def meal_goals(request: HttpRequest) -> JsonResponse:
    try:
        payload = _json_object(request)
    except Exception:
        return HttpResponseBadRequest("Invalid JSON")

    g, _ = DailyGoal.objects.get_or_create(user=request.user)

    for fld in ["calories", "protein_g", "carbs_g", "fat_g", "steps"]:
        if fld in payload:
            try:
                setattr(g, fld, max(0, int(payload[fld])))
            except (TypeError, ValueError):
                pass

    g.save()
    return JsonResponse({"ok": True})


@login_required
@require_GET
def meals_day(request):
    date_str = request.GET.get("date")
    date = timezone.localdate()

    if date_str:
        try:
            date = datetime.fromisoformat(date_str).date()
        except ValueError:
            pass

    goal = get_daily_goal(request.user)

    summary = DailySummary.objects.filter(
        user=request.user,
        date=date
    ).first()

    meals = MealEntry.objects.filter(
        user=request.user,
        date=date
    ).order_by("-logged_at")

    return JsonResponse({
        "date": date.isoformat(),

        "goal": {
            "calories": goal.calories or 0,
            "protein": goal.protein_g or 0,
            "carbs": goal.carbs_g or 0,
            "fat": goal.fat_g or 0,
        },

        "summary": {
            "calories": summary.calories if summary else 0,
            "protein": summary.protein_g if summary else 0,
            "carbs": summary.carbs_g if summary else 0,
            "fat": summary.fat_g if summary else 0,
        },
        "burned": burn.burned_on(request.user, date, summary),

        "meals": [
            {
                "id": meal.id,
                "name": meal.name,
                "calories": meal.calories,
                "protein": meal.protein_g,
                "carbs": meal.carbs_g,
                "fat": meal.fat_g,
            }
            for meal in meals
        ]
    })

@login_required
@require_GET
def steps_now(request):
    """The newest numbers, for a page that stays open."""
    now = steps_context(request.user)
    synced = health_sync.page_context(request)["steps_synced"]
    return JsonResponse({"steps": now["steps_today"], "active": now["kcal_active"],
                         "synced": date_format(timezone.localtime(synced), "j M, H:i") if synced else "",
                         "minutes_ago": int((timezone.now() - synced).total_seconds() // 60) if synced else None})

@login_required
@require_POST
def steps_add_manual(request):
    try:
        payload = _json_object(request)
    except Exception:
        return HttpResponseBadRequest("Invalid JSON")

    try:
        # "add" comes from the walk counter; "steps" sets the day's total
        adding = "add" in payload
        steps_val = _number(payload.get("add" if adding else "steps"), cast=int)
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    set_day_steps(request.user, steps_val, add=adding)
    summary = update_today_summary(request.user)

    return JsonResponse({"ok": True, "steps": summary.steps})

@login_required
@require_POST
def ai_suggest(request: HttpRequest) -> JsonResponse:
    try:
        prompt = json.loads(request.body.decode("utf-8")).get("prompt", "")
    except Exception:
        return HttpResponseBadRequest("Invalid JSON")

    today = timezone.localdate()
    g, _ = DailyGoal.objects.get_or_create(user=request.user)
    s = DailySummary.objects.filter(user=request.user, date=today).first()

    steps = getattr(s, "steps", 0) if s else 0
    kc = getattr(s, "calories", 0) if s else 0
    reply = ""
    text = (prompt or "").lower()

    if "workout" in text:
        if steps < (g.steps or 0) * 0.5:
            reply = "You haven't moved much today — try a 20–30 min light workout: bodyweight squats, pushups, planks."
        else:
            reply = "You're active today! Try a 30–40 min strength session: dumbbells, rows, lunges, core work."
    elif "meal" in text or "food" in text:
        remaining = (g.calories or 0) - kc + burn.burned_on(request.user, today, s)
        if remaining > 500:
            reply = f"You still have {remaining} kcal left. Try a balanced meal: chicken + rice + veggies."

    return JsonResponse({"reply": reply})

@login_required
@require_POST
def clear_today_meals(request):
    try:
        payload = _json_object(request)
        date = datetime.fromisoformat(payload["date"]).date()
    except Exception:
        date = localdate()

    MealEntry.objects.filter(user=request.user, date=date).delete()

    summary = update_today_summary(request.user, date)

    return JsonResponse({
        "status": "ok",
        "summary": {
            "calories": summary.calories,
            "protein": summary.protein_g,
            "carbs": summary.carbs_g,
            "fat": summary.fat_g,
        }
    })

@login_required
def workout_dashboard(request):
    return render(request, "fitness/workouts.html")

@login_required
def log_workout(request):
    return render(request, "fitness/log-workout.html")


WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


@login_required
def add_workout(request):
    return render(request, "fitness/add-workout.html", {"days": WEEK_DAYS})


@login_required
def exercise_list(request):
    return render(request, "fitness/exercise-list.html", {"days": WEEK_DAYS})

@login_required
def add_exercise(request):
    # Exercises are added from the workout builder
    return redirect("add_workout")

def _set_number(value, maximum):
    try:
        return _number(value, maximum=maximum)
    except (TypeError, ValueError):
        return 0


def _save_exercise(workout, ex):
    """Add an exercise and its sets to a workout. A timed set has minutes in place of reps."""
    saved = WorkoutExercise.objects.create(
        workout=workout,
        api_id=ex.get("api_id") or ex.get("id") or "",
        name=(ex.get("name") or "Exercise")[:120],
        category=ex.get("category") or "",
        target=ex.get("target") or "",
        equipment=ex.get("equipment") or "",
        media_url=ex.get("media_url") or "",
    )
    for s in ex.get("sets") or []:
        reps, reps_max = (int(_set_number(s.get(field), 1000)) for field in ("reps", "reps_max"))
        ExerciseSet.objects.create(
            exercise=saved,
            reps=reps,
            reps_max=reps_max if reps_max > reps else 0,
            minutes=_set_number(s.get("minutes"), 600),
            weight_value=_set_number(s.get("weight_value"), 1000),
            weight_unit=str(s.get("weight_unit") or "kg")[:5],
        )


def _sets(exercise):
    return [{"reps": s.reps, "reps_max": s.reps_max, "minutes": s.minutes, "weight_value": s.weight_value, "weight_unit": s.weight_unit}
            for s in sorted(exercise.sets.all(), key=lambda s: s.id)]


@require_POST
@login_required
def api_add_to_workout(request, id):
    """Add one exercise from the library to a workout that already exists."""
    try:
        ex = _json_object(request)
    except ValueError:
        return HttpResponseBadRequest("Invalid JSON")
    with transaction.atomic():
        # The lock keeps a double tap from adding it twice
        workout = Workout.objects.select_for_update().filter(id=id, user=request.user).first()
        if not workout or not ex.get("name"):
            return HttpResponseBadRequest("Not found")
        if not workout.exercises.filter(name=ex["name"]).exists():
            _save_exercise(workout, ex)
    return JsonResponse({"ok": True, "id": workout.id})


@require_POST
@login_required
def api_save_workout(request):
    try:
        data = _json_object(request)
    except Exception:
        return HttpResponseBadRequest("Invalid JSON")

    name = (data.get("name") or "").strip()
    days = data.get("days", [])
    exercises = data.get("exercises", [])

    name = name or "Draft workout"

    with transaction.atomic():
        workout = Workout.objects.create(user=request.user, name=name[:120], days=days)
        for ex in exercises:
            _save_exercise(workout, ex)

    return JsonResponse({
        "ok": True,
        "id": workout.id
    })

@login_required
@require_GET
def api_list_workouts(request):
    workouts = Workout.objects.filter(user=request.user).order_by("-created_at").prefetch_related("exercises__sets")
    data = []
    for w in workouts:
        exercises = sorted(w.exercises.all(), key=lambda ex: ex.id)
        data.append({
            "id": w.id,
            "name": w.name,
            "days": w.days,
            "created_at": w.created_at.isoformat(),
            "exercise_count": len(exercises),
            "exercises": [{"name": ex.name, "sets": _sets(ex)} for ex in exercises],
        })
    return JsonResponse({"workouts": data})

@login_required
@require_GET
def api_get_workout(request, id):
    try:
        w = Workout.objects.get(id=id, user=request.user)
    except Workout.DoesNotExist:
        return HttpResponseBadRequest("Not found")

    exercises = w.exercises.order_by("id").prefetch_related("sets")
    names = [ex.name for ex in exercises]
    guides = openreps.guides_by_name(names)
    lifts = progress.lifts_by_name(request.user, names)
    exs = []
    for ex in exercises:
        guide = guides.get(ex.name, {})
        exs.append({
            "id": ex.id,
            "api_id": ex.api_id,
            "name": ex.name,
            "category": ex.category,
            "target": ex.target,
            "equipment": ex.equipment,
            "media_url": guide.get("animation", ""),   # saved links may be the old photos
            "instructions": guide.get("instructions", []),
            "timed": guide.get("timed", False),   # a hold, like a plank
            "sets": _sets(ex),
            "lifts": lifts.get(ex.name, []),
        })

    return JsonResponse({
        "id": w.id,
        "name": w.name,
        "days": w.days,
        "exercises": exs
    })

@login_required
@require_POST
def api_delete_workout(request, id):
    Workout.objects.filter(id=id, user=request.user).delete()
    return JsonResponse({"ok": True})

@login_required
@require_POST
def api_log_session(request):
    today = timezone.localdate()
    duration_minutes, session, calories = 0, None, None
    try:
        payload = _json_object(request)
        duration_minutes = min(max(int(payload.get('duration_minutes', 0)), 0), 24 * 60)
        # The video player counts calories by the effort of each video
        if payload.get('calories') is not None:
            calories = min(max(int(payload['calories']), 0), 20 * (duration_minutes + 1))
        # A video workout is saved at 15 minutes, then updated while the user keeps going
        if payload.get('session'):
            session = WorkoutSession.objects.filter(user=request.user, pk=int(payload['session'])).first()
    except Exception:
        pass

    if session:
        session.duration_minutes = max(session.duration_minutes, duration_minutes)
        session.calories = max(session.calories, calories or 0)
        session.save(update_fields=["duration_minutes", "calories"])
    else:
        session = WorkoutSession.objects.create(
            user=request.user,
            date=today,
            name="Workout session",
            duration_minutes=duration_minutes,
            calories=burn.calories(request.user, duration_minutes) if calories is None else calories,
        )

    return JsonResponse({"ok": True, "daysAchieved": _week(request.user)["done"], "session": session.pk, "calories": session.calories})


def _week(user):
    """This week, Monday to Sunday, and the days with a workout. A new week starts empty."""
    today = timezone.localdate()
    monday = today - timedelta(days=today.weekday())
    dates = [monday + timedelta(days=i) for i in range(7)]
    trained = set(WorkoutSession.objects.filter(user=user, date__gte=monday, date__lte=today).values_list("date", flat=True))
    return {"done": len(trained), "days": [
        {"date": d.isoformat(), "label": f"{d:%a}", "name": f"{d:%A}", "done": d in trained, "today": d == today, "future": d > today}
        for d in dates]}

@login_required
@require_GET
def api_weekly_summary(request):
    return JsonResponse(_week(request.user))

@login_required
@require_POST
def api_mark_day(request):
    """Mark a day of this week as trained, or take the mark away."""
    try:
        data = _json_object(request)
        done = data["done"] is True
        day = next(d for d in _week(request.user)["days"] if d["date"] == data["date"] and not d["future"])
    except (ValueError, KeyError, TypeError, StopIteration):
        return JsonResponse({"error": "Choose a day of this week, until today."}, status=400)
    sessions = WorkoutSession.objects.filter(user=request.user, date=day["date"])
    if done and not day["done"]:
        WorkoutSession.objects.create(user=request.user, date=day["date"])
    elif not done:
        # Saved minutes, as from a video workout, are never thrown away with a tap
        if sessions.filter(duration_minutes__gt=0).exists():
            return JsonResponse({"error": "This day has a workout with saved minutes, so it stays marked."}, status=409)
        sessions.delete()
    return JsonResponse(_week(request.user))

@login_required
@require_POST
def api_update_workout(request, id):
    try:
        w = Workout.objects.get(id=id, user=request.user)
    except Workout.DoesNotExist:
        return HttpResponseBadRequest("Workout not found")

    try:
        payload = _json_object(request)
    except ValueError:
        return HttpResponseBadRequest("Invalid JSON")
    name = payload.get("name", "").strip()
    days = payload.get("days", [])
    exercises = payload.get("exercises", [])

    if not name:
        return HttpResponseBadRequest("Missing name")

    with transaction.atomic():
        w.name = name[:120]
        w.days = days
        w.save()
        weights = progress.heaviest_sets(w)
        w.exercises.all().delete()
        for ex in exercises:
            _save_exercise(w, ex)
        progress.record_lifts(w, weights)

    return JsonResponse({"ok": True, "id": w.id})

@require_GET
@login_required
def search_exercises(request):
    from .models import CustomExercise
    from django.db.models import Q

    q = request.GET.get("q", "").strip()
    body_part = request.GET.get("bodyPart", "").strip().lower()
    equipment = request.GET.get("equipment", "").strip().lower()
    limit = min(_int_param(request, "limit", 20), 100)
    start = (_int_param(request, "page", 1) - 1) * limit

    if not CustomExercise.objects.exists():
        return JsonResponse({"items": [], "count": 0, "seeded": False})

    qs = CustomExercise.objects.all()

    if q:
        qs = qs.filter(
            Q(name__icontains=q) |
            Q(target__icontains=q) |
            Q(body_part__icontains=q) |
            Q(category__icontains=q)
        )
    if body_part:
        qs = qs.filter(
            Q(target__icontains=body_part) |
            Q(body_part__icontains=body_part) |
            Q(category__icontains=body_part)
        )
    if equipment == "none":
        qs = qs.filter(equipment="")
    elif equipment:
        qs = qs.filter(equipment__icontains=equipment)
    if request.GET.get("added"):
        qs = qs.filter(name__in=WorkoutExercise.objects.filter(workout__user=request.user).values("name"))

    total = qs.count()
    qs = qs.order_by('name', 'id')[start:start + limit]

    items = []
    for ex in qs:
        items.append({
            "id": f"db_{ex.id}",
            "name": ex.name,
            "category": ex.target or ex.body_part,
            "equipment": ex.equipment,
            "target": ex.target,
            "instructions": ex.instructions,
            "level": ex.level,
            "timed": ex.force == "static",   # a hold, like a plank
            **openreps.media(ex.external_id),
        })

    if not items:
        return JsonResponse({"items": [], "count": 0, "total": total, "seeded": True})

    return JsonResponse({"items": items, "count": len(items), "total": total})


def pwa_manifest(request):
    manifest = {
        "name": "PIVO Fitness",
        "short_name": "PIVO",
        "description": "Your personal fitness companion",
        "start_url": "/",
        "display": "standalone",
        "background_color": "#faf9f7",
        "theme_color": "#e91e8c",
        "orientation": "portrait-primary",
        "icons": [
            {"src": "/static/images/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "/static/images/icon-512.png", "sizes": "512x512", "type": "image/png"},
            {"src": "/static/images/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
        ],
    }
    return JsonResponse(manifest)


def pwa_sw(request):
    sw = """
const CACHE = 'pivo-v1';
const PRECACHE = ['/', '/static/css/pivo.css', '/static/js/script.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(clients.claim());
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Exercise animations are large: load them straight from the web, never save them here
  if (e.request.url.startsWith('OPENREPS_MEDIA')) return;
  // Never keep health data or private chats in the browser cache
  const path = new URL(e.request.url).pathname;
  if (['/period/', '/reminders/', '/api/cycle/', '/api/reminders/', '/api/fasting/', '/api/groups/', '/community/groups/', '/steps/shortcut/'].some(p => path.startsWith(p))) return;
  e.respondWith(
    fetch(e.request)
      .then(resp => {
        const clone = resp.clone();
        caches.open(CACHE).then(c => c.put(e.request, clone));
        return resp;
      })
      .catch(() => caches.match(e.request))
  );
});

self.addEventListener('push', e => {
  const d = e.data.json();
  e.waitUntil(self.registration.showNotification(d.title, {
    body: d.body, tag: d.tag, icon: '/static/images/icon-192.png', data: d.url,
    requireInteraction: true, renotify: true, silent: false, vibrate: [300, 150, 300, 150, 300],
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(open =>
    open.length ? open[0].focus().then(w => w.navigate(e.notification.data)) : clients.openWindow(e.notification.data)));
});
""".strip().replace("OPENREPS_MEDIA", settings.OPENREPS_MEDIA)
    return HttpResponse(sw, content_type="application/javascript")


def serve_stored_file(request, name):
    """Serve a file stored as base64 in the database."""
    import base64
    from .models import StoredFile
    try:
        f = StoredFile.objects.get(name=name)
        data = base64.b64decode(f.data)
        resp = HttpResponse(data, content_type=f.content_type)
        resp["Cache-Control"] = "public, max-age=604800"
        return resp
    except StoredFile.DoesNotExist:
        return HttpResponse(status=404)


from datetime import timedelta
from django.utils import timezone
from django.db import models
from django.contrib.auth.decorators import login_required
from django.http import JsonResponse


# ── Community ─────────────────────────────────────────────────────────────────

def _time_ago(dt):
    now = timezone.now()
    s = int((now - dt).total_seconds())
    if s < 60: return 'just now'
    if s < 3600: return f'{s // 60}m ago'
    if s < 86400: return f'{s // 3600}h ago'
    if s < 604800: return f'{s // 86400}d ago'
    return dt.strftime('%b %d')

def _serialize_post(post, current_user):
    avatar_url = None
    try:
        if post.user.profile.avatar:
            avatar_url = post.user.profile.avatar.url
    except Exception:
        pass
    return {
        'id': post.id,
        'user': {
            'username': post.user.username,
            'avatar': avatar_url,
            'initials': post.user.username[0].upper(),
        },
        'content': post.content,
        'image': post.image.url if post.image else None,
        'time_ago': _time_ago(post.created_at),
        # .all() uses what the feed already fetched, instead of three questions per post
        'likes_count': len(post.likes.all()),
        'liked_by_me': current_user in post.likes.all(),
        'comments_count': len(post.comments.all()),
        'is_mine': post.user_id == current_user.id,
    }

@login_required
def community(request):
    topic = request.GET.get('tag', '').lstrip('#').lower()
    return render(request, 'fitness/community.html', {
        'topic': topic,
        'topic_group': ChatGroup.objects.filter(tag=topic).first() if topic else None,
        'topics': [] if topic else topics.popular(),
    })

@login_required
@require_GET
def api_community_search(request):
    """Topics, group chats and challenges with these words. The posts come from api_posts."""
    typed = search.words(request.GET.get('q', ''))
    # A group is found by its #tag or description. Its messages are private and never searched.
    by_tag = ChatGroup.objects.filter(tag__contains=''.join(typed)) if typed else ChatGroup.objects.none()
    chats = by_tag | search.matching(ChatGroup.objects.all(), typed, 'tag', 'description')
    challenges = search.matching(Challenge.objects.select_related('creator'), typed, 'title', 'description')
    return JsonResponse({
        'topics': search.find_topics(typed),
        'groups': groups.list_json(request.user, chats, search.SHOWN)[:search.SHOWN],
        'challenges': [_serialize_challenge(c, request.user) for c in challenges[:search.SHOWN]],
    })

@login_required
def api_posts(request):
    if request.method == 'POST':
        content = request.POST.get('content', '').strip()
        image = request.FILES.get('image')
        if not content and not image:
            return JsonResponse({'error': 'Post must have text or an image.'}, status=400)
        post = Post.objects.create(user=request.user, content=content, image=image)
        return JsonResponse({'ok': True, 'post': _serialize_post(post, request.user)})

    page = _int_param(request, 'page', 1)
    limit = 10
    offset = (page - 1) * limit
    qs = Post.objects.select_related('user', 'user__profile').prefetch_related('likes', 'comments')
    if tag := request.GET.get('tag'):
        qs = topics.about(qs, tag)
    if query := request.GET.get('q', '').strip():
        qs = search.posts(qs, search.words(query))
    total = qs.count()
    posts = qs[offset:offset + limit]
    return JsonResponse({
        'posts': [_serialize_post(p, request.user) for p in posts],
        'has_more': total > offset + limit,
    })

@login_required
@require_POST
def api_post_like(request, pk):
    try:
        post = Post.objects.get(pk=pk)
    except Post.DoesNotExist:
        return JsonResponse({'error': 'Not found'}, status=404)
    if post.likes.filter(id=request.user.id).exists():
        post.likes.remove(request.user)
        liked = False
    else:
        post.likes.add(request.user)
        liked = True
    return JsonResponse({'ok': True, 'liked': liked, 'likes_count': post.likes.count()})

@login_required
@require_POST
def api_post_delete(request, pk):
    try:
        post = Post.objects.get(pk=pk, user=request.user)
        if post.image:
            post.image.delete(save=False)
        post.delete()
    except Post.DoesNotExist:
        pass
    return JsonResponse({'ok': True})

def _serialize_comment(comment):
    avatar_url = None
    try:
        if comment.user.profile.avatar:
            avatar_url = comment.user.profile.avatar.url
    except Exception:
        pass
    username = comment.user.username
    return {
        'id': comment.id,
        'parent': comment.parent_id,
        'reply_to': comment.parent.user.username if comment.parent else None,
        'user': {'username': username, 'avatar': avatar_url, 'initials': username[0].upper()},
        'content': comment.content,
        'time_ago': _time_ago(comment.created_at),
    }

@login_required
def api_post_comments(request, pk):
    try:
        post = Post.objects.get(pk=pk)
    except Post.DoesNotExist:
        return JsonResponse({'error': 'Not found'}, status=404)

    if request.method == 'POST':
        try:
            payload = _json_object(request)
        except Exception:
            return HttpResponseBadRequest('Invalid JSON')
        content = str(payload.get('content') or '').strip()
        if not content:
            return JsonResponse({'error': 'Comment cannot be empty.'}, status=400)
        parent = None
        if payload.get('parent'):
            try:
                parent = post.comments.select_related('user').get(pk=payload['parent'])
            except (Comment.DoesNotExist, TypeError, ValueError):
                return JsonResponse({'error': 'That comment is no longer there.'}, status=404)
        comment = Comment.objects.create(post=post, user=request.user, content=content, parent=parent)
        return JsonResponse({'ok': True, 'comment': _serialize_comment(comment)})

    comments = post.comments.select_related('user', 'user__profile', 'parent__user')
    return JsonResponse({'comments': [_serialize_comment(c) for c in comments]})


@login_required
@require_GET
def api_notifications_count(request):
    reminders.list_missed(request.user)
    count = Notification.objects.filter(recipient=request.user, is_read=False).count()
    return JsonResponse({'count': count})

@login_required
@require_GET
def api_notifications(request):
    reminders.list_missed(request.user)
    notifs = Notification.objects.filter(recipient=request.user).select_related('sender', 'post')[:20]
    data = [{
        'id': n.id,
        'sender': n.sender.username if n.sender else 'Pivo',
        'text': n.text or 'replied to your post',
        'url': n.url or f'/community/#post-{n.post_id}',
        'is_read': n.is_read,
        'time_ago': _time_ago(n.created_at),
    } for n in notifs]
    return JsonResponse({'notifications': data})

@login_required
@require_POST
def api_notifications_read(request):
    Notification.objects.filter(recipient=request.user, is_read=False).update(is_read=True)
    return JsonResponse({'ok': True})


def _serialize_challenge(challenge, current_user):
    participants = list(
        challenge.participations.select_related('user').values_list('user__username', flat=True)[:10]
    )
    return {
        'id': challenge.id,
        'title': challenge.title,
        'description': challenge.description,
        'creator': challenge.creator.username,
        'end_date': str(challenge.end_date),
        'participant_count': challenge.participations.count(),
        'participants': participants,
        'is_joined': challenge.participations.filter(user=current_user).exists(),
        'is_mine': challenge.creator_id == current_user.id,
    }

@login_required
def api_challenges(request):
    if request.method == 'POST':
        try:
            data = _json_object(request)
        except Exception:
            return HttpResponseBadRequest('Invalid JSON')
        title = (data.get('title') or '').strip()
        if not title or len(title) > 120:
            return JsonResponse({'error': 'Title is required (120 characters at most).'}, status=400)
        try:
            end_date = datetime.strptime(data['end_date'], '%Y-%m-%d').date() if data.get('end_date') \
                else timezone.localdate() + timedelta(days=7)
        except (TypeError, ValueError):
            return JsonResponse({'error': 'Invalid end date.'}, status=400)
        challenge = Challenge.objects.create(
            creator=request.user,
            title=title,
            description=(data.get('description') or '').strip(),
            end_date=end_date,
        )
        ChallengeParticipant.objects.create(challenge=challenge, user=request.user)
        return JsonResponse({'ok': True, 'challenge': _serialize_challenge(challenge, request.user)})

    challenges = Challenge.objects.select_related('creator').prefetch_related('participations')
    return JsonResponse({'challenges': [_serialize_challenge(c, request.user) for c in challenges]})

@login_required
@require_POST
def api_challenge_join(request, pk):
    try:
        challenge = Challenge.objects.get(pk=pk)
    except Challenge.DoesNotExist:
        return JsonResponse({'error': 'Not found'}, status=404)
    participation, created = ChallengeParticipant.objects.get_or_create(challenge=challenge, user=request.user)
    if not created:
        participation.delete()
        joined = False
    else:
        joined = True
    participants = list(
        challenge.participations.select_related('user').values_list('user__username', flat=True)[:10]
    )
    return JsonResponse({
        'ok': True,
        'joined': joined,
        'participant_count': challenge.participations.count(),
        'participants': participants,
    })


@login_required
def api_dashboard_month(request):
    user = request.user
    today = timezone.localdate()
    start = today - timedelta(days=29)

    labels = []
    steps = []
    weight = progress.weight_by_day(user, start, 30, float(user.profile.weight or 0))

    all_sessions = WorkoutSession.objects.filter(user=user, date__gte=start, date__lte=today).select_related("user__profile")
    # Days marked with a tap are counted, but say nothing about minutes
    timed = [s for s in all_sessions if s.duration_minutes > 0]
    trained = {s.date for s in all_sessions}
    # Workout days in this week and the four before it
    monday = today - timedelta(days=today.weekday())
    weeks = Counter((monday - (day - timedelta(days=day.weekday()))).days // 7 for day in set(WorkoutSession.objects.filter(
        user=user, date__gte=monday - timedelta(weeks=4), date__lte=today).values_list("date", flat=True)))
    burned = [(s.date, burn.session_calories(s)) for s in timed]

    summaries = {s.date: s for s in DailySummary.objects.filter(user=user, date__gte=start, date__lte=today)}
    burned_by_day = []
    per_step = burn.per_step(user)
    for i in range(30):
        day = start + timedelta(days=i)
        labels.append(day.strftime("%d"))

        summary = summaries.get(day)
        steps.append(summary.steps if summary else 0)
        from_workouts = sum(kcal for date, kcal in burned if date == day)
        from_steps = round(steps[-1] * per_step)
        # Apple Health may include the workouts and steps, so never add them to it
        burned_by_day.append(max(summary.active_calories if summary else 0, from_workouts + from_steps))

    return JsonResponse({
        "labels": labels,
        "steps": steps,
        "weeks": [weeks[ago] for ago in (4, 3, 2, 1, 0)],
        "monday": monday.isoformat(),
        "weight": weight,
        "weighed": progress.weight_points(user, start, 30),
        "start": start.isoformat(),
        "burned": burned_by_day,
        # The loop above ends with today
        "burnedToday": {"workouts": from_workouts, "steps": from_steps, "total": burned_by_day[-1]},
        "workoutDays": len(trained),
    })
