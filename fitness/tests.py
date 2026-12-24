import json
from datetime import date, timedelta

from django.contrib.auth.models import User
from django.core.management import call_command
from unittest import mock

from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from . import foods
from .cycle import analyse, usable_lengths
from .models import (
    Challenge, CustomExercise, CycleDay, DailySummary, MealEntry, Profile, Recipe, Workout,
)


class PivoTestCase(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("kiki", "kiki@example.com", "pass12345")
        Profile.objects.filter(user=self.user).update(
            gender="female", age=30, weight=60, height=165, objective="maintain")
        self.user = User.objects.get(pk=self.user.pk)
        self.client.force_login(self.user)

    def post_json(self, url, data):
        body = data if isinstance(data, str) else json.dumps(data)
        return self.client.post(url, data=body, content_type="application/json")


class PageTests(PivoTestCase):
    def test_pages_load(self):
        for url in ["/", "/profile/", "/questions/", "/workouts/", "/log-workout/",
                    "/add-workout/", "/exercise-list/", "/meals/", "/recipes/", "/steps/",
                    "/dashboard/", "/ai/", "/help/", "/privacy/", "/videos/", "/community/"]:
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).status_code, 200)

    def test_add_exercise_redirects_to_builder(self):
        self.assertRedirects(self.client.get("/add-exercise/"), "/add-workout/")

    def test_dashboard_shows_todays_steps(self):
        self.post_json("/steps/add/", {"steps": 4321})
        self.assertContains(self.client.get("/dashboard/"), 'data-steps="4321"')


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
        good = {"gender": "male", "age": "31", "weight": "70.5", "height": "180", "objective": "gain"}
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

    def sync(self, key, steps):
        from django.test import Client
        return Client(enforce_csrf_checks=True).post(
            "/api/steps/sync/", json.dumps({"key": key, "steps": steps}), content_type="application/json")

    def test_apple_health_sync(self):
        key = self.client.post("/api/steps/key/").json()["key"]
        self.post_json("/steps/add/", {"steps": 1000})
        self.assertContains(self.sync(key, 5432.4), "5,432 steps")   # the higher total, not the sum
        self.assertContains(self.sync(key, 6000), "6,000 steps")     # replaces the earlier total
        self.assertEqual(self.post_json("/steps/add/", {"add": 20}).json()["steps"], 6000)
        self.assertEqual(self.sync(key, "").status_code, 400)
        self.assertEqual(self.sync("wrong", 9000).status_code, 403)
        self.assertEqual(self.client.post("/api/steps/sync/", "[]", content_type="application/json").status_code, 400)
        self.assertTrue(key.startswith("pivo_"))   # the shortcut only stores keys like this
        self.assertContains(self.client.get("/steps/"), "Connected")

        new = self.client.post("/api/steps/key/").json()["key"]
        self.assertContains(self.client.get("/steps/"), "Add shortcut")   # until the first steps arrive
        self.assertEqual(self.sync(key, 7000).status_code, 403)
        self.client.post("/api/steps/key/delete/")
        self.assertEqual(self.sync(new, 7000).status_code, 403)

    def test_shortcut_download(self):
        res = self.client.get("/steps/shortcut/")
        self.assertTrue(res.content.startswith(b"AEA1"))   # signed by Apple's tool
        self.assertIn("Pivo Steps.shortcut", res["Content-Disposition"])

    def test_step_formats(self):
        from .health_sync import parse_steps
        for value, steps in [("5,432", 5432), ("5.432", 5432), ("5\u202f432", 5432), ("5432 count", 5432),
                             ("5432,7", 5433), (0, 0)]:
            self.assertEqual(parse_steps(value), steps)
        for value in (None, "", "abc", True, -5, 10**9, float("nan"), [1]):
            with self.assertRaises(ValueError):
                parse_steps(value)

    def test_day_follows_the_users_time_zone(self):
        from datetime import datetime, timezone as tz
        from unittest.mock import patch
        self.client.cookies["tz"] = "Europe%2FParis"
        with patch("django.utils.timezone.now", return_value=datetime(2026, 7, 1, 22, 30, tzinfo=tz.utc)):
            self.post_json("/steps/add/", {"steps": 700})   # 00:30 on 2 July in Paris
            key = self.client.post("/api/steps/key/").json()["key"]
            self.sync(key, 800)
        self.assertEqual(DailySummary.objects.get(user=self.user, steps=800).date, date(2026, 7, 2))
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

    def test_seed_and_search(self):
        call_command("seed_exercises", verbosity=0)
        self.assertEqual(CustomExercise.objects.count(), 873)
        for ex in CustomExercise.objects.all():
            self.assertLessEqual(len(ex.external_id), 50)
        r = self.client.get("/api/exercises/search/?bodyPart=biceps&limit=x")
        self.assertEqual(r.json()["count"], 20)


class CommunityTests(PivoTestCase):
    def test_challenge_validation(self):
        for bad in [{"title": ""}, {"title": "Run", "end_date": "bad"}]:
            self.assertEqual(self.post_json("/api/challenges/", bad).status_code, 400)
        self.assertEqual(self.post_json("/api/challenges/", {"title": "Run", "end_date": "2030-01-02"}).status_code, 200)
        self.assertEqual(Challenge.objects.get().end_date, date(2030, 1, 2))

    def test_bad_page_number(self):
        self.assertEqual(self.client.get("/api/posts/?page=x").status_code, 200)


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
        self.assertEqual(r["days"], {dates[0]: {"period": False, "flow": "", "symptoms": ["cramps"], "moods": [], "note": "hi"}})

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
        self.assertContains(self.client.get("/"), "Log your last period")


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
             mock.patch("fitness.views.google_genai") as genai:
            generate = genai.Client.return_value.models.generate_content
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
