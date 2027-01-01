import base64
import io
import json
from datetime import date, timedelta

from django.conf import settings
from django.contrib.auth.models import User
from django.core.management import call_command
from unittest import mock

from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from PIL import Image

from . import foods, openreps
from .cycle import analyse, usable_lengths
from .models import (
    WorkoutSession, ChatGroup, GroupMessage, Challenge, Comment, CustomExercise, CycleDay, DailySummary, Fast, MealEntry, Notification, Post,
    LiftLog, Profile, PushSubscription, Recipe, Reminder, StoredFile, WeightEntry, Workout,
)


class PivoTestCase(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("kiki", "kiki@example.com", "pass12345")
        Profile.objects.filter(user=self.user).update(
            age=30, weight=60, height=165, objective="maintain")
        self.user = User.objects.get(pk=self.user.pk)
        self.client.force_login(self.user)

    def post_json(self, url, data):
        body = data if isinstance(data, str) else json.dumps(data)
        return self.client.post(url, data=body, content_type="application/json")


class PageTests(PivoTestCase):
    def test_pages_load(self):
        for url in ["/", "/profile/", "/questions/", "/workouts/", "/log-workout/",
                    "/add-workout/", "/exercise-list/", "/meals/", "/recipes/", "/steps/", "/reminders/",
                    "/dashboard/", "/ai/", "/help/", "/privacy/", "/videos/", "/community/"]:
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).status_code, 200)

    def test_add_exercise_redirects_to_builder(self):
        self.assertRedirects(self.client.get("/add-exercise/"), "/add-workout/")

    def test_dashboard_shows_todays_steps(self):
        self.post_json("/steps/add/", {"steps": 4321})
        self.assertEqual(self.client.get("/api/dashboard/month/").json()["steps"][-1], 4321)
        self.assertContains(self.client.get("/dashboard/"), 'id="stepsChart" data-goal="10000"')


class AccountTests(PivoTestCase):
    def test_update_weight(self):
        r = self.post_json("/api/profile/weight/", {"weight": "58,5"})
        self.assertEqual(r.json(), {"weight": 58.5})
        for bad in ["", "abc", 0, 900, None]:
            self.assertEqual(self.post_json("/api/profile/weight/", {"weight": bad}).status_code, 400)
        self.assertContains(self.client.get("/dashboard/"), "58.5")

    def test_register_without_username(self):
        self.client.logout()
        r = self.client.post("/register/", {"username": "", "password": "x", "confirmation": "x"})
        self.assertContains(r, "required")

    def test_login_for_user_without_profile(self):
        Profile.objects.all().delete()
        self.client.logout()
        r = self.client.post("/login/", {"username": "kiki", "password": "pass12345"})
        self.assertEqual(r.status_code, 302)
        self.assertTrue(Profile.objects.filter(user=self.user).exists())

    def test_questions(self):
        good = {"age": "31", "weight": "70.5", "height": "180", "objective": "gain"}
        for bad in [{"age": ""}, {"weight": "abc"}, {"objective": "nope"}, {"age": "-1"}]:
            with self.subTest(bad=bad):
                self.assertRedirects(self.client.post("/questions/", {**good, **bad}), "/questions/")
        self.assertEqual(Profile.objects.get(user=self.user).age, 30)
        self.assertRedirects(self.client.post("/questions/", good), "/profile/")
        self.assertEqual(Profile.objects.get(user=self.user).weight, 70.5)


class MealTests(PivoTestCase):
    def test_invalid_numbers_are_rejected(self):
        for value in ["abc", "nan", "inf", -5, [1]]:
            with self.subTest(value=value):
                self.assertEqual(self.post_json("/meals/log/", {"calories": value}).status_code, 400)
        for body in ["bad", "[]"]:
            self.assertEqual(self.post_json("/meals/log/", body).status_code, 400)
        self.assertFalse(MealEntry.objects.exists())

    def test_comma_decimals(self):
        self.post_json("/meals/log/", {"calories": "100", "protein_g": "12,5"})
        self.assertEqual(MealEntry.objects.get().protein_g, 12.5)

    def test_other_day_updates_that_days_summary(self):
        day = timezone.localdate() - timedelta(days=3)
        self.post_json("/meals/log/", {"name": "Soup", "calories": 200, "logged_at": day.isoformat()})
        self.assertEqual(DailySummary.objects.get(date=day).calories, 200)
        self.post_json("/meals/clear-today/", {"date": day.isoformat()})
        self.assertEqual(DailySummary.objects.get(date=day).calories, 0)

    def test_own_recipe_counts_towards_today(self):
        mine = Recipe.objects.create(user=self.user, name="Soup", meal_type="lunch", calories=320, protein_g=20)
        self.assertContains(self.client.get("/recipes/"), f"/recipes/{mine.pk}/log/")
        self.assertEqual(self.client.post(f"/recipes/{mine.pk}/log/").status_code, 200)
        day = self.client.get("/meals/day/").json()
        self.assertEqual((day["summary"]["calories"], day["meals"][0]["name"]), (320, "Soup"))

    def test_recipes_book_opens_on_own_recipes(self):
        Recipe.objects.create(user=self.user, name="Grandma soup", meal_type="lunch")
        self.assertContains(self.client.get("/meals/"), "/recipes/?book=1")
        page = self.client.get("/recipes/?book=1").content.decode()
        self.assertLess(page.index("Grandma soup"), page.index("defaultGrid"))
        page = self.client.get("/recipes/").content.decode()
        self.assertGreater(page.index("Grandma soup"), page.index("defaultGrid"))

    def test_default_recipe_in_own_book(self):
        soup = Recipe.objects.filter(is_default=True).first()
        url = f"/recipes/{soup.pk}/save/"
        book = lambda: list(self.client.get("/recipes/").context["user_recipes"])
        self.assertTrue(self.client.post(url).json()["saved"])
        self.assertEqual(book(), [soup])
        self.assertFalse(self.client.post(url).json()["saved"])
        self.assertEqual(book(), [])
        self.client.post(url)
        self.client.post(f"/recipes/delete/{soup.pk}/")   # only leaves the book
        self.assertEqual(book(), [])
        self.assertTrue(Recipe.objects.filter(pk=soup.pk).exists())
        private = Recipe.objects.create(user=User.objects.create_user("other"), name="Secret", meal_type="lunch")
        self.assertEqual(self.client.post(f"/recipes/{private.pk}/save/").status_code, 404)

    def test_cannot_log_someone_elses_recipe(self):
        other = User.objects.create_user("other", password="pass12345")
        theirs = Recipe.objects.create(user=other, name="Secret", meal_type="lunch", calories=100)
        self.assertEqual(self.client.post(f"/recipes/{theirs.pk}/log/").status_code, 404)
        self.assertFalse(MealEntry.objects.filter(user=self.user).exists())

    def test_recipe_numbers(self):
        before = Recipe.objects.count()
        self.client.post("/recipes/add/", {"name": "Cake", "calories": "1.5"})
        self.client.post("/recipes/add/", {"name": "Pie", "calories": "lots"})
        self.assertEqual(Recipe.objects.count(), before + 1)

    def test_walk_adds_to_the_days_steps(self):
        self.post_json("/steps/add/", {"steps": 1000})
        self.assertEqual(self.post_json("/steps/add/", {"add": 25}).json()["steps"], 1025)
        self.assertEqual(self.post_json("/steps/add/", {"steps": 900}).json()["steps"], 900)

    def test_food_values_and_ranking(self):
        def food(name, **extra):
            return foods.parse({"description": name, "foodNutrients": [
                {"nutrientId": 1003, "value": 10}, {"nutrientId": 1004, "value": 10}], **extra})
        egg = food("Egg, whole, raw", foodMeasures=[
            {"disseminationText": "1 large", "gramWeight": 50}, {"disseminationText": "Quantity not specified", "gramWeight": 50}])
        self.assertEqual((egg["calories"], egg["portions"]), (130, [{"label": "1 large", "grams": 50}]))
        self.assertGreater(foods.rank(egg, "eggs"), foods.rank(food("Bagels, egg"), "eggs"))

    def sync(self, key, steps, **more):
        from django.test import Client
        return Client(enforce_csrf_checks=True).post(
            "/api/steps/sync/", json.dumps({"key": key, "steps": steps, **more}), content_type="application/json")

    def test_apple_health_sync(self):
        key = self.client.post("/api/steps/key/").json()["key"]
        self.post_json("/steps/add/", {"steps": 1000})
        self.assertContains(self.sync(key, 5432.4), "5,432 steps")   # the higher total, not the sum
        self.assertContains(self.sync(f" {key}", 6000), "6,000 steps")     # replaces the earlier total
        self.assertEqual(self.post_json("/steps/add/", {"add": 20}).json()["steps"], 6000)
        self.assertEqual(self.sync(key, "").status_code, 400)
        self.assertEqual(self.sync("wrong", 9000).status_code, 403)
        self.assertEqual(self.client.post("/api/steps/sync/", "[]", content_type="application/json").status_code, 400)
        self.assertTrue(key.startswith("pivo_"))   # the shortcut only stores keys like this
        self.assertContains(self.client.get("/steps/"), "data-synced=")

        new = self.client.post("/api/steps/key/").json()["key"]
        self.assertNotContains(self.client.get("/steps/"), "data-synced=")   # until the first steps arrive
        self.assertEqual(self.sync(key, 7000).status_code, 403)
        self.client.post("/api/steps/key/delete/")
        self.assertEqual(self.sync(new, 7000).status_code, 403)

    def test_apple_health_calories(self):
        key = self.client.post("/api/steps/key/").json()["key"]
        active = lambda: self.client.get("/steps/").context["kcal_active"]
        for none in ({}, {"calories": ""}, {"calories": "x"}, {"calories": 10**5}):
            self.assertEqual(self.sync(key, 5000, **none).content.decode(), "5,000 steps today in Pivo")
        self.assertEqual(active(), 0)
        self.assertContains(self.sync(key, 6000, calories="1\u00a0312"), "1,312 kcal burned")
        self.post_json("/steps/add/", {"steps": 100})   # other changes to the day keep it
        self.sync(key, 6100)
        self.assertEqual(active(), 1312)
        for page in ("/", "/steps/"):
            self.assertContains(self.client.get(page), 'data-active="1312"')

    def test_shortcut_download(self):
        self.client.logout()   # Safari isn't logged in when the app is on the home screen
        self.assertContains(self.client.get("/steps/get-shortcut/"), "/steps/shortcut/")
        res = self.client.get("/steps/shortcut/")
        self.assertTrue(res.content.startswith(b"AEA1"))   # signed by Apple's tool
        self.assertIn("PivoWalk.shortcut", res["Content-Disposition"])

    def test_step_formats(self):
        from .health_sync import parse_steps
        for value, steps in [("5,432", 5432), ("5.432", 5432), ("5\u202f432", 5432), ("5432 count", 5432),
                             ("5432,7", 5433), (0, 0)]:
            self.assertEqual(parse_steps(value), steps)
        for value in (None, "", "abc", True, -5, 10**9, float("nan"), [1]):
            with self.assertRaises(ValueError):
                parse_steps(value)

    def test_visits_are_saved_to_the_account(self):
        yesterday = timezone.localdate() - timedelta(days=1)
        self.client.get("/steps/")
        self.assertFalse(self.user.visit_days.exists())   # the user's day isn't known yet
        self.client.cookies["tz"] = "UTC"
        self.client.get("/steps/")
        future = timezone.localdate() + timedelta(days=5)
        sent = [yesterday.isoformat(), yesterday.isoformat(), future.isoformat()]
        for _ in range(2):
            dates = self.post_json("/api/visits/", {"dates": sent}).json()["dates"]
        self.assertEqual(dates, [yesterday.isoformat(), timezone.localdate().isoformat()])
        for bad in ({"dates": ["x"]}, {"dates": [1]}, {"dates": None}, {}, "[]"):
            self.assertEqual(self.post_json("/api/visits/", bad).status_code, 400)

    def test_day_follows_the_users_time_zone(self):
        from datetime import datetime, timezone as tz
        from unittest.mock import patch
        self.client.cookies["tz"] = "Europe%2FParis"
        with patch("django.utils.timezone.now", return_value=datetime(2026, 7, 1, 22, 30, tzinfo=tz.utc)):
            self.post_json("/steps/add/", {"steps": 700})   # 00:30 on 2 July in Paris
            key = self.client.post("/api/steps/key/").json()["key"]
            self.sync(key, 800)
        self.assertEqual(DailySummary.objects.get(user=self.user, steps=800).date, date(2026, 7, 2))
        self.assertTrue(self.user.visit_days.filter(date=date(2026, 7, 2)).exists())
        self.client.force_login(self.user)   # the July session has expired by now
        for bad in ("Nope", "../etc", "", "%00"):
            self.client.cookies["tz"] = bad
            self.assertEqual(self.client.get("/steps/").status_code, 200)

    def test_steps_invalid(self):
        self.assertEqual(self.post_json("/steps/add/", {"steps": "x"}).status_code, 400)


