"""Cover photos for the built-in recipes, from Pexels (free licence, no credit required).

Each photo is on https://www.pexels.com/photo/<id>/
"""
PHOTO_IDS = {
    "Greek Yogurt Parfait": 7646663,
    "Egg White Omelette": 1437268,
    "Grilled Chicken Salad": 13312316,
    "Tuna & Quinoa Bowl": 17597485,
    "Baked Salmon & Steamed Veggies": 16020705,
    "Turkey Meatballs & Zucchini Noodles": 14343072,
    "Apple & Almond Butter": 33489594,
    "Oatmeal with Fruits & Nuts": 28286256,
    "Whole Grain Toast & Eggs": 7936728,
    "Chicken Rice Bowl": 5836775,
    "Turkey & Veggie Wrap": 29535635,
    "Pasta Primavera with Chicken": 34429589,
    "Salmon Stir-Fry with Rice": 10156758,
    "PB Banana Smoothie Bowl": 33669182,
    "Eggs, Bacon & Toast": 5836427,
    "Beef & Rice Bowl": 12916880,
    "Chicken Pasta Bake": 14930730,
    "Steak & Sweet Potato": 34870514,
    "Salmon, Rice & Avocado": 16507285,
    "Oats & Banana Pre-Workout": 33874706,
    "Chicken & Rice Recovery Bowl": 30635713,
}


def photo_url(name):
    photo = PHOTO_IDS.get(name)
    if not photo:
        return ""
    return (f"https://images.pexels.com/photos/{photo}/pexels-photo-{photo}.jpeg"
            "?auto=compress&cs=tinysrgb&w=640&h=360&fit=crop")
