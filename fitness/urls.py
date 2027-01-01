from django.urls import path
from django.contrib.auth import views as auth_views
from . import cycle_views, fasting, groups, health_sync, reminders, views, visits

urlpatterns = [
    path("", views.index, name="index"),

    path("login/", views.login_view, name="login"),
    path("logout/", views.logout_view, name="logout"),
    path("register/", views.register, name="register"),

    path("password-reset/", auth_views.PasswordResetView.as_view(
        template_name="registration/password_reset_form.html",
        email_template_name="registration/password_reset_email.html",
        subject_template_name="registration/password_reset_subject.txt",
    ), name="password_reset"),
    path("password-reset/done/", auth_views.PasswordResetDoneView.as_view(
        template_name="registration/password_reset_done.html",
    ), name="password_reset_done"),
    path("reset/<uidb64>/<token>/", auth_views.PasswordResetConfirmView.as_view(
        template_name="registration/password_reset_confirm.html",
    ), name="password_reset_confirm"),
    path("reset/done/", auth_views.PasswordResetCompleteView.as_view(
        template_name="registration/password_reset_complete.html",
    ), name="password_reset_complete"),

    path("profile/", views.profile, name="profile"),
    path("profile/delete/", views.delete_account, name="delete_account"),
    path("api/profile/weight/", views.api_update_weight, name="api_update_weight"),
    path("profile/avatar/", views.upload_avatar, name="upload_avatar"),
    path("profile/progress/add/", views.upload_progress_photo, name="upload_progress_photo"),
    path("profile/progress/delete/<int:pk>/", views.delete_progress_photo, name="delete_progress_photo"),
    path("questions/", views.questions, name="questions"),

    path("workouts/", views.workouts, name="workouts"),
    path("log-workout/", views.log_workout, name="log_workout"),
    path("add-workout/", views.add_workout, name="add_workout"),
    path("exercise-list/", views.exercise_list, name="exercise_list"),
    path("add-exercise/", views.add_exercise, name="add_exercise"),

    path("meals/", views.meals, name="meals"),
    path("recipes/", views.recipes, name="recipes"),
    path("recipes/add/", views.add_recipe, name="add_recipe"),
    path("recipes/delete/<int:pk>/", views.delete_recipe, name="delete_recipe"),
    path("recipes/<int:pk>/save/", views.save_recipe, name="save_recipe"),
    path("recipes/<int:pk>/log/", views.log_recipe_as_meal, name="log_recipe_as_meal"),
    path("steps/", views.steps, name="steps"),
    path("dashboard/", views.dashboard, name="dashboard"),
    path("ai/", views.ai, name="ai"),
    path("help/", views.help_view, name="help"),
    path("privacy/", views.privacy, name="privacy"),
    path("videos/", views.videos, name="videos"),

    path("meals/search/", views.meal_search, name="meal_search"),
    path("meals/scan/", views.food_scan, name="food_scan"),
    path("meals/log/", views.meal_log, name="meal_log"),
    path("meals/goals/", views.meal_goals, name="meal_goals"),
    path("meals/clear-today/", views.clear_today_meals, name="clear_today_meals"),

    path("steps/add/", views.steps_add_manual, name="steps_add_manual"),

    path("api/steps/sync/", health_sync.sync_steps, name="sync_steps"),
    path("steps/get-shortcut/", health_sync.shortcut_page, name="get_shortcut"),
    path("steps/shortcut/", health_sync.shortcut_file, name="steps_shortcut"),
    path("api/steps/key/", health_sync.create_key, name="create_step_key"),
    path("api/steps/key/delete/", health_sync.delete_key, name="delete_step_key"),

    path("reminders/", reminders.page, name="reminders"),
    path("api/reminders/", reminders.list_reminders, name="api_reminders"),
    path("api/reminders/today/", reminders.today, name="reminders_today"),
    path("api/reminders/save/", reminders.save_reminder, name="save_reminder"),
    path("api/reminders/<int:pk>/delete/", reminders.delete_reminder, name="delete_reminder"),
    path("api/reminders/<int:pk>/done/", reminders.done, name="reminder_done"),
    path("api/reminders/push-key/", reminders.push_key, name="push_key"),
    path("api/reminders/subscribe/", reminders.subscribe, name="push_subscribe"),
    path("api/reminders/send/", reminders.send_due, name="send_reminders"),

    path("api/fasting/", fasting.state, name="api_fasting"),
    path("api/fasting/history/", fasting.history, name="fasting_history"),
    path("api/fasting/start/", fasting.change, {"action": "start"}, name="fasting_start"),
    path("api/fasting/edit/", fasting.change, {"action": "edit"}, name="fasting_edit"),
    path("api/fasting/end/", fasting.change, {"action": "end"}, name="fasting_end"),
    path("api/fasting/delete/", fasting.change, {"action": "delete"}, name="fasting_delete"),

    path("api/visits/", visits.visits, name="visits"),

    path("ai/suggest/", views.ai_suggest, name="ai_suggest"),

    path("api/workouts/save/", views.api_save_workout, name="api_save_workout"),
    path("api/workouts/list/", views.api_list_workouts, name="api_list_workouts"),
    path("api/workouts/get/<int:id>/", views.api_get_workout, name="api_get_workout"),
    path("api/workouts/add/<int:id>/", views.api_add_to_workout, name="api_add_to_workout"),
    path("api/workouts/delete/<int:id>/", views.api_delete_workout, name="api_delete_workout"),
    path("api/workouts/log-session/", views.api_log_session, name="api_log_session"),
    path("api/workouts/mark-day/", views.api_mark_day, name="api_mark_day"),
    path("api/steps/today/", views.steps_now, name="steps_now"),
    path("api/workouts/weekly-summary/", views.api_weekly_summary, name="api_weekly_summary"),
    path("api/workouts/update/<int:id>/", views.api_update_workout, name="api_update_workout"),

    path("manifest.json", views.pwa_manifest, name="pwa_manifest"),
    path("sw.js", views.pwa_sw, name="pwa_sw"),
    path("media/db/<str:name>", views.serve_stored_file, name="serve_stored_file"),
    path("api/exercises/search/", views.search_exercises, name="search_exercises"),


path("meals/day/", views.meals_day),
path("api/dashboard/month/", views.api_dashboard_month),

    path("period/", cycle_views.period, name="period"),
    path("api/cycle/", cycle_views.api_cycle, name="api_cycle"),
    path("api/cycle/periods/", cycle_views.api_cycle_periods, name="api_cycle_periods"),
    path("api/cycle/day/", cycle_views.api_cycle_day, name="api_cycle_day"),
    path("api/cycle/settings/", cycle_views.api_cycle_settings, name="api_cycle_settings"),

    path("community/", views.community, name="community"),
    path("community/groups/<str:tag>/", groups.group_page, name="group"),
    path("api/groups/", groups.groups, name="api_groups"),
    path("api/groups/<int:pk>/join/", groups.join, name="join_group"),
    path("api/groups/<int:pk>/delete/", groups.delete_group, name="delete_group"),
    path("api/groups/<int:pk>/messages/", groups.messages, name="group_messages"),
    path("api/groups/messages/<int:pk>/image/", groups.message_image, name="group_message_image"),
    path("api/groups/messages/<int:pk>/delete/", groups.delete_message, name="delete_group_message"),
    path("api/community/search/", views.api_community_search, name="api_community_search"),
    path("api/posts/", views.api_posts, name="api_posts"),
    path("api/posts/<int:pk>/like/", views.api_post_like, name="api_post_like"),
    path("api/posts/<int:pk>/delete/", views.api_post_delete, name="api_post_delete"),
    path("api/posts/<int:pk>/comments/", views.api_post_comments, name="api_post_comments"),

    path("api/notifications/", views.api_notifications, name="api_notifications"),
    path("api/notifications/count/", views.api_notifications_count, name="api_notifications_count"),
    path("api/notifications/read/", views.api_notifications_read, name="api_notifications_read"),

    path("api/challenges/", views.api_challenges, name="api_challenges"),
    path("api/challenges/<int:pk>/join/", views.api_challenge_join, name="api_challenge_join"),
]
