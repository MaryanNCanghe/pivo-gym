"""Builds the "PivoWalk" iPhone shortcut. Run on a Mac signed in to iCloud:

    python tools/build_shortcut.py

Pivo opens the shortcut with the user's key as input, and it sends today's steps and active calories.
It keeps nothing on the phone: an earlier version stored the key in a file, which failed on
iPhones without an iCloud Drive/Shortcuts folder.
"""
import plistlib
import subprocess
import tempfile
import uuid
from pathlib import Path

SYNC_URL = "https://pivo-gym.vercel.app/api/steps/sync/"
OUTPUT = Path(__file__).resolve().parent.parent / "fitness/shortcuts/pivo-walk.bin"

actions = []


def add(name, **params):
    """Append an action and return a reference to its output."""
    uid = str(uuid.uuid4()).upper()
    actions.append({"WFWorkflowActionIdentifier": f"is.workflow.actions.{name}",
                    "WFWorkflowActionParameters": {"UUID": uid, **params}})
    return {"Type": "ActionOutput", "OutputUUID": uid, "OutputName": name}


def attachment(ref):
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def text(value):
    """Plain text, or a reference shown as text."""
    if isinstance(value, str):
        body = {"string": value, "attachmentsByRange": {}}
    else:
        body = {"string": "\ufffc", "attachmentsByRange": {"{0, 1}": value}}
    return {"Value": body, "WFSerializationType": "WFTextTokenString"}


def field(kind, name, ref):
    return {"WFItemType": kind, "WFKey": text(name), "WFValue": text(ref)}


key = add("gettext", WFTextActionText=text({"Type": "ExtensionInput"}))

def today_from_health(kind, **params):
    # Grouping by day merges iPhone and Apple Watch, which would otherwise count twice
    return add("filter.health.quantity", WFHKSampleFilteringGroupBy="Day", **params, WFContentItemFilter={
        "Value": {
            "WFActionParameterFilterPrefix": 1,
            "WFContentPredicateBoundedDate": False,
            "WFActionParameterFilterTemplates": [
                {"Property": "Type", "Operator": 4, "Bounded": True, "Removable": False,
                 "Values": {"Enumeration": {"Value": kind, "WFSerializationType": "WFStringSubstitutableState"}}},
                {"Property": "Start Date", "Operator": 1002, "Bounded": True, "Removable": False,  # is today
                 "Values": {"Unit": 16, "Number": 1}},
            ],
        },
        "WFSerializationType": "WFContentPredicateTableTemplate",
    })


steps = add("statistics", WFStatisticsOperation="Sum", Input=attachment(today_from_health("Steps")))

# Some iPhones have no calories, and then the steps must still arrive
burned = today_from_health("Active Calories", WFHKSampleFilteringUnit="kcal")
block = str(uuid.uuid4()).upper()
add("conditional", GroupingIdentifier=block, WFControlFlowMode=0, WFCondition=100,  # has any value
    WFInput={"Type": "Variable", "Variable": attachment(burned)})
total = add("statistics", WFStatisticsOperation="Sum", Input=attachment(burned))
calories = add("round", WFInput=attachment(total))
add("conditional", GroupingIdentifier=block, WFControlFlowMode=2)

reply = add("downloadurl", WFURL=SYNC_URL, WFHTTPMethod="POST", WFHTTPBodyType="JSON", ShowHeaders=False,
            WFJSONValues={"Value": {"WFDictionaryFieldValueItems": [field(0, "key", key), field(3, "steps", steps),
                                                                  field(0, "calories", calories)]},
                          "WFSerializationType": "WFDictionaryFieldValue"})
add("notification", WFNotificationActionTitle="Pivo", WFNotificationActionBody=text(reply), WFNotificationActionSound=False)

workflow = {
    "WFWorkflowActions": actions,
    "WFWorkflowClientVersion": "2700.0.4",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowHasShortcutInputVariables": True,
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 3980825855, "WFWorkflowIconGlyphNumber": 59446},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowInputContentItemClasses": ["WFStringContentItem"],
    "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowTypes": [],
}

if __name__ == "__main__":
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as folder:
        draft = Path(folder) / "PivoWalk.shortcut"
        signed = Path(folder) / "signed.shortcut"
        draft.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
        subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", draft, "--output", signed], check=True)
        OUTPUT.write_bytes(signed.read_bytes())
    print(f"Wrote {OUTPUT}")
