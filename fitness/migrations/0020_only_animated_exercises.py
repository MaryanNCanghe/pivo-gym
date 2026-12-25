from django.db import migrations

from fitness.openreps import MATCHES


def delete_old_exercises(apps, schema_editor):
    # Saved workouts keep their own copy of each exercise, so they are not affected
    apps.get_model("fitness", "CustomExercise").objects.exclude(external_id__in=MATCHES).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("fitness", "0019_group_chats"),
    ]

    operations = [
        migrations.RunPython(delete_old_exercises, migrations.RunPython.noop),
        migrations.RemoveField(model_name="customexercise", name="image_url"),
        migrations.RemoveField(model_name="customexercise", name="gif_url"),
    ]
