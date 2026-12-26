"""Group chats in the Community, found by #tag. Only members can read and write."""
import base64
import io
import json
import re
import unicodedata

from django.contrib.auth.decorators import login_required
from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.db.models import Count, F
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_POST
from PIL import Image

from .models import ChatGroup, GroupMember, GroupMessage, StoredFile

MAX_GROUPS = 20       # opened by one user
MAX_TEXT = 1000
MAX_IMAGE = 1_600_000    # bytes; the page makes pictures smaller before sending them
PAGE = 50
LISTED = 100


def clean_tag(value):
    """ "#Morning Run" becomes "morningrun"; anything that can't be a tag raises ValueError."""
    tag = unicodedata.normalize("NFKC", str(value or "")).strip().lstrip("#").lower()
    tag = re.sub(r"[\s-]+", "", tag)
    if not re.fullmatch(r"\w{2,30}", tag):
        raise ValueError("Use 2 to 30 letters or numbers for the tag.")
    return tag


def _body(request):
    try:
        data = json.loads(request.body)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _error(text, status=400):
    return JsonResponse({"error": text}, status=status)


def _group_json(group, user, joined, unread=0):
    return {
        "id": group.pk, "tag": group.tag, "description": group.description, "members": group.member_count,
        "joined": joined, "unread": unread, "mine": group.creator_id == user.pk,
    }


def _read_image(value):
    """A picture sent as base64, as (file, width, height); anything else raises ValueError."""
    try:
        data = base64.b64decode(str(value), validate=True)
        if len(data) > MAX_IMAGE:
            raise ValueError
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as picture:
            width, height = picture.size
            picture.verify()
        if max(width, height) > 4000:
            raise ValueError
    except Exception:
        raise ValueError("That picture can't be sent. Please try another one.")
    file = ContentFile(data, name="photo.jpg")
    file.content_type = "image/jpeg"
    return file, width, height


def _image_json(message):
    # Not the public file address: only members of the group may see the picture
    return {"url": reverse("group_message_image", args=[message.pk]),
            "width": message.image_width, "height": message.image_height} if message.image else None


def _message_json(message, user, group):
    author = message.user
    profile = getattr(author, "profile", None)
    return {
        "id": message.pk, "text": message.text, "at": message.created_at.isoformat(),
        "image": _image_json(message),
        "reply_to": message.reply_to and {
            "id": message.reply_to.pk, "username": message.reply_to.user.username,
            "mine": message.reply_to.user_id == user.pk,
            "text": message.reply_to.text[:120], "image": _image_json(message.reply_to),
        },
        "user": {"username": author.username, "initials": author.username[0].upper(),
                 "avatar": profile.avatar.url if profile and profile.avatar else None},
        "mine": author.pk == user.pk,
        "can_delete": user.pk in (author.pk, group.creator_id),
    }


@login_required
def group_page(request, tag):
    group = get_object_or_404(ChatGroup.objects.annotate(member_count=Count("members")), tag=tag.lower())
    joined = group.members.filter(user=request.user).exists()
    return render(request, "fitness/group.html", {"group": group, "info": _group_json(group, request.user, joined)})


@login_required
def groups(request):
    """List the groups, the user's own first, or open a new one."""
    if request.method == "POST":
        data = _body(request)
        try:
            tag = clean_tag(data.get("tag"))
        except ValueError as e:
            return _error(str(e))
        if request.user.created_groups.count() >= MAX_GROUPS:
            return _error(f"You can open up to {MAX_GROUPS} groups.")
        try:
            with transaction.atomic():
                group = ChatGroup.objects.create(
                    tag=tag, description=str(data.get("description") or "").strip()[:140], creator=request.user)
                GroupMember.objects.create(group=group, user=request.user)
        except IntegrityError:
            return _error(f"#{tag} already exists. You can join it.", 409)
        return JsonResponse({"tag": tag})

    every = ChatGroup.objects.all()
    query = re.sub(r"[#\s-]+", "", request.GET.get("q", "")).lower()
    if query:
        every = every.filter(tag__contains=query)
    return JsonResponse({"groups": list_json(request.user, every)})


