"""Menstrual cycle maths: turns logged period days into cycles and predictions.

Calendar method: a cycle runs from the first day of one period to the day before
the next, ovulation falls about 14 days before the next period, and the fertile
window spans the 5 days before ovulation to 1 day after it.
"""
from datetime import timedelta
from statistics import mean, median

LUTEAL_DAYS = 14
FERTILE_BEFORE = 5
FERTILE_AFTER = 1
RECENT_CYCLES = 6
IRREGULAR_VARIATION = 8  # days between the shortest and longest recent cycle
MIN_CYCLE, MAX_CYCLE = 15, 90
UPCOMING = 12


def group_periods(dates):
    """Group period days into (start, end) pairs; one unmarked day does not split a period."""
    periods = []
    for day in sorted(set(dates)):
        if periods and (day - periods[-1][1]).days <= 2:
            periods[-1][1] = day
        else:
            periods.append([day, day])
    return [tuple(p) for p in periods]


def usable_lengths(lengths):
    """Recent cycle lengths, without gaps that look like a period nobody logged."""
    recent = [n for n in lengths if MIN_CYCLE <= n <= MAX_CYCLE][-RECENT_CYCLES:]
    if len(recent) >= 3:
        middle = median(recent)
        recent = [n for n in recent if n <= middle * 1.6]
    return recent


def _fertility(cycle_start, next_start):
    """Estimated ovulation and fertile window, or None when the cycle is too short to tell."""
    ovulation = next_start - timedelta(days=LUTEAL_DAYS)
    if (ovulation - cycle_start).days < FERTILE_BEFORE:
        return None
    return {
        "ovulation": ovulation,
        "fertile_start": ovulation - timedelta(days=FERTILE_BEFORE),
        "fertile_end": ovulation + timedelta(days=FERTILE_AFTER),
    }


def analyse(period_dates, today, default_cycle=28, default_period=5):
    periods = group_periods(period_dates)
    lengths = [(b[0] - a[0]).days for a, b in zip(periods, periods[1:])]
    used = usable_lengths(lengths)
    cycle_length = round(mean(used)) if used else default_cycle

    # A period that may still be going on would drag the average down
    finished = [p for p in periods if (today - p[1]).days > 2][-RECENT_CYCLES:]
    period_length = round(mean((e - s).days + 1 for s, e in finished)) if finished else default_period

    history = []
    for i, (start, end) in enumerate(periods):
        length = lengths[i] if i < len(lengths) else None
        item = {"start": start, "end": end, "period_length": (end - start).days + 1, "cycle_length": length}
        if length and MIN_CYCLE <= length <= MAX_CYCLE:
            item.update(_fertility(start, periods[i + 1][0]) or {})
        history.append(item)

    result = {
        "today": today,
        "stats": {
            "cycle_length": cycle_length,
            "period_length": period_length,
            "cycles_used": len(used),
            "shortest": min(used) if used else None,
            "longest": max(used) if used else None,
            "irregular": len(used) >= 2 and max(used) - min(used) >= IRREGULAR_VARIATION,
        },
        "history": history[::-1],
        "upcoming": [],
        "status": {"phase": "none"},
    }
    if not periods:
        return result

    last_start, last_end = periods[-1]
    expected = last_start + timedelta(days=cycle_length)
    cycle_day = (today - last_start).days + 1
    if cycle_day > MAX_CYCLE + 1:
        result["status"] = {"phase": "stale", "cycle_day": cycle_day}
        return result

    # When a period is late, keep later forecasts in the future
    next_start = max(expected, today)
    previous = last_start
    for i in range(UPCOMING):
        start = next_start + timedelta(days=cycle_length * i)
        item = {"start": start, "end": start + timedelta(days=period_length - 1)}
        item.update(_fertility(previous, expected if i == 0 else start) or {})
        result["upcoming"].append(item)
        previous = start

    current = result["upcoming"][0]
    status = {
        "cycle_day": cycle_day,
        "days_until": (expected - today).days,
        "late_by": max(0, (today - expected).days),
        "period_day": None,
        "ongoing_until": None,
    }
    if today <= last_end or (today - last_end).days == 1 and cycle_day <= period_length:
        status["phase"] = "period"
        status["period_day"] = cycle_day
        status["ongoing_until"] = max(last_end, last_start + timedelta(days=period_length - 1))
    elif status["late_by"]:
        status["phase"] = "late"
    elif today == current.get("ovulation"):
        status["phase"] = "ovulation"
    elif "fertile_start" in current and current["fertile_start"] <= today <= current["fertile_end"]:
        status["phase"] = "fertile"
    elif "ovulation" in current and today > current["ovulation"]:
        status["phase"] = "luteal"
    else:
        status["phase"] = "follicular"
    result["status"] = status
    return result


def summary_text(status):
    """One line for the home page."""
    phase = status["phase"]
    if phase == "none":
        return "Log your last period to see predictions."
    if phase == "stale":
        return "Log your latest period to update predictions."
    if phase == "period":
        return f"Period, day {status['period_day']}"
    if phase == "late":
        n = status["late_by"]
        return f"Period {n} day{'' if n == 1 else 's'} late"
    n = status["days_until"]
    return "Period expected today" if n == 0 else f"Period in {n} day{'' if n == 1 else 's'}"
