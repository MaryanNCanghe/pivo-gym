from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver
from django.contrib.auth.models import User
from .models import Profile, Comment, GroupMessage, Notification

@receiver(post_save, sender=User)
def create_user_profile(sender, instance, created, **kwargs):
    if created:
        Profile.objects.get_or_create(user=instance)

@receiver(post_save, sender=User)
def save_user_profile(sender, instance, **kwargs):
    # Users created before the Profile model existed may not have one
    profile, _ = Profile.objects.get_or_create(user=instance)
    profile.save()

@receiver(post_save, sender=Comment)
def notify_on_comment(sender, instance, created, **kwargs):
    if not created:
        return
    post, author = instance.post, instance.user
    answered = instance.parent.user if instance.parent else None
    if answered and answered != author:
        Notification.objects.create(recipient=answered, sender=author, post=post, text='replied to your comment')
    # One notification is enough when the comment answered is the post owner's own
    if post.user != author and post.user != answered:
        Notification.objects.create(recipient=post.user, sender=author, post=post)

@receiver(post_delete, sender=GroupMessage)
def delete_message_picture(sender, instance, **kwargs):
    # Also runs when a whole group or account is deleted
    if instance.image:
        instance.image.delete(save=False)
