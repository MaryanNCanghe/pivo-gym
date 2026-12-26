"""The search bar of the Community: topics, posts, group chats and challenges."""
from collections import Counter

from django.db.models import Q

from . import topics
from .models import Post

SHOWN = 20   # results of each kind; posts have pages instead
MAX_WORDS = 6


def words(text):
    """The words someone typed. "#yoga" also finds yoga without the #."""
    typed = text.replace("\0", "")[:100].split()
    return [w for w in (word.lstrip("#").lower() for word in typed) if w][:MAX_WORDS]


def matching(items, typed, *fields):
    """Only the items in which every word is found, in any of the fields."""
    if not typed:
        return items.none()
    for word in typed:
        found = Q()
        for field in fields:
            found |= Q(**{f"{field}__icontains": word})
        items = items.filter(found)
    return items


def posts(items, typed):
    return matching(items, typed, "content", "user__username")


def find_topics(typed):
    """The #tags of the latest posts with these words, as (tag, number of posts)."""
    word = "".join(typed)   # "morning run" also finds #morningrun
    if not word:
        return []
    texts = Post.objects.filter(content__icontains=word).filter(content__contains="#")
    counts = Counter(tag for text in texts.values_list("content", flat=True)[:topics.RECENT]
                     for tag in topics.find(text) if word in tag)
    return sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:topics.SHOWN]
