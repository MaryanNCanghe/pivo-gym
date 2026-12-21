import json
from datetime import date, timedelta

from django.contrib.auth.models import User
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from .models import (
    Challenge, CustomExercise, DailySummary, MealEntry, Profile, Recipe, Workout,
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

    def test_recipe_numbers(self):
        before = Recipe.objects.count()
        self.client.post("/recipes/add/", {"name": "Cake", "calories": "1.5"})
        self.client.post("/recipes/add/", {"name": "Pie", "calories": "lots"})
        self.assertEqual(Recipe.objects.count(), before + 1)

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
