"""Food search on USDA FoodData Central. All nutrition values are per 100 g."""
import re
from concurrent.futures import ThreadPoolExecutor

URL = "https://api.nal.usda.gov/fdc/v1/foods/search"
GENERIC = ["Foundation", "SR Legacy", "Survey (FNDDS)"]
PLAIN_WORDS = {"raw", "whole", "fresh", "plain", "cooked", "boiled", "grilled", "baked", "roasted",
               "nfs", "ns"}  # nfs / ns: "not further specified"
MAIN_NUTRIENTS = {1008, 2047, 2048, 1003, 1004, 1005}  # energy, protein, fat, carbs
CATEGORY_WORDS = {"fish", "beverage"}  # as in "Fish, salmon, raw"


def _words(text):
    """Lowercase words without plural endings, so "Eggs" matches "egg"."""
    out = []
    for w in re.findall(r"[a-z0-9]+", text.lower()):
        if len(w) > 4 and w.endswith("oes"):
            w = w[:-2]
        elif len(w) > 3 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.append(w)
    return out


def rank(food, query):
    """Higher is better: simple foods named like the query beat dishes that contain it."""
    wanted, name = _words(query), _words(food["name"])
    if name[:1] and name[0] in CATEGORY_WORDS and name[0] not in wanted:
        name = name[1:]
    score = 10 * sum(w in name for w in wanted)
    if name[:1] and name[0] in wanted:
        score += 8
    score -= sum(w not in wanted and w not in PLAIN_WORDS for w in name) * 1.5
    score += 5 * any(w in PLAIN_WORDS for w in name) + ("raw" in name)
    return score + (2 if food["portions"] else 0)


def parse(food):
    nutrients = {n.get("nutrientId"): n.get("value") or 0 for n in food.get("foodNutrients", [])}
    protein, carbs, fat = (float(nutrients.get(i, 0)) for i in (1003, 1005, 1004))
    # Some foods only list energy under the Atwater ids, or not at all
    calories = next((nutrients[i] for i in (1008, 2048, 2047) if nutrients.get(i)), None)
    if calories is None:
        calories = protein * 4 + carbs * 4 + fat * 9

    portions = []
    for m in food.get("foodMeasures", []):
        label, grams = m.get("disseminationText") or "", m.get("gramWeight") or 0
        if grams and label and label != "Quantity not specified":
            portions.append({"label": label, "grams": round(grams, 1)})
    size, unit = food.get("servingSize"), (food.get("servingSizeUnit") or "").lower()
    if size and unit in ("g", "grm", "ml", "mlt"):
        household = (food.get("householdServingFullText") or "").strip().lower()
        portions.append({"label": household or "1 serving", "grams": round(size, 1)})

    return {
        "name": food.get("description", ""),
        "brand": (food.get("brandName") or food.get("brandOwner") or "").title(),
        "calories": round(calories), "protein": round(protein, 1),
        "carbs": round(carbs, 1), "fat": round(fat, 1),
        "portions": portions[:6],
    }


def search(requests, api_key, query):
    def fetch(data_types, size):
        # POST, because the service randomly answers 400 to GET with dataType
        for attempt in (1, 2):
            r = requests.post(URL, params={"api_key": api_key}, timeout=8,
                              json={"query": query, "pageSize": size, "dataType": data_types})
            if r.ok:
                # Foods with no nutrient data would wrongly show up as 0 kcal
                return [parse(f) for f in r.json().get("foods", [])
                        if any(n.get("nutrientId") in MAIN_NUTRIENTS for n in f.get("foodNutrients", []))]
        r.raise_for_status()

    with ThreadPoolExecutor(2) as pool:
        generic, branded = pool.map(fetch, (GENERIC, ["Branded"]), (200, 10))
    generic = [f for f in generic if any(w in _words(f["name"]) for w in _words(query))]
    generic.sort(key=lambda f: rank(f, query), reverse=True)

    # "1 banana" is a better first choice than "1 cup, mashed"
    for food in generic:
        food["portions"].sort(key=lambda p: not any(w in _words(p["label"]) for w in _words(query)))

    results, seen = [], set()
    for food in generic[:8] + branded:
        key = (food["name"].lower(), food["brand"], food["calories"])
        if key not in seen:
            seen.add(key)
            results.append(food)
    return results[:14]