class WorkoutTests(PivoTestCase):
    payload = {"name": "Push", "days": ["Mon"], "exercises": [
        {"api_id": "db_7", "name": "Press", "sets": [
            {"reps": 8, "weight_value": 40, "weight_unit": "kg"}, {"reps": ""}]},
        {"name": "Custom"},
    ]}

    def test_save_keeps_weight_and_id(self):
        self.assertEqual(self.post_json("/api/workouts/save/", self.payload).status_code, 200)
        ex = Workout.objects.get().exercises.get(name="Press")
        self.assertEqual(ex.api_id, "db_7")
        self.assertEqual(ex.sets.first().weight_value, 40)

    def test_update(self):
        w = Workout.objects.create(user=self.user, name="Old")
        url = f"/api/workouts/update/{w.id}/"
        self.assertEqual(self.post_json(url, "bad").status_code, 400)
        self.assertEqual(self.post_json(url, self.payload).status_code, 200)
        self.assertEqual(w.exercises.count(), 2)

    def test_dashboard_counts_workout_days(self):
        today = timezone.localdate()
        for days_ago, minutes in [(0, 30), (0, 60), (1, 30), (2, 0), (40, 200)]:
            WorkoutSession.objects.create(user=self.user, date=today - timedelta(days=days_ago), duration_minutes=minutes)
        data = self.client.get("/api/dashboard/month/").json()
        self.assertEqual([data[k] for k in ("workoutDays",)] + [sum(data["weeks"])], [3, 3])

    def test_mark_days_of_this_week(self):
        from datetime import datetime, timezone as tz
        from unittest.mock import patch
        def at(day):   # July 2026: the 1st is a Wednesday
            return patch("django.utils.timezone.now", return_value=datetime(2026, 7, day, 12, tzinfo=tz.utc))
        def mark(day, done=True, status=200):
            r = self.post_json("/api/workouts/mark-day/", {"date": f"2026-07-{day:02}", "done": done})
            self.assertEqual(r.status_code, status)
            return r.json()
        with at(8):
            self.client.force_login(self.user)
            self.assertEqual([d["label"] for d in mark(6)["days"]], ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"])
            self.assertEqual(mark(6)["done"], 1)                 # twice is still one
            self.assertEqual(mark(8)["done"], 2)
            self.assertEqual(self.client.get("/api/dashboard/month/").json()["weeks"], [0, 0, 0, 0, 2])
            self.assertEqual(mark(6, False)["done"], 1)
            WorkoutSession.objects.create(user=self.user, date=date(2026, 7, 7), duration_minutes=20)
            self.assertIn("minutes", mark(7, False, 409)["error"])  # its minutes are kept
            mark(9, status=400)                                   # tomorrow
            mark(5, status=400)                                   # last week
            self.assertEqual(self.post_json("/api/workouts/mark-day/", []).status_code, 400)
        with at(13):                                              # Monday
            self.client.force_login(self.user)
            self.assertEqual(self.client.get("/api/workouts/weekly-summary/").json()["done"], 0)
            self.assertEqual(self.client.get("/api/dashboard/month/").json()["weeks"], [0, 0, 0, 2, 0])

    def test_newest_steps(self):
        self.post_json("/steps/add/", {"steps": 4321})
        self.assertEqual(self.client.get("/api/steps/today/").json(), {"steps": 4321, "active": 0, "synced": "", "minutes_ago": None})

    def test_video_workout_is_one_growing_session(self):
        first = self.post_json("/api/workouts/log-session/", {"duration_minutes": 15}).json()["session"]
        again = self.post_json("/api/workouts/log-session/", {"duration_minutes": 32, "session": first}).json()
        self.assertEqual((again["session"], again["daysAchieved"]), (first, 1))
        self.assertEqual(WorkoutSession.objects.get().duration_minutes, 32)

    def test_calories_burned(self):
        Profile.objects.filter(user=self.user).update(weight=60)
        self.user.refresh_from_db()
        log = lambda **data: self.post_json("/api/workouts/log-session/", data).json()
        first = log(duration_minutes=20, calories=150)
        grown = log(duration_minutes=40, calories=206, session=first["session"])
        self.assertEqual((first["calories"], grown["calories"]), (150, 206))
        WorkoutSession.objects.create(user=self.user, duration_minutes=60)   # from before calories were saved
        WorkoutSession.objects.create(user=self.user)                  # a day marked without the timer
        data = self.client.get("/api/dashboard/month/").json()
        self.assertEqual((data["burnedToday"], data["burned"][-2:]), ({"workouts": 506, "steps": 0, "total": 506}, [0, 506]))
        DailySummary.objects.update_or_create(user=self.user, date=timezone.localdate(), defaults={"steps": 1000, "active_calories": 700})
        data = self.client.get("/api/dashboard/month/").json()
        self.assertEqual(data["burnedToday"], {"workouts": 506, "steps": 34, "total": 700})
        self.assertEqual(log(duration_minutes=30)["calories"], 150)     # 5 MET x 60 kg x 1/2 h
        self.assertEqual(self.client.get("/videos/").context["burn_rates"]["hiit"], 7.5)
        self.assertContains(self.client.get("/steps/"), 'data-per-step="0.0342"')

    def test_burned_calories_come_off_the_food(self):
        burned = lambda day="": self.client.get(f"/meals/day/?date={day}").json()["burned"]
        self.assertEqual(burned(), 0)
        self.post_json("/steps/add/", {"steps": 1000})                  # 34 kcal at 60 kg
        self.post_json("/api/workouts/log-session/", {"duration_minutes": 20, "calories": 150})
        self.assertEqual(burned(), 184)
        DailySummary.objects.update(active_calories=100)
        self.assertEqual(burned(), 184)
        DailySummary.objects.update(active_calories=400)
        self.assertEqual((burned(), burned("2020-01-01")), (400, 0))

    def test_video_workout_stays_with_its_owner(self):
        theirs = WorkoutSession.objects.create(user=User.objects.create_user("other"), duration_minutes=5)
        self.post_json("/api/workouts/log-session/", {"duration_minutes": 20, "session": theirs.pk})
        theirs.refresh_from_db()
        self.assertEqual(theirs.duration_minutes, 5)

    def test_seed_and_search(self):
        call_command("seed_exercises", verbosity=0)
        self.assertEqual(CustomExercise.objects.count(), 182)
        for ex in CustomExercise.objects.all():
            self.assertLessEqual(len(ex.external_id), 50)
        r = self.client.get("/api/exercises/search/?bodyPart=biceps&limit=x")
        self.assertEqual(r.json()["count"], 20)

    def test_exercise_library_reaches_everything(self):
        call_command("seed_exercises", verbosity=0)
        get = lambda query: self.client.get(f"/api/exercises/search/?{query}").json()
        items = [ex for page in range(1, 5) for ex in get(f"limit=50&page={page}")["items"]]
        self.assertEqual((len({ex["id"] for ex in items}), get("limit=50")["total"]), (182, 182))
        self.assertTrue(all("/female/" in ex["still"] and "/female/" in ex["animation"] for ex in items))
        self.assertEqual(get("limit=50&page=5")["items"], [])
        self.assertEqual(get("q=Zottman")["total"], 0)

    def test_saved_workouts_never_show_the_old_photos(self):
        call_command("seed_exercises", verbosity=0)
        old = "https://example.com/man.jpg"
        saved = self.post_json("/api/workouts/save/", {"name": "Legs", "days": [], "exercises": [
            {"name": "Barbell Hip Thrust", "media_url": old}, {"name": "Zottman Curl", "media_url": old}]}).json()
        got = self.client.get(f"/api/workouts/get/{saved['id']}/").json()["exercises"]
        self.assertEqual({ex["name"]: ex["media_url"] for ex in got}, {
            "Barbell Hip Thrust": openreps.media("Barbell_Hip_Thrust")["animation"], "Zottman Curl": ""})
        self.assertEqual({ex["name"]: bool(ex["instructions"]) for ex in got}, {"Barbell Hip Thrust": True, "Zottman Curl": False})

    def test_add_to_workout_from_the_library(self):
        call_command("seed_exercises", verbosity=0)
        added = lambda: [ex["name"] for ex in self.client.get("/api/exercises/search/?added=1").json()["items"]]
        self.assertEqual(added(), [])
        w = Workout.objects.create(user=self.user, name="Core", days=["Mon"])
        plank = {"name": "Plank", "sets": [{"minutes": 0.5}] * 3}
        for _ in range(2):   # a double tap adds it once
            self.assertEqual(self.post_json(f"/api/workouts/add/{w.id}/", plank).status_code, 200)
        self.assertEqual(added(), ["Plank"])
        listed = self.client.get("/api/workouts/list/").json()["workouts"][0]["exercises"]
        self.assertEqual([(ex["name"], [s["minutes"] for s in ex["sets"]]) for ex in listed], [("Plank", [0.5] * 3)])

        theirs = Workout.objects.create(user=User.objects.create_user("other"), name="Theirs")
        self.assertEqual(self.post_json(f"/api/workouts/add/{theirs.id}/", plank).status_code, 400)
        self.assertEqual(theirs.exercises.count(), 0)

    def test_exercise_animations_are_female_and_not_cached(self):
        call_command("seed_exercises", verbosity=0)
        known = set(CustomExercise.objects.values_list("external_id", flat=True))
        self.assertEqual(set(openreps.MATCHES), known)
        ex = self.client.get("/api/exercises/search/?q=Barbell Hip Thrust").json()["items"][0]
        base = settings.OPENREPS_MEDIA
        self.assertEqual(ex["still"], f"{base}/female/still/barbell-hip-thrust.png")
        self.assertEqual(ex["animation"], f"{base}/female/small/barbell-hip-thrust.webp")
        self.assertEqual(openreps.media("Zottman_Curl"), {"still": "", "animation": ""})
        self.assertContains(self.client.get("/sw.js"), f"startsWith('{base}')")


class CommunityTests(PivoTestCase):
    def test_challenge_validation(self):
        for bad in [{"title": ""}, {"title": "Run", "end_date": "bad"}]:
            self.assertEqual(self.post_json("/api/challenges/", bad).status_code, 400)
        self.assertEqual(self.post_json("/api/challenges/", {"title": "Run", "end_date": "2030-01-02"}).status_code, 200)
        self.assertEqual(Challenge.objects.get().end_date, date(2030, 1, 2))

    def test_replies_form_threads(self):
        ann = User.objects.create_user("ann", password="pass12345")
        bob = User.objects.create_user("bob", password="pass12345")
        post = Post.objects.create(user=ann, content="Hi")
        url = f"/api/posts/{post.pk}/comments/"
        first = Comment.objects.create(post=post, user=bob, content="Nice")
        Notification.objects.all().delete()

        reply = self.post_json(url, {"content": "Agreed", "parent": first.pk}).json()["comment"]
        self.assertEqual((reply["parent"], reply["reply_to"]), (first.pk, "bob"))
        self.assertEqual([c["parent"] for c in self.client.get(url).json()["comments"]], [None, first.pk])
        self.assertEqual({(n.recipient, n.text) for n in Notification.objects.all()},
                         {(bob, "replied to your comment"), (ann, "")})

        elsewhere = Comment.objects.create(post=Post.objects.create(user=ann, content="Other"), user=bob, content="x")
        for parent in (elsewhere.pk, 99999, "x", [1]):
            self.assertEqual(self.post_json(url, {"content": "No", "parent": parent}).status_code, 404)

    def test_topics(self):
        for text in ("Loved it #Yoga", "#yoga and #yoga again #run", "#yogamat only", "a&#yoga b/#yoga ##yoga", "none"):
            Post.objects.create(user=self.user, content=text)
        found = lambda tag: [p["content"][:9] for p in self.client.get("/api/posts/", {"tag": tag}).json()["posts"]]
        self.assertEqual(found("yoga"), ["#yoga and", "Loved it "])
        self.assertEqual((found("YOGA"), found("yo"), found(".*"), found("(")), (found("yoga"), [], [], []))
        page = self.client.get("/community/")
        self.assertEqual(page.context["topics"], [("yoga", 2), ("run", 1), ("yogamat", 1)])
        self.assertNotContains(self.client.get("/community/?tag=yoga"), "Group chat</a>")
        ChatGroup.objects.create(tag="yoga", creator=self.user)
        self.assertContains(self.client.get("/community/?tag=%23Yoga"), "/community/groups/yoga/")
        self.assertNotContains(self.client.get("/community/?tag=<script>x"), "<script>x")

    def test_search(self):
        for text in ("Loved it #Yoga", "yoga without a tag", "#morningrun today", "none"):
            Post.objects.create(user=self.user, content=text)
        group = ChatGroup.objects.create(tag="flexible", description="Yoga at home", creator=self.user)
        GroupMessage.objects.create(group=group, user=self.user, text="secretword")
        for title in ("Yoga every day", "10k steps"):
            Challenge.objects.create(creator=self.user, title=title, end_date=date(2030, 1, 1))

        def found(q):
            data = self.client.get("/api/community/search/", {"q": q}).json()
            posts = self.client.get("/api/posts/", {"q": q}).json()["posts"]
            return ([t for t, _ in data["topics"]], [g["tag"] for g in data["groups"]],
                    [c["title"] for c in data["challenges"]], len(posts))

        self.assertEqual(found("#YOGA"), (["yoga"], ["flexible"], ["Yoga every day"], 2))
        self.assertEqual(found("yoga day"), ([], [], ["Yoga every day"], 0))    # every word must be there
        self.assertEqual(found("morning run"), (["morningrun"], [], [], 1))
        self.assertEqual(found("kiki")[3], 4)                                   # posts by this person
        for nothing in ("secretword", "%", "#", "zzz"):                         # messages in groups stay private
            self.assertEqual(found(nothing), ([], [], [], 0), nothing)
        data = self.client.get("/api/community/search/").json()
        self.assertEqual(data, {"topics": [], "groups": [], "challenges": []})
        self.client.logout()
        self.assertEqual(self.client.get("/api/community/search/?q=yoga").status_code, 302)

    def test_bad_page_number(self):
        self.assertEqual(self.client.get("/api/posts/?page=x").status_code, 200)


class GroupChatTests(PivoTestCase):
    def setUp(self):
        super().setUp()
        self.ann = User.objects.create_user("ann", password="pass12345")
        self.assertEqual(self.post_json("/api/groups/", {"tag": "#Morning Run", "description": "6 am"}).json()["tag"], "morningrun")
        self.group = ChatGroup.objects.get()
        self.url = f"/api/groups/{self.group.pk}"

    def listed(self):
        return self.client.get("/api/groups/").json()["groups"]

    def test_open_join_and_chat(self):
        first = self.post_json(f"{self.url}/messages/", {"text": " Hello "}).json()["message"]
        self.client.force_login(self.ann)
        self.assertEqual(self.client.get(f"{self.url}/messages/").status_code, 403)   # members only
        self.assertEqual(self.post_json(f"{self.url}/messages/", {"text": "x"}).status_code, 403)
        self.assertNotContains(self.client.get("/community/groups/morningrun/"), "groupMessages")
        self.post_json(f"{self.url}/join/", {"join": True})
        self.assertEqual((self.listed()[0]["members"], self.listed()[0]["unread"]), (2, 0))
        messages = self.client.get(f"{self.url}/messages/").json()["messages"]
        self.assertEqual([(m["text"], m["can_delete"]) for m in messages], [("Hello", False)])
        mine = self.post_json(f"{self.url}/messages/", {"text": "Hi!"}).json()["message"]
        self.assertEqual(self.client.post(f"/api/groups/messages/{first['id']}/delete/").status_code, 403)

        self.client.force_login(self.user)
        self.assertEqual(self.listed()[0]["unread"], 1)
        new = self.client.get(f"{self.url}/messages/?after={first['id']}").json()["messages"]
        self.assertEqual([m["text"] for m in new], ["Hi!"])
        self.assertEqual(self.listed()[0]["unread"], 0)
        self.assertEqual(self.client.post(f"/api/groups/messages/{mine['id']}/delete/").status_code, 200)   # opened the group

    def test_pictures_and_replies(self):
        send = lambda **data: self.post_json(f"{self.url}/messages/", data)
        buffer = io.BytesIO()
        Image.new("RGB", (40, 30), "pink").save(buffer, "JPEG")
        jpeg = base64.b64encode(buffer.getvalue()).decode()
        sent = send(image=jpeg).json()["message"]
        self.assertEqual((sent["text"], sent["image"]["width"], sent["image"]["height"]), ("", 40, 30))
        self.assertEqual(self.client.get(sent["image"]["url"]).content, buffer.getvalue())
        for bad in ("x", base64.b64encode(b"<svg onload=alert(1)>").decode(), {"a": 1}):
            self.assertEqual(send(image=bad).status_code, 400)

        self.client.force_login(self.ann)
        self.assertEqual(self.client.get(sent["image"]["url"]).status_code, 404)   # members only
        self.post_json(f"{self.url}/join/", {"join": True})
        self.assertEqual(self.client.get(sent["image"]["url"]).status_code, 200)
        reply = send(text="So nice!", reply_to=sent["id"]).json()["message"]["reply_to"]
        self.assertEqual((reply["id"], reply["username"], reply["image"]), (sent["id"], "kiki", sent["image"]))
        elsewhere = GroupMessage.objects.create(
            group=ChatGroup.objects.create(tag="secret"), user=self.user, text="private")
        self.assertIsNone(send(text="Hm", reply_to=elsewhere.pk).json()["message"]["reply_to"])

        self.client.force_login(self.user)
        self.client.post(f"/api/groups/messages/{sent['id']}/delete/")
        self.assertEqual(StoredFile.objects.count(), 0)
        self.assertIsNone(self.client.get(f"{self.url}/messages/").json()["messages"][0]["reply_to"])
        send(image=jpeg)
        self.client.post(f"{self.url}/delete/")   # takes its pictures with it
        self.assertEqual(StoredFile.objects.count(), 0)

    def test_leave_and_delete(self):
        self.client.force_login(self.ann)
        self.post_json(f"{self.url}/join/", {"join": True})
        self.post_json(f"{self.url}/join/", {"join": False})
        self.assertFalse(self.listed()[0]["joined"])
        self.assertEqual(self.client.post(f"{self.url}/delete/").status_code, 404)
        self.client.force_login(self.user)
        self.assertEqual(self.client.post(f"{self.url}/delete/").status_code, 200)
        self.assertEqual(self.listed(), [])

    def test_bad_input(self):
        for tag in ("", "#", "a", "x" * 31, "no/slash", "<b>", None, ["a"]):
            self.assertEqual(self.post_json("/api/groups/", {"tag": tag}).status_code, 400, tag)
        self.assertEqual(self.post_json("/api/groups/", {"tag": "MORNINGRUN"}).status_code, 409)
        for text in ("", "  ", "x" * 1001):
            self.assertEqual(self.post_json(f"{self.url}/messages/", {"text": text}).status_code, 400)
        self.assertEqual(self.client.get(f"{self.url}/messages/?before=x&after=9e9").status_code, 200)

    def test_older_messages(self):
        GroupMessage.objects.bulk_create(GroupMessage(group=self.group, user=self.user, text=str(i)) for i in range(60))
        page = self.client.get(f"{self.url}/messages/").json()
        self.assertEqual((page["messages"][0]["text"], page["messages"][-1]["text"], page["more"]), ("10", "59", True))
        older = self.client.get(f"{self.url}/messages/?before={page['messages'][0]['id']}").json()
        self.assertEqual((len(older["messages"]), older["more"]), (10, False))


def days(start, count):
    return [start + timedelta(days=i) for i in range(count)]


class CycleMathTests(SimpleTestCase):
    today = date(2026, 6, 15)

    def test_average_and_predictions(self):
        # Cycles of 30 and 28 days, last period on 1 June
        logged = days(date(2026, 4, 4), 5) + days(date(2026, 5, 4), 5) + days(date(2026, 6, 1), 5)
        r = analyse(logged, self.today)
        self.assertEqual((r["stats"]["cycle_length"], r["stats"]["period_length"]), (29, 5))
        first = r["upcoming"][0]
        self.assertEqual((first["start"], first["end"]), (date(2026, 6, 30), date(2026, 7, 4)))
        self.assertEqual(first["ovulation"], date(2026, 6, 16))
        self.assertEqual((first["fertile_start"], first["fertile_end"]), (date(2026, 6, 11), date(2026, 6, 17)))
        self.assertEqual(r["status"]["phase"], "fertile")
        self.assertEqual(r["upcoming"][1]["start"], date(2026, 7, 29))

    def test_single_period_uses_defaults(self):
        r = analyse(days(date(2026, 6, 1), 4), self.today, default_cycle=32)
        self.assertEqual(r["upcoming"][0]["start"], date(2026, 7, 3))
        self.assertEqual(r["stats"]["period_length"], 4)

    def test_missing_day_does_not_split_period(self):
        r = analyse([date(2026, 6, 1), date(2026, 6, 3), date(2026, 6, 4)], self.today)
        self.assertEqual(len(r["history"]), 1)

    def test_late_keeps_forecast_in_future(self):
        r = analyse(days(date(2026, 5, 15), 5), self.today)
        self.assertEqual((r["status"]["phase"], r["status"]["late_by"]), ("late", 3))
        self.assertEqual(r["upcoming"][0]["start"], self.today)

    def test_ongoing_period(self):
        r = analyse([date(2026, 6, 14)], self.today)
        self.assertEqual((r["status"]["phase"], r["status"]["period_day"]), ("period", 2))
        self.assertEqual(r["stats"]["period_length"], 5)

    def test_skipped_log_is_ignored_and_irregular_flagged(self):
        self.assertEqual(usable_lengths([28, 29, 57, 28]), [28, 29, 28])
        logged = [date(2026, 3, 1), date(2026, 3, 26), date(2026, 4, 30), date(2026, 6, 1)]
        self.assertTrue(analyse(logged, self.today)["stats"]["irregular"])

    def test_no_data_and_old_data(self):
        self.assertEqual(analyse([], self.today)["status"]["phase"], "none")
        r = analyse([date(2025, 1, 1)], self.today)
        self.assertEqual((r["status"]["phase"], r["upcoming"]), ("stale", []))


class CycleApiTests(PivoTestCase):
    def setUp(self):
        super().setUp()
        self.today = timezone.now().date()

    def test_log_edit_and_remove(self):
        dates = [d.isoformat() for d in days(self.today - timedelta(days=10), 5)]
        r = self.post_json("/api/cycle/periods/", {"add": dates})
        self.assertEqual(r.json()["upcoming"][0]["start"], (self.today + timedelta(days=18)).isoformat())
        self.post_json("/api/cycle/day/", {"date": dates[0], "period": True, "flow": "heavy", "symptoms": ["cramps", "x"], "note": "hi"})
        r = self.post_json("/api/cycle/periods/", {"remove": dates}).json()
        # The note and symptoms survive, empty days are gone
        self.assertEqual(r["days"], {dates[0]: {"period": False, "flow": "", "symptoms": ["cramps"], "moods": [], "note": "hi", "auto": False}})

    def test_rejects_bad_input(self):
        future = (self.today + timedelta(days=3)).isoformat()
        for url, body in [("periods", {"add": [future]}), ("periods", {"add": ["x"]}), ("periods", {"add": "x"}),
                          ("day", {}), ("day", {"date": self.today.isoformat(), "flow": "huge"}),
                          ("settings", {"cycle_length": 5, "period_length": 5}), ("settings", {}), ("periods", "[]")]:
            with self.subTest(url=url, body=body):
                self.assertEqual(self.post_json(f"/api/cycle/{url}/", body).status_code, 400)
        self.assertFalse(CycleDay.objects.exists())

    def test_data_is_private(self):
        self.post_json("/api/cycle/periods/", {"add": [self.today.isoformat()]})
        self.client.force_login(User.objects.create_user("other", password="x"))
        self.assertEqual(self.client.get("/api/cycle/").json()["days"], {})
        self.client.logout()
        self.assertEqual(self.client.get("/api/cycle/").status_code, 302)

    def test_pages(self):
        self.assertEqual(self.client.get("/period/").status_code, 200)
        self.assertContains(self.client.get("/"), 'id="cycleStatus"')


class RecipePhotoTests(TestCase):
    def test_every_built_in_recipe_has_its_own_photo(self):
        from .models import Recipe
        recipes = Recipe.objects.filter(is_default=True)
        covers = {r.cover_url for r in recipes}
        self.assertTrue(recipes)
        self.assertNotIn("", covers)
        self.assertEqual(len(covers), len(recipes))

    def test_own_recipe_does_not_get_a_stock_photo(self):
        from .models import Recipe
        self.assertEqual(Recipe(name="Chicken Rice Bowl").cover_url, "")


class FoodScanTests(TestCase):
    def setUp(self):
        self.client.force_login(User.objects.create_user("scan", password="x"))

    def scan(self, answers):
        with mock.patch.dict("os.environ", {"GEMINI_API_KEY": "secret-key"}), \
             mock.patch("google.genai.Client") as client:
            generate = client.return_value.models.generate_content
            generate.side_effect = answers
            return self.client.post("/meals/scan/", {"image": "aGk="}, content_type="application/json"), generate

    def test_second_model_answers_when_first_is_overloaded(self):
        answer = mock.Mock(text='```json\n{"name": "Toast", "calories": 420.4, "protein": 20}\n```')
        r, generate = self.scan([RuntimeError("503"), answer])
        self.assertEqual(r.json(), {"name": "Toast", "calories": 420, "protein": 20, "carbs": 0, "fat": 0})
        self.assertEqual(generate.call_count, 2)

    def test_failure_does_not_reveal_details(self):
        r, _ = self.scan([RuntimeError("secret-key"), RuntimeError("secret-key")])
        self.assertEqual(r.status_code, 502)
        self.assertNotContains(r, "secret-key", status_code=502)


class ReminderTests(PivoTestCase):
    push = {"endpoint": "https://web.push.apple.com/abc", "keys": {"p256dh": "k", "auth": "a"}}

    def setUp(self):
        super().setUp()
        from . import reminders
        reminders._quiet_until = None

    def at(self, *when):
        from datetime import datetime, timezone as tz
        from unittest.mock import patch
        return patch("fitness.reminders.timezone.now", return_value=datetime(*when, tzinfo=tz.utc))

    def send(self, *when):
        from unittest.mock import patch
        with self.at(*when), patch("fitness.reminders._push", return_value="ok") as push:
            self.assertEqual(self.client_class().get("/api/reminders/send/").status_code, 200)
        return [call.args[0][2]["body"] for call in push.call_args_list]

    def add(self, **data):
        with self.at(2026, 7, 1, 0, 0):   # a Wednesday
            self.client.force_login(self.user)
            self.client.cookies["tz"] = "Europe%2FParis"
            res = self.post_json("/api/reminders/save/", data)
        self.client.force_login(self.user)   # the July session has expired by now
        return res

    def test_alarm_waits_for_the_user(self):
        pill = self.add(kind="medication", name="Iron", time="09:00").json()["id"]
        def waiting(*when):
            with self.at(*when):
                self.client.force_login(self.user)
                return self.client.get("/api/reminders/").json()["reminders"][0]["waiting"]
        self.assertFalse(waiting(2026, 7, 1, 6, 59))
        self.assertTrue(waiting(2026, 7, 1, 7, 20))    # 09:20 in Paris
        self.assertFalse(waiting(2026, 7, 1, 7, 31))
        self.send(2026, 7, 1, 7, 2)                    # also after the notification, until Done
        self.assertTrue(waiting(2026, 7, 1, 7, 20))
        with self.at(2026, 7, 1, 7, 21):
            self.post_json(f"/api/reminders/{pill}/done/", {})
        self.assertFalse(waiting(2026, 7, 1, 7, 22))
        with self.at(2026, 7, 2, 7, 10):               # saved after its time: starts tomorrow
            self.client.force_login(self.user)
            self.assertFalse(self.post_json("/api/reminders/save/", {"id": pill, "time": "09:00"}).json()["waiting"])

    def test_new_reminder_is_noticed_at_once(self):
        Fast.objects.all().delete()
        self.client.force_login(self.user)
        self.post_json("/api/reminders/subscribe/", self.push)
        self.assertEqual(self.send(2026, 7, 1, 7, 0), [])    # nothing due: quiet for a while
        self.add(kind="medication", name="Iron", time="09:02")
        self.assertEqual(self.send(2026, 7, 1, 7, 2), ["Time for: Iron"])

    def test_today_on_the_home_page(self):
        def today(*when):
            with self.at(*when):
                self.client.force_login(self.user)
                self.client.cookies["tz"] = "Europe%2FParis"
                data = self.client.get("/api/reminders/today/").json()
            return data["day"], [(i["name"], i["time"], i["done"]) for i in data["items"]]
        self.assertEqual(today(2026, 7, 1, 6, 0), ("", []))
        Workout.objects.create(user=self.user, name="Leg day", days=["Wed"])
        Workout.objects.create(user=User.objects.create_user("other"), name="Not mine", days=["Wed"])
        self.assertEqual(today(2026, 7, 1, 6, 0), ("", [("Leg day", "", False)]))
        self.assertEqual(today(2026, 6, 30, 6, 0), ("Tomorrow", [("Leg day", "", False)]))
        self.assertEqual(today(2026, 7, 2, 6, 0), ("Wednesday", [("Leg day", "", False)]))
        self.add(kind="workout", time="18:00")
        pill = self.add(kind="medication", name="Iron", time="08:00", days=["Wed"]).json()["id"]
        off = self.add(kind="medication", name="Old", time="09:00").json()["id"]
        self.add(id=off, enabled=False)
        for time in ("10:00", "16:00"):
            self.add(kind="water", time=time)
        self.assertEqual(today(2026, 7, 1, 9, 0),       # 11:00 in Paris
                         ("", [("Iron", "08:00", False), ("Water", "16:00", False), ("Leg day", "18:00", False)]))
        Reminder.objects.filter(pk=pill).update(done_on=date(2026, 7, 1))
        WorkoutSession.objects.create(user=self.user, date=date(2026, 7, 1))
        self.assertEqual(today(2026, 7, 1, 20, 0), ("", [("Iron", "08:00", True), ("Leg day", "18:00", True)]))
        # Thursday, and the water is over
        self.assertEqual(today(2026, 7, 2, 20, 0), ("Tomorrow", [("Water", "10:00", False)]))

    def test_medication_goes_out_once_at_the_local_time(self):
        self.post_json("/api/reminders/subscribe/", self.push)
        r = self.add(kind="medication", name="Iron", time="08:00", days=["Wed"]).json()
        self.assertEqual(self.send(2026, 7, 1, 5, 59), [])
        self.assertEqual(self.send(2026, 7, 1, 6, 0), ["Time for: Iron"])   # 08:00 in Paris
        self.assertEqual(self.client.post(f"/api/reminders/{r['id']}/done/").status_code, 200)
        Reminder.objects.update(done_on=date(2026, 7, 1))
        with self.assertNumQueries(0):                                      # nothing else is due soon
            self.assertEqual(self.send(2026, 7, 1, 6, 1), [])
        self.assertEqual(self.send(2026, 7, 2, 6, 0), [])                   # Thursday
        self.assertEqual(len(self.send(2026, 7, 8, 6, 5)), 1)
        self.assertEqual(self.send(2026, 7, 15, 6, 45), [])                 # too late
        self.add(id=r["id"], enabled=False)
        self.assertEqual(self.send(2026, 7, 22, 6, 0), [])

    def test_medication_repeats_until_done(self):
        self.post_json("/api/reminders/subscribe/", self.push)
        self.add(kind="medication", name="Iron", time="08:00")
        self.add(kind="water", time="08:00")
        sent = [len(self.send(2026, 7, 1, 6, m)) for m in (0, 2, 5, 7, 10, 15, 20)]
        self.assertEqual(sent, [2, 0, 1, 0, 1, 0, 0])
        self.send(2026, 7, 2, 6, 0)
        Reminder.objects.update(done_on=date(2026, 7, 2))
        self.assertEqual(self.send(2026, 7, 2, 6, 5), [])

    def test_reminders_are_listed_in_the_app(self):
        self.add(kind="medication", name="Iron", time="08:00")
        self.send(2026, 7, 1, 6, 0)   # no phone is registered
        self.send(2026, 7, 1, 6, 5)
        texts = [n["text"] for n in self.client.get("/api/notifications/").json()["notifications"]]
        self.assertIn("Time for: Iron (08:00)", texts)
        self.assertEqual(self.user.notifications.filter(url__startswith="/reminders/?ring=").count(), len(texts))
        self.user.notifications.all().delete()
        with self.at(2026, 7, 9, 12, 0):   # the scheduler never ran that day
            self.client.force_login(self.user)
            self.assertEqual(self.client.get("/api/notifications/count/").json()["count"], 1)
            self.assertEqual(self.client.get("/api/notifications/count/").json()["count"], 1)

    def test_workout_follows_the_plan(self):
        self.post_json("/api/reminders/subscribe/", self.push)
        self.add(kind="workout", time="07:30")
        self.assertEqual(self.send(2026, 7, 1, 5, 30), [])
        Workout.objects.create(user=self.user, name="Push", days=["Wed"])
        sent = self.send(2026, 7, 1, 5, 50)
        self.assertEqual(len(sent), 1)
        self.assertIn("see your workout", sent[0])
        self.assertEqual(self.send(2026, 7, 2, 5, 30), [])   # Thursday has no workout

    def test_rejects_bad_and_foreign_data(self):
        for bad in ({"kind": "x", "time": "08:00"}, {"kind": "water"}, {"kind": "water", "time": "8am"},
                    {"kind": "medication", "time": "08:00"}, {"kind": "water", "time": "08:00", "days": []}):
            self.assertEqual(self.add(**bad).status_code, 400)
        r = self.add(kind="water", time="10:00").json()
        for url in ("http://web.push.apple.com/a", "https://localhost/a", "https://evilpush.apple.com.example.com/a"):
            self.assertEqual(self.post_json("/api/reminders/subscribe/", {**self.push, "endpoint": url}).status_code, 400)
        self.client.force_login(User.objects.create_user("other", password="pass12345"))
        self.assertEqual(self.post_json("/api/reminders/save/", {"id": r["id"], "time": "11:00"}).status_code, 400)
        self.client.post(f"/api/reminders/{r['id']}/delete/")
        self.assertEqual(self.user.reminders.count(), 1)

    def test_push_is_encrypted_and_signed(self):
        import base64
        from unittest.mock import Mock, patch
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        raw = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
        sub = {"endpoint": self.push["endpoint"], "keys": {"p256dh": b64(raw), "auth": b64(b"0" * 16)}, "welcome": True}
        with patch("pywebpush.requests.post", return_value=Mock(status_code=201)) as post:
            self.assertEqual(self.post_json("/api/reminders/subscribe/", sub).status_code, 200)
        self.assertIn("authorization", {k.lower() for k in post.call_args.kwargs["headers"]})
        self.assertNotIn(b"Pivo", post.call_args.kwargs["data"])
        self.assertEqual(len(self.client.get("/api/reminders/push-key/").json()["key"]), 87)
        with patch("pywebpush.requests.post", return_value=Mock(status_code=410, text="", reason="Gone")):
            self.post_json("/api/reminders/subscribe/", sub)
        self.assertFalse(self.user.push_subscriptions.exists())


class FastingTests(PivoTestCase):
    def setUp(self):
        super().setUp()
        from . import reminders
        reminders._quiet_until = None
        self.now = timezone.now()

    def ago(self, hours):
        return (self.now - timedelta(hours=hours)).isoformat()

    def do(self, action, status=200, **data):
        res = self.post_json(f"/api/fasting/{action}/", data)
        self.assertEqual(res.status_code, status, res.content)
        return res.json()

    def test_start_edit_end(self):
        self.assertIsNone(self.client.get("/api/fasting/").json()["running"])
        self.do("end", 400)
        self.assertEqual(self.do("start", goal=16, start=self.ago(3))["running"]["goal"], 16)
        self.do("start", 409, goal=12)
        state = self.do("edit", start=self.ago(15), goal=14)
        self.assertEqual(state["running"], {"start": self.ago(15), "goal": 14, "goal_at": self.ago(1), "planned": False})
        self.do("edit", 400, goal=40)
        self.do("edit", 400, start=self.ago(-1))
        self.do("edit", 400, start="yesterday")
        self.do("end", 400, end=self.ago(16))
        state = self.do("end", end=self.ago(0.5))
        self.assertEqual((state["running"], state["last"]["reached"], state["average"], state["count"]), (None, True, 14.5, 1))
        self.do("start", 400, start=self.ago(1))   # inside the fast before
        self.assertEqual(self.do("delete", id=state["last"]["id"])["count"], 0)

    def test_planned_end(self):
        self.do("start", goal=16, start=self.ago(3))
        running = self.do("edit", goal=16, planned_end=self.ago(-7.5))["running"]
        self.assertEqual((running["goal_at"], running["planned"]), (self.ago(-7.5), True))
        for bad in (self.ago(2.5), self.ago(-22), "soon", "2026-07-01T10:00"):   # under 1 hour, over 24, no time, no zone
            self.do("edit", 400, goal=16, planned_end=bad)
        self.assertFalse(self.do("edit", goal=14)["running"]["planned"])
        self.do("edit", start=self.ago(10), goal=14, planned_end=self.ago(1))
        self.assertTrue(self.do("end")["last"]["reached"])   # 10 of the 14 hours, and later than she planned

    def test_whole_day(self):
        Fast.objects.create(user=self.user, start=self.now - timedelta(hours=64), end=self.now - timedelta(hours=50), goal_hours=16)
        self.assertEqual(self.do("start", goal=24, start=self.ago(25))["running"]["goal"], 24)
        state = self.do("end")
        self.assertEqual((state["last"]["goal"], state["last"]["reached"], state["goal"]), (24, True, 16))   # not suggested again

    def test_a_slip_is_not_kept(self):
        self.do("start", goal=12)
        self.assertEqual(self.do("end")["count"], 0)

    def fast(self, start, end, goal=14):
        """Days ago and the hour, like (1, 20.5) for yesterday at 20:30"""
        def at(when):
            noon = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
            return noon - timedelta(days=when[0]) + timedelta(hours=when[1])
        return Fast.objects.create(user=self.user, start=at(start), end=end and at(end), goal_hours=goal)

    def test_streak(self):
        self.fast((6, 20), (5, 12), 16)        # no fast the day after: a new streak
        self.fast((4, 23), (3, 8), 14)   # 9 of 14 hours
        self.fast((3, 20), (2, 12), 16)
        self.fast((2, 20), (1, 12.1), 18)      # 16 of 18 hours
        state = self.client.get("/api/fasting/").json()
        self.assertEqual(state["streak"], 3)
        self.assertEqual([(d["hours"], d["reached"]) for d in state["week"][-6:]],
                         [(16, True), (0, False), (9, True), (16, True), (16.1, True), (0, False)])

    def test_streak_over_midnight(self):
        self.fast((4, 9), (4, 23.9))           # one just before midnight, the next just after
        self.fast((3, 9.5), (2, 0.5))
        self.fast((2, 9), (2, 23.9))
        self.fast((1, 9), (1, 23))
        self.assertEqual(self.client.get("/api/fasting/").json()["streak"], 4)

    def test_history(self):
        self.assertEqual(self.client.get("/api/fasting/history/").json()["fasts"], [])
        self.fast((3, 20), (2, 12), 16)
        self.fast((2, 20), (1, 12), 18)
        Fast.objects.create(user=User.objects.create_user("other"), start=self.now - timedelta(hours=20), end=self.now)
        Fast.objects.create(user=self.user, start=self.now - timedelta(minutes=5))
        data = self.client.get("/api/fasting/history/").json()
        self.assertEqual((data["count"], data["average"], data["longest"], data["streak"], len(data["days"])), (2, 16, 16, 2, 30))
        self.assertEqual([(bool(f["end"]), f["goal"], f["reached"]) for f in data["fasts"]], [(False, 14, False), (True, 18, False), (True, 16, True)])
        self.assertEqual(data["days"][-3:-1], [16, 16])

    def test_private_and_not_for_everyone(self):
        theirs = Fast.objects.create(user=User.objects.create_user("other"), start=self.now - timedelta(hours=20), end=self.now)
        self.assertEqual(self.do("delete", id=theirs.pk)["count"], 0)
        self.assertTrue(Fast.objects.filter(pk=theirs.pk).exists())
        for change in ({"age": 17}, {"age": 30, "weight": 45}):
            Profile.objects.filter(user=self.user).update(**change)
            self.assertTrue(self.client.get("/api/fasting/").json()["blocked"])
            self.do("start", 400, goal=12)

    def test_goal_is_announced_once(self):
        PushSubscription.objects.create(user=self.user, endpoint="https://web.push.apple.com/x", p256dh="k", auth="a")
        Fast.objects.create(user=self.user, start=self.now - timedelta(hours=12, minutes=1), goal_hours=12)
        from . import reminders
        with mock.patch("fitness.reminders._push", return_value="ok") as push:
            for _ in range(2):
                reminders._quiet_until = None
                self.client.get("/api/reminders/send/")
        self.assertEqual([call.args[0][2]["url"] for call in push.call_args_list], ["/#fasting"])
        self.assertEqual(self.user.notifications.count(), 1)


class AutoPeriodTests(PivoTestCase):
    """The forecast marks periods by itself. Cycle 28 days, period 5 days."""
    start = date(2026, 6, 1)

    def on(self, day):
        """The marked days and data when the app is opened on a day."""
        from .cycle_views import cycle_data
        data = cycle_data(self.user, day)
        return sorted(date.fromisoformat(d) for d, log in data["days"].items() if log["period"]), data

    def post(self, day, url="periods", **data):
        from unittest.mock import patch
        with patch("fitness.cycle_views._user_today", return_value=day):
            res = self.post_json(f"/api/cycle/{url}/", {k: [d.isoformat() for d in v] if k in ("add", "remove") else v
                                                       for k, v in data.items()})
        self.assertEqual(res.status_code, 200)

    def test_starts_and_ends_by_itself(self):
        self.post(self.start, add=[self.start])
        self.assertEqual(self.on(date(2026, 6, 3))[0], days(self.start, 3))
        self.assertEqual(self.on(date(2026, 6, 20))[0], days(self.start, 5))
        marked, data = self.on(date(2026, 6, 29))
        self.assertEqual(marked, days(self.start, 5) + [date(2026, 6, 29)])
        self.assertEqual((data["status"]["phase"], data["history"][0]["auto"], data["stats"]["cycles_used"]), ("period", True, 0))
        marked, _ = self.on(date(2026, 8, 10))   # nothing opened for weeks
        self.assertEqual(marked, days(self.start, 5) + days(date(2026, 6, 29), 5) + days(date(2026, 7, 27), 5))

    def test_unmarked_days_stay_unmarked(self):
        self.post(self.start, add=[self.start])
        self.on(date(2026, 6, 29))
        self.post(date(2026, 6, 29), remove=[date(2026, 6, 29)])
        marked, data = self.on(date(2026, 7, 2))
        self.assertEqual((marked, data["status"]["phase"]), (days(self.start, 5), "late"))
        self.post(date(2026, 7, 2), add=[date(2026, 7, 2)])   # it starts, and is completed again
        marked, data = self.on(date(2026, 7, 20))
        self.assertEqual(marked, days(self.start, 5) + days(date(2026, 7, 2), 5))
        self.assertEqual(data["stats"]["cycle_length"], 31)

    def test_ending_early_and_short_periods(self):
        self.post(self.start, add=[self.start])
        self.on(date(2026, 6, 4))
        self.post(date(2026, 6, 4), remove=[date(2026, 6, 4)])
        self.assertEqual(self.on(date(2026, 6, 10))[0], days(self.start, 3))
        self.post(date(2026, 6, 25), add=days(date(2026, 6, 20), 2))   # two days, entered afterwards
        self.assertEqual(self.on(date(2026, 6, 26))[0], days(self.start, 3) + days(date(2026, 6, 20), 2))

    def test_real_start_replaces_the_guess(self):
        for real in (date(2026, 7, 9), date(2026, 6, 25)):   # after and before the guessed 29 June
            CycleDay.objects.all().delete()
            self.post(self.start, add=[self.start])
            self.on(date(2026, 7, 9))
            self.post(date(2026, 7, 9), url="day", date=real.isoformat(), period=True)
            self.assertEqual(self.on(date(2026, 7, 16))[0], days(self.start, 5) + days(real, 5))


class LoginErrorTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("ana", password="right-password")

    def test_wrong_password_is_explained_and_keeps_the_username(self):
        response = self.client.post("/login/", {"username": "ana", "password": "wrong"})
        self.assertContains(response, "Wrong username or password")
        self.assertContains(response, 'value="ana"')

    def test_capitals_in_the_username_do_not_matter(self):
        response = self.client.post("/login/", {"username": "Ana ", "password": "right-password"})
        self.assertRedirects(response, "/", fetch_redirect_response=False)

    def test_capitals_matter_when_two_accounts_differ_only_by_them(self):
        User.objects.create_user("ANA", password="other-password")
        response = self.client.post("/login/", {"username": "Ana", "password": "right-password"})
        self.assertContains(response, "Wrong username or password")

    def test_out_of_date_form_shows_our_own_page(self):
        client = self.client_class(enforce_csrf_checks=True)
        response = client.post("/login/", {"username": "ana", "password": "x"})
        self.assertContains(response, "Back to login", status_code=403)
        client.force_login(self.user)
        response = client.post("/login/", {"username": "ana", "password": "x"})
        self.assertContains(response, "You are logged in as ana", status_code=403)

    def test_login_form_is_not_cached_and_is_skipped_when_logged_in(self):
        self.assertIn("no-store", self.client.get("/login/")["Cache-Control"])
        self.client.force_login(self.user)
        self.assertRedirects(self.client.get("/login/"), "/", fetch_redirect_response=False)


class StarterPlanTests(TestCase):
    ANSWERS = {"age": "25", "weight": "60", "height": "165", "objective": "maintain"}

    def sign_up(self):
        user = User.objects.create_user("new", password="pass12345")
        self.client.force_login(user)
        self.assertRedirects(self.client.post("/questions/", self.ANSWERS), "/profile/")
        return user

    def test_new_users_start_with_the_plan(self):
        from django.core.management import call_command
        from .models import WorkoutExercise
        call_command("seed_exercises")
        self.sign_up()
        listed = self.client.get("/api/workouts/list/").json()["workouts"]
        self.assertEqual([w["days"] for w in listed], [["Mon"], ["Tue"], ["Thu"], ["Sat"]])
        self.assertEqual(len(listed[1]["exercises"][0]["sets"]), 4)
        for ex in WorkoutExercise.objects.all():
            with self.subTest(exercise=ex.name):
                self.assertTrue(CustomExercise.objects.filter(name=ex.name).exists())
                self.assertTrue(ex.media_url)

    def test_gender_is_not_asked(self):
        self.sign_up()
        for url in ["/questions/", "/profile/"]:
            self.assertNotContains(self.client.get(url), "Gender")

    def test_a_deleted_plan_does_not_come_back(self):
        user = self.sign_up()
        self.assertEqual(Workout.objects.filter(user=user).count(), 4)
        Workout.objects.filter(user=user).delete()
        self.client.post("/questions/", self.ANSWERS)
        self.assertFalse(Workout.objects.filter(user=user).exists())

    def test_forms_keep_what_was_typed(self):
        response = self.client.post("/register/", {
            "username": "ana", "email": "ana@example.com", "password": "a", "confirmation": "b"})
        self.assertContains(response, "Passwords must match")
        self.assertContains(response, 'value="ana@example.com"')
        self.sign_up()
        page = self.client.get("/questions/")
        self.assertContains(page, "Your details")
        self.assertContains(page, 'value="165"')
        self.assertContains(page, 'value="maintain" checked')


class ProgressTests(PivoTestCase):
    def workout(self):
        body = {"name": "Leg day", "days": ["Mon"], "exercises": [{"name": "Barbell Squat", "sets": [
            {"reps": 8, "reps_max": 12, "weight_value": 40}, {"reps": 8, "reps_max": 5}]}]}
        return self.post_json("/api/workouts/save/", body).json()["id"]

    def test_rep_ranges_are_saved(self):
        sets = self.client.get(f"/api/workouts/get/{self.workout()}/").json()["exercises"][0]["sets"]
        self.assertEqual([(s["reps"], s["reps_max"]) for s in sets], [(8, 12), (8, 0)])

    def test_holds_are_timed(self):
        call_command("seed_exercises")
        body = {"name": "Core", "days": ["Mon"], "exercises": [
            {"name": "Plank", "sets": [{"reps": 0, "minutes": 0.75}]}, {"name": "Barbell Squat", "sets": [{"reps": 8}]}]}
        pk = self.post_json("/api/workouts/save/", body).json()["id"]
        plank, squat = self.client.get(f"/api/workouts/get/{pk}/").json()["exercises"]
        self.assertEqual((plank["timed"], squat["timed"]), (True, False))
        self.assertEqual(plank["sets"][0]["minutes"], 0.75)

    def test_new_weights_are_kept(self):
        pk = self.workout()
        Workout.objects.filter(pk=pk).update(created_at=timezone.now() - timedelta(days=7))
        def save(kg, sets=3):
            body = {"name": "Leg day", "days": ["Mon"], "exercises": [
                {"name": "Barbell Squat", "sets": [{"reps": 8, "weight_value": kg}] * sets}]}
            self.assertEqual(self.post_json(f"/api/workouts/update/{pk}/", body).status_code, 200)
            ex = self.client.get(f"/api/workouts/get/{pk}/").json()["exercises"][0]
            self.assertEqual(len(ex["sets"]), sets)
            return [x["kg"] for x in ex["lifts"]]
        self.assertEqual(save(40, sets=5), [])          # same weight, more sets
        self.assertEqual(save(42.5), [42.5, 40])        # keeps the one it began with
        self.assertEqual(save(45, sets=4), [45, 40])    # same day: replaces today's
        self.assertEqual(save(0), [45, 40])

    def test_weight_history(self):
        today = timezone.localdate()
        WeightEntry.objects.create(user=self.user, date=today - timedelta(days=10), kg=62)
        self.post_json("/api/profile/weight/", {"weight": 61})
        self.post_json("/api/profile/weight/", {"weight": 60.5})
        line = self.client.get("/api/dashboard/month/").json()["weight"]
        self.assertEqual((len(line), line[0], line[-2], line[-1]), (30, 62, 62, 60.5))
        self.assertContains(self.client.get("/profile/"), "(-1.5)")

    def test_first_weight_change_keeps_the_old_weight(self):
        today = timezone.localdate()
        day = lambda n: (today - timedelta(days=n)).isoformat()
        User.objects.filter(pk=self.user.pk).update(date_joined=timezone.now() - timedelta(days=5))
        Profile.objects.update_or_create(user=self.user, defaults={"weight": 60})
        points = lambda: [p for p in self.client.get("/api/dashboard/month/").json()["weighed"] if p]
        self.post_json("/api/profile/weight/", {"weight": 58})
        self.assertEqual(points(), [60, 58])
        # A day before fills in the history, the current weight stays
        self.assertEqual(self.post_json("/api/profile/weight/", {"weight": 59, "date": day(2)}).json()["weight"], 58)
        self.assertEqual(points(), [60, 59, 58])
        self.post_json("/api/profile/weight/", {"weight": 63, "date": day(50)})
        self.assertEqual(points(), [63, 60, 59, 58])
        for bad in (day(-3), "soon", 5):
            self.assertEqual(self.post_json("/api/profile/weight/", {"weight": 58, "date": bad}).status_code, 400)

    def test_delete_account(self):
        self.workout()
        StoredFile.objects.create(name="me.jpg", data="")
        Profile.objects.filter(user=self.user).update(avatar="me.jpg")
        other = User.objects.create_user("other")
        ChatGroup.objects.create(tag="run", creator=self.user)
        self.assertEqual(self.client.get("/profile/delete/").status_code, 200)
        self.assertContains(self.client.post("/profile/delete/", {"password": "no"}), "Nothing was deleted")
        self.assertRedirects(self.client.post("/profile/delete/", {"password": "pass12345"}), "/login/")
        self.assertEqual(list(User.objects.all()), [other])
        self.assertFalse(Workout.objects.exists() or StoredFile.objects.exists())
        self.assertTrue(ChatGroup.objects.exists())   # other people's messages stay

    def test_weak_passwords_are_refused(self):
        self.client.logout()
        for password in ["1", "12345678901", "password1"]:
            self.client.post("/register/", {"username": "eva", "email": "e@x.com", "password": password, "confirmation": password})
            self.assertFalse(User.objects.filter(username="eva").exists())
        good = "gym-rosa-2026"
        self.client.post("/register/", {"username": "eva", "email": "e@x.com", "password": good, "confirmation": good})
        self.assertTrue(User.objects.filter(username="eva").exists())
