"""
Seed the CustomExercise table with the free-exercise-db exercises that have an OpenReps animation.

Dataset: https://github.com/yuhonas/free-exercise-db
Animations: see fitness/openreps.py
"""
import gzip
import json
import os
from django.core.management.base import BaseCommand

FIXTURE = os.path.join(os.path.dirname(__file__), "..", "..", "fixtures", "exercises.json.gz")


class Command(BaseCommand):
    help = "Seed exercises from bundled fixture (idempotent)"

    def add_arguments(self, parser):
        parser.add_argument("--force", action="store_true", help="Re-seed even if exercises already exist")

    def handle(self, *args, **options):
        from fitness.models import CustomExercise

        if not options["force"] and CustomExercise.objects.exists():
            # Auto-fix: if all exercises have empty target it means the camelCase bug hit them
            needs_fix = not CustomExercise.objects.exclude(target="").exists()
            if not needs_fix:
                self.stdout.write("Exercises already seeded.")
                return
            self.stdout.write("Reseeding to fix muscle target data...")

        try:
            with gzip.open(FIXTURE, "rb") as f:
                data = json.loads(f.read().decode("utf-8"))
        except Exception as e:
            self.stderr.write(f"Failed to load exercise fixture: {e}")
            return

        self.stdout.write(f"Importing {len(data)} exercises...")

        objs = []
        for ex in data:
            ex_id = ex.get("id", "")
            if not ex_id:
                continue
            # primaryMuscles is camelCase in the free-exercise-db JSON
            primary = ex.get("primaryMuscles") or []
            secondary = ex.get("secondaryMuscles") or []
            body_part = ex.get("category", "")

            objs.append(CustomExercise(
                external_id=ex_id[:50],  # column limit; ids stay unique when cut
                name=ex.get("name", ""),
                body_part=body_part,
                equipment=ex.get("equipment") or "",
                target=primary[0] if primary else "",
                secondary_muscles=secondary,
                instructions=ex.get("instructions", []),
                level=ex.get("level") or "",
                force=ex.get("force") or "",
                mechanic=ex.get("mechanic") or "",
                category=body_part,
            ))

        # Single bulk query instead of one per exercise
        CustomExercise.objects.bulk_create(
            objs,
            update_conflicts=True,
            update_fields=[
                "name", "body_part", "equipment", "target", "secondary_muscles",
                "instructions", "level", "force", "mechanic", "category",
            ],
            unique_fields=["external_id"],
        )

        self.stdout.write(self.style.SUCCESS(f"Done — {len(objs)} exercises seeded."))
