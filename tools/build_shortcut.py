"""Builds the "Pivo Steps" iPhone shortcut. Run on a Mac signed in to iCloud:

    python tools/build_shortcut.py

Pivo opens the shortcut with the user's key as input, and it sends today's steps. It then keeps
the key in iCloud Drive/Shortcuts/pivo-key.txt, for automations, which run without input.
"""
import plistlib
import subprocess
import tempfile
import uuid
from pathlib import Path

SYNC_URL = "https://pivo-gym.vercel.app/api/steps/sync/"
KEY_FILE = "pivo-key.txt"
OUTPUT = Path(__file__).resolve().parent.parent / "fitness/shortcuts/pivo-steps.shortcut"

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


BEGINS_WITH, CONTAINS = 8, 99


def when(ref, condition, value):
    """Start an If on a text, and return its group for otherwise() and end()."""
    group = str(uuid.uuid4()).upper()
    add("conditional", GroupingIdentifier=group, WFControlFlowMode=0, WFCondition=condition,
        WFInput={"Type": "Variable", "Variable": attachment(ref)}, WFConditionalActionString=value)
    return group


def otherwise(group):
    add("conditional", GroupingIdentifier=group, WFControlFlowMode=1)


def end(group):
    add("conditional", GroupingIdentifier=group, WFControlFlowMode=2)


# Use the key Pivo sends. Only runs without one, such as an automation, need the file
given = add("gettext", WFTextActionText=text({"Type": "ExtensionInput"}))
has_key = when(given, CONTAINS, "pivo_")
add("setvariable", WFVariableName="Key", WFInput=attachment(given))
otherwise(has_key)
saved = add("documentpicker.open", WFShowFilePicker=False, WFGetFilePath=KEY_FILE, WFFileErrorIfNotFound=False)
stored = add("detect.text", WFInput=attachment(saved))
add("setvariable", WFVariableName="Key", WFInput=attachment(stored))
end(has_key)
key = {"Type": "Variable", "VariableName": "Key"}

# Grouping by day merges iPhone and Apple Watch, which would otherwise count twice
samples = add("filter.health.quantity", WFHKSampleFilteringGroupBy="Day", WFContentItemFilter={
    "Value": {
        "WFActionParameterFilterPrefix": 1,
        "WFContentPredicateBoundedDate": False,
        "WFActionParameterFilterTemplates": [
            {"Property": "Type", "Operator": 4, "Bounded": True, "Removable": False,
             "Values": {"Enumeration": {"Value": "Steps", "WFSerializationType": "WFStringSubstitutableState"}}},
            {"Property": "Start Date", "Operator": 1002, "Bounded": True, "Removable": False,  # is today
             "Values": {"Unit": 16, "Number": 1}},
        ],
    },
    "WFSerializationType": "WFContentPredicateTableTemplate",
})
total = add("statistics", WFStatisticsOperation="Sum", Input=attachment(samples))

reply = add("downloadurl", WFURL=SYNC_URL, WFHTTPMethod="POST", WFHTTPBodyType="JSON", ShowHeaders=False,
            WFJSONValues={"Value": {"WFDictionaryFieldValueItems": [field(0, "key", key), field(3, "steps", total)]},
                          "WFSerializationType": "WFDictionaryFieldValue"})
add("notification", WFNotificationActionTitle="Pivo", WFNotificationActionBody=text(reply), WFNotificationActionSound=False)

# Last, because it fails when iCloud Drive is off or has no Shortcuts folder yet; the steps are sent by then.
# "Update steps" puts a space before the key, so only Connect saves it
connecting = when(given, BEGINS_WITH, "pivo_")
add("documentpicker.save", WFInput=attachment(given), WFAskWhereToSave=False,
    WFFileDestinationPath=KEY_FILE, WFSaveFileOverwrite=True)
end(connecting)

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
        draft = Path(folder) / "Pivo Steps.shortcut"
        draft.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
        subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", draft, "--output", OUTPUT], check=True)
    print(f"Wrote {OUTPUT}")