def list_json(user, every, limit=LISTED):
    """These groups for the page: all of the user's own, then the biggest others."""
    mine = set(user.group_memberships.values_list("group_id", flat=True))
    unread = dict(GroupMessage.objects.filter(
        group__members__user=user, id__gt=F("group__members__last_read"),
    ).exclude(user=user).order_by().values_list("group").annotate(Count("id")))
    every = every.annotate(member_count=Count("members")).order_by("-member_count", "tag")
    listed = [*every.filter(pk__in=mine), *every.exclude(pk__in=mine)[:limit]]
    return [_group_json(g, user, g.pk in mine, unread.get(g.pk, 0)) for g in listed]


@login_required
@require_POST
def join(request, pk):
    """Join with {"join": true}, leave with false."""
    group = get_object_or_404(ChatGroup, pk=pk)
    if _body(request).get("join"):
        newest = group.messages.order_by("-id").values_list("id", flat=True).first() or 0
        GroupMember.objects.get_or_create(group=group, user=request.user, defaults={"last_read": newest})
    else:
        group.members.filter(user=request.user).delete()
    return JsonResponse({"ok": True})


@login_required
@require_POST
def delete_group(request, pk):
    get_object_or_404(ChatGroup, pk=pk, creator=request.user).delete()
    return JsonResponse({"ok": True})


def _id_param(request, name):
    value = request.GET.get(name, "")
    return int(value) if value.isascii() and value.isdigit() and len(value) < 19 else 0


@login_required
def messages(request, pk):
    """Members only. ?after=ID gives newer messages, ?before=ID older ones."""
    member = GroupMember.objects.select_related("group").filter(group_id=pk, user=request.user).first()
    if member is None:
        return _error("Join the group first.", 403)
    group = member.group

    if request.method == "POST":
        data = _body(request)
        text = str(data.get("text") or "").strip()
        if len(text) > MAX_TEXT or not (text or data.get("image")):
            return _error(f"Write a message of up to {MAX_TEXT} characters.")
        message = GroupMessage(group=group, user=request.user, text=text)
        if data.get("image"):
            try:
                message.image, message.image_width, message.image_height = _read_image(data["image"])
            except ValueError as e:
                return _error(str(e))
        if isinstance(data.get("reply_to"), int):   # none if it was deleted meanwhile
            message.reply_to = group.messages.select_related("user").filter(pk=data["reply_to"]).first()
        message.save()
        return JsonResponse({"message": _message_json(message, request.user, group)})

    found = group.messages.select_related("user__profile", "reply_to__user")
    after, before = _id_param(request, "after"), _id_param(request, "before")
    if after:
        page = list(found.filter(id__gt=after)[:PAGE])
        more = False
    else:
        if before:
            found = found.filter(id__lt=before)
        page = list(found.order_by("-id")[:PAGE + 1])
        more = len(page) > PAGE
        page = page[:PAGE][::-1]
    if page and page[-1].pk > member.last_read:
        GroupMember.objects.filter(pk=member.pk).update(last_read=page[-1].pk)
    return JsonResponse({"messages": [_message_json(m, request.user, group) for m in page], "more": more})


@login_required
@require_POST
def delete_message(request, pk):
    message = get_object_or_404(GroupMessage.objects.select_related("group"), pk=pk)
    if request.user.pk not in (message.user_id, message.group.creator_id):
        return _error("You can't delete this message.", 403)
    message.delete()
    return JsonResponse({"ok": True})


@login_required
@require_GET
def message_image(request, pk):
    message = get_object_or_404(GroupMessage, pk=pk, group__members__user=request.user)
    file = get_object_or_404(StoredFile, name=message.image.name)
    response = HttpResponse(base64.b64decode(file.data), content_type="image/jpeg")
    response["Cache-Control"] = "private, max-age=86400"
    return response
