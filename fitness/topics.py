"""Topics: the #tags people write in their Community posts."""
import re
from collections import Counter

from .models import Post

# community.js turns the same #tags into links
TAG = r"(?<![\w&/#])#(\w{2,30})(?!\w)"
RECENT = 300   # posts looked at for the popular topics
SHOWN = 12


def find(text):
    """The different tags in a text, in lowercase."""
    return {tag.lower() for tag in re.findall(TAG, text)}


def popular():
    """The most used topics of the latest posts, as (tag, number of posts)."""
    texts = Post.objects.filter(content__contains="#").values_list("content", flat=True)[:RECENT]
    counts = Counter(tag for text in texts for tag in find(text))
    return sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:SHOWN]


def about(posts, tag):
    """Only the posts with this topic."""
    if not re.fullmatch(r"\w{2,30}", tag):
        return posts.none()
    return posts.filter(content__iregex=rf"(^|[^\w&/#])#{tag}($|\W)")
