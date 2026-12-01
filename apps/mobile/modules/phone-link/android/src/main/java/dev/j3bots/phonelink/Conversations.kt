// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.LocusIdCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Locale
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A bot as a conversation's notification shows it: its name, and the key of its face. */
internal data class Sender(val botId: String, val name: String, val face: String)

/** One message a conversation's notification holds: a bot's, or a reply the person wrote in it. */
internal data class ShownMessage(
  /** Its place in the conversation (`EntryOrder`); null for the person's reply. */
  val order: Long?,
  /** When it was written, in epoch milliseconds. */
  val at: Long,
  /** The bot's words, or the reply's; null for a bot's while previews are off. */
  val text: String?,
  /** What the server worded the notification as, shown where the words are not. */
  val body: String,
  /** Who wrote it; null for the person. */
  val sender: Sender?,
  /** The reply's command id. */
  val reply: String?,
)

/** A room's name, and the key of its face. */
internal data class ShownRoom(val name: String, val face: String)

/**
 * What a conversation's notification shows, kept in the notification itself:
 * the notification is what the person has not read yet, so what Android
 * still shows is all there is to add to, and one the person swept away
 * starts again empty.
 */
internal data class ShownConversation(
  val target: Target,
  /** The pairing it came through, which a tap opens it in. */
  val deviceId: String,
  /** The kind the server named, whose channel it shows in. */
  val channel: String,
  val room: ShownRoom?,
  /** The server takes replies and reads: its `welcome` named `messaging`. */
  val actions: Boolean,
  val messages: List<ShownMessage>,
) {
  /** The last bot's message the notification shows, which a reply or Mark as read reads up to. */
  val lastOrder: Long?
    get() = messages.mapNotNull { it.order }.maxOrNull()

  fun json(): JSONObject =
    JSONObject()
      .put("target", target.json())
      .put("deviceId", deviceId)
      .put("channel", channel)
      .put("room", room?.let { JSONObject().put("name", it.name).put("face", it.face) })
      .put("actions", actions)
      .put(
        "messages",
        JSONArray(
          messages.map { message ->
            JSONObject()
              .put("order", message.order)
              .put("at", message.at)
              .put("text", message.text)
              .put("body", message.body)
              .put("reply", message.reply)
              .put(
                "sender",
                message.sender?.let { JSONObject().put("botId", it.botId).put("name", it.name).put("face", it.face) },
              )
          },
        ),
      )

  companion object {
    fun of(text: String): ShownConversation? =
      try {
        val json = JSONObject(text)
        val target = Target.of(json.getJSONObject("target"))
        val messages = json.getJSONArray("messages")
        target?.let {
          ShownConversation(
            target = it,
            deviceId = json.getString("deviceId"),
            channel = json.getString("channel"),
            room = json.optJSONObject("room")?.let { room -> ShownRoom(room.getString("name"), room.getString("face")) },
            actions = json.getBoolean("actions"),
            messages =
              (0 until messages.length()).map { index ->
                val message = messages.getJSONObject(index)
                ShownMessage(
                  order = message.optLong("order", -1).takeIf { order -> order >= 0 },
                  at = message.getLong("at"),
                  text = message.optStringOrNull("text"),
                  body = message.getString("body"),
                  sender =
                    message.optJSONObject("sender")?.let { sender ->
                      Sender(sender.getString("botId"), sender.getString("name"), sender.getString("face"))
                    },
                  reply = message.optStringOrNull("reply"),
                )
              },
          )
        }
      } catch (_: JSONException) {
        null
      }
  }
}

/** The string at `name`, or null where it is absent or JSON's null, which `optString` reads as "null". */
internal fun JSONObject.optStringOrNull(name: String): String? = if (isNull(name)) null else optString(name)

/**
 * A phone's notifications that read like a messaging app's (decision 0147):
 * one for each conversation or room, holding its messages with the face and
 * name of each bot that wrote them, with Reply and Mark as read while the
 * server takes them, and taken back up to where the conversation was read
 * on any device.
 *
 * Every change runs on `NoticeThread`, in the order the link heard it and
 * the person acted, since each one builds on what the last one showed. None
 * waits for the network: a notification shows with the faces kept, and again,
 * without a sound, once the ones it lacked arrive (`FaceFetches`).
 */
internal class Conversations(private val context: Context) {
  private val manager = context.getSystemService(NotificationManager::class.java)
  private val faces = Faces(context)

  /**
   * Shows the message a `notify` carries in its conversation's notification,
   * after the ones it already holds; false when the frame carries none, and
   * it shows on its own (`Notices.show`). The same message sent again, on a
   * new link, takes its own place, without a sound.
   */
  fun show(config: LinkConfig, frame: JSONObject, actions: Boolean): Boolean {
    val words = config.words ?: return false
    val message = frame.optJSONObject("message") ?: return false
    val from = frame.optJSONObject("from") ?: return false
    val data = frame.optJSONObject("data") ?: return false
    val target = Target.of(data.optJSONObject("target")) ?: return false
    val deviceId = data.optString("deviceId")
    val order = message.optLong("order", -1)
    val sender = Sender(from.optString("botId"), from.optString("name"), from.optString("face"))
    if (deviceId.isEmpty() || order < 0 || sender.botId.isEmpty() || sender.face.isEmpty()) return false
    val shown =
      ShownMessage(
        order = order,
        at = millis(message.optString("at")) ?: System.currentTimeMillis(),
        text = message.optStringOrNull("text"),
        body = frame.optString("body"),
        sender = sender,
        reply = null,
      )
    // What another pairing showed is not this one's to add to.
    val held = held(target)?.takeIf { it.deviceId == deviceId }
    val before = held?.messages.orEmpty()
    val again = before.any { it.order == order }
    val messages = if (again) before.map { if (it.order == order) shown else it } else before + shown
    val room =
      message.optJSONObject("room")?.let { ShownRoom(it.optString("name"), it.optString("face")) } ?: held?.room
    post(
      config,
      words,
      ShownConversation(
        target = target,
        deviceId = deviceId,
        channel = frame.optString("kind").ifEmpty { MESSAGE_CHANNEL },
        room = room,
        actions = actions,
        messages = messages.takeLast(MOST),
      ),
      alert = !again,
    )
    return true
  }

  /**
   * The conversation was read up to `through`, on this phone or another
   * device: what the notification shows up to there goes, with the person's
   * replies before what is left, and the notification with it once nothing is.
   */
  fun dismiss(config: LinkConfig?, target: Target, through: Long) {
    val held = held(target) ?: return
    val words = config?.words
    val first = held.messages.firstOrNull { it.order != null && it.order > through }
    if (words == null || first == null) return cancel(target)
    val left = held.messages.filter { if (it.order != null) it.order > through else it.at >= first.at }
    post(config, words, held.copy(messages = left), alert = false)
  }

  /** What the notification of `target` shows now; null when it shows none. */
  fun held(target: Target): ShownConversation? =
    manager.activeNotifications
      .firstOrNull { it.id == ID && it.tag == target.key }
      ?.notification
      ?.extras
      ?.getString(STATE)
      ?.let { ShownConversation.of(it) }

  /**
   * The person replied in the notification: their words join the
   * conversation's, which also tells Android the reply was taken. A long
   * reply shows its start: the notification keeps what it shows, and Android
   * refuses one past what it carries.
   */
  fun replied(config: LinkConfig, target: Target, reply: Reply) {
    val words = config.words ?: return
    val held = held(target) ?: return
    val text = shortened(reply.text)
    val mine = ShownMessage(null, System.currentTimeMillis(), text, text, null, reply.id)
    post(config, words, held.copy(messages = (held.messages + mine).takeLast(MOST)), alert = false)
  }

  /** Shows `target`'s notification again as it is: Android takes a reply only once it is shown anew. */
  fun again(config: LinkConfig, target: Target) {
    val words = config.words ?: return
    val held = held(target) ?: return
    post(config, words, held, alert = false)
  }

  /**
   * The server did not send `reply`: it leaves the conversation's
   * notification, and one of its own says so, with its words, so the person
   * can send them from the app. A tap opens the conversation.
   */
  fun unsent(config: LinkConfig, reply: Reply, gone: Boolean) {
    val words = config.words ?: return
    held(reply.target)?.let { held ->
      val left = held.copy(messages = held.messages.filter { it.reply != reply.id })
      if (left.messages.any { it.order != null }) post(config, words, left, alert = false) else cancel(reply.target)
    }
    val why = if (gone) words.notSentGone else words.notSentRefused
    val open = Intent(Intent.ACTION_VIEW, Uri.parse(link(config, config.deviceId, reply.target)))
    val notification =
      NotificationCompat.Builder(context, MESSAGE_CHANNEL)
        .setSmallIcon(Notices.smallIcon(context))
        .apply { Notices.iconColor(context)?.let { setColor(it) } }
        .setContentTitle(words.notSent)
        .setContentText(why)
        .setStyle(NotificationCompat.BigTextStyle().bigText("$why\n\n${shortened(reply.text)}"))
        .setCategory(NotificationCompat.CATEGORY_ERROR)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setAutoCancel(true)
        .setContentIntent(activity(reply.id.hashCode(), open))
        .build()
    notify(UNSENT + reply.id, notification)
  }

  fun cancel(target: Target) {
    manager.cancel(target.key, ID)
  }

  /** Takes back the notification of `target`, if the pairing `deviceId` showed it. */
  fun cancelFrom(target: Target, deviceId: String) {
    if (held(target)?.deviceId == deviceId) cancel(target)
  }

  /** Takes back every conversation's notification another pairing than `deviceId` showed: the phone paired anew. */
  fun cancelOutside(deviceId: String) {
    for (shown in manager.activeNotifications) {
      if (shown.id != ID) continue
      val held = shown.notification.extras?.getString(STATE)?.let { ShownConversation.of(it) }
      if (held == null || held.deviceId != deviceId) manager.cancel(shown.tag, ID)
    }
  }

  /** Shows `target`'s notification again with the faces that arrived since, fetching none. */
  private fun withFaces(config: LinkConfig, target: Target) {
    val words = config.words ?: return
    val held = held(target)?.takeIf { it.deviceId == config.deviceId } ?: return
    post(config, words, held, alert = false, fetch = false)
  }

  private fun post(
    config: LinkConfig,
    words: MessagingWords,
    held: ShownConversation,
    alert: Boolean,
    fetch: Boolean = true,
  ) {
    val last = held.messages.lastOrNull { it.sender != null }?.sender ?: return cancel(held.target)
    val senders = held.messages.mapNotNull { it.sender }.associateBy { it.botId }
    val botFaces = senders.mapValues { (_, sender) -> faces.kept(sender.face) }
    val roomFace = held.room?.let { faces.kept(it.face) }
    if (fetch) {
      val missing =
        senders.values.filter { botFaces[it.botId] == null }.map { Target(room = false, id = it.botId) to it.face } +
          listOfNotNull(held.room?.takeIf { roomFace == null }?.let { held.target to it.face })
      FaceFetches.fetch(held.target.key, missing.map { (who, key) -> { faces.fetch(config, who, key) } }) {
        withFaces(config, held.target)
      }
    }
    val people =
      senders.mapValues { (botId, sender) ->
        Person.Builder()
          .setName(sender.name)
          .setKey(Target(room = false, id = botId).key)
          .setBot(true)
          .apply { botFaces[botId]?.let { setIcon(IconCompat.createWithAdaptiveBitmap(it)) } }
          .build()
      }
    val face = if (held.room != null) roomFace else botFaces[last.botId]
    val title = held.room?.name ?: last.name
    val count = held.messages.count { it.sender != null }
    val previews = held.messages.any { it.sender != null && it.text != null }
    val link = link(config, held.deviceId, held.target)
    // A room's shortcut is the room's; a conversation's is its bot's, who it is with.
    val person = if (held.room == null) people[last.botId] else null
    shortcut(held, link, title, held.room?.face ?: last.face, face, person)

    val builder =
      NotificationCompat.Builder(context, held.channel)
        .setSmallIcon(Notices.smallIcon(context))
        .apply { Notices.iconColor(context)?.let { setColor(it) } }
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setShortcutId(held.target.key)
        .setLocusId(LocusIdCompat(held.target.key))
        .setNumber(count)
        .setWhen(held.messages.last().at)
        .setShowWhen(true)
        .setAutoCancel(true)
        .setOnlyAlertOnce(!alert)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setContentIntent(activity(held.target.key.hashCode(), Intent(Intent.ACTION_VIEW, Uri.parse(link))))
        // On a locked phone, as Android's setting for the lock screen says: this, or the public version.
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(
          NotificationCompat.Builder(context, held.channel)
            .setSmallIcon(Notices.smallIcon(context))
            .apply { Notices.iconColor(context)?.let { setColor(it) } }
            .setContentTitle(context.applicationInfo.loadLabel(context.packageManager))
            .setContentText(words.newMessages(count))
            .build(),
        )
        .addExtras(Bundle().apply { putString(STATE, held.json().toString()) })
    if (previews) {
      val style =
        NotificationCompat.MessagingStyle(Person.Builder().setName(words.you).setKey(YOU).build())
          .setGroupConversation(held.room != null)
      held.room?.let { style.setConversationTitle(it.name) }
      for (message in held.messages) {
        style.addMessage(
          NotificationCompat.MessagingStyle.Message(
            message.text ?: message.body,
            message.at,
            message.sender?.let { people[it.botId] },
          ),
        )
      }
      builder.setStyle(style)
    } else {
      // Previews are off: who wrote, and how many messages, never their words.
      builder.setContentTitle(title).setContentText(words.newMessages(count))
      face?.let { builder.setLargeIcon(it) }
    }
    val through = held.lastOrder
    if (held.actions && through != null) {
      val shown = ActionReceiver.Shown(held.target, held.deviceId, through)
      // Nothing to reply to while the words are not shown.
      if (previews) builder.addAction(replyAction(words, shown))
      builder.addAction(
        NotificationCompat.Action.Builder(
            IconCompat.createWithResource(context, Notices.smallIcon(context)),
            words.markRead,
            broadcast(ActionReceiver.MARK_READ, shown, mutable = false),
          )
          .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
          .setShowsUserInterface(false)
          .build(),
      )
    }
    notify(held.target.key, builder.build())
  }

  private fun replyAction(words: MessagingWords, shown: ActionReceiver.Shown): NotificationCompat.Action =
    NotificationCompat.Action.Builder(
        IconCompat.createWithResource(context, Notices.smallIcon(context)),
        words.reply,
        // Android writes the reply into it, so it is mutable.
        broadcast(ActionReceiver.REPLY, shown, mutable = true),
      )
      .addRemoteInput(RemoteInput.Builder(ActionReceiver.REPLY_TEXT).setLabel(words.reply).build())
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .setAllowGeneratedReplies(false)
      .setShowsUserInterface(false)
      .build()

  /**
   * The conversation's shortcut, which makes the notification a conversation
   * in Android's own section, with its face. A bot's is Direct Share's when
   * the app has made it (`ShareShortcuts`), and is left as the app made it:
   * one made here never joins the share sheet, which lists only the bots the
   * app puts there. One made here is made again when its name or its face
   * changes, or once the face it lacked is kept.
   */
  private fun shortcut(
    held: ShownConversation,
    link: String,
    label: String,
    faceKey: String,
    face: Bitmap?,
    person: Person?,
  ) {
    val id = held.target.key
    val existing =
      ShortcutManagerCompat.getShortcuts(
          context,
          ShortcutManagerCompat.FLAG_MATCH_DYNAMIC or ShortcutManagerCompat.FLAG_MATCH_CACHED,
        )
        .firstOrNull { it.id == id }
    // The key of the face it shows; empty while it shows none.
    val shows = if (face != null) faceKey else ""
    if (existing != null) {
      val had = existing.extras?.getString(SHORTCUT_FACE) ?: return
      if (existing.shortLabel.toString() == label && (had == shows || (had == faceKey && face == null))) return
    }
    val builder =
      ShortcutInfoCompat.Builder(context, id)
        .setShortLabel(label)
        .setLongLived(true)
        .setLocusId(LocusIdCompat(id))
        .setIntent(Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName))
        .setExtras(PersistableBundle().apply { putString(SHORTCUT_FACE, shows) })
    face?.let { builder.setIcon(IconCompat.createWithAdaptiveBitmap(it)) }
    person?.let { builder.setPerson(it) }
    try {
      ShortcutManagerCompat.pushDynamicShortcut(context, builder.build())
    } catch (_: IllegalArgumentException) {
      // Android refused it (an icon it would not take): the notification shows without one.
    } catch (_: IllegalStateException) {
      // The phone is locked before its first unlock: the next message tries again.
    }
  }

  private fun link(config: LinkConfig, deviceId: String, target: Target): String =
    "${config.scheme}://open/notification/${Uri.encode(deviceId)}/${target.linkPath}"

  /** The action's intent names what its notification showed (`ActionReceiver.Shown`), which tells it apart. */
  private fun broadcast(action: String, shown: ActionReceiver.Shown, mutable: Boolean): PendingIntent {
    val flags =
      if (mutable && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE
      else if (mutable) 0
      else PendingIntent.FLAG_IMMUTABLE
    return PendingIntent.getBroadcast(
      context,
      0,
      ActionReceiver.intent(context, action, shown),
      PendingIntent.FLAG_UPDATE_CURRENT or flags,
    )
  }

  private fun activity(requestCode: Int, intent: Intent): PendingIntent =
    PendingIntent.getActivity(
      context,
      requestCode,
      intent.setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

  private fun notify(tag: String, notification: android.app.Notification) {
    try {
      manager.notify(tag, ID, notification)
    } catch (_: SecurityException) {
      // Notifications are not allowed on this phone: nothing shows.
    }
  }

  private companion object {
    /** Every conversation's notification, told apart by its tag (`Target.key`); 1 is a single entry's (`Notices`). */
    const val ID = 2
    const val STATE = "dev.j3bots.phonelink.conversation"
    const val YOU = "you"
    const val UNSENT = "unsent:"
    const val MESSAGE_CHANNEL = "message"
    /** What Android's MessagingStyle keeps of a conversation. */
    const val MOST = 25
    /** The face a shortcut made here shows, by its key, or empty while it shows none: Direct Share's have none. */
    const val SHORTCUT_FACE = "dev.j3bots.phonelink.face"
    /** The most of a reply a notification shows: the start of a long one. */
    const val SHOWN_REPLY_LENGTH = 2_000

    fun shortened(text: String): String =
      if (text.length <= SHOWN_REPLY_LENGTH) text else text.take(SHOWN_REPLY_LENGTH).trimEnd() + "…"

    /** A moment as `Schema.DateTimeUtc` writes it: ISO 8601 in UTC, with milliseconds. */
    fun millis(at: String): Long? =
      try {
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.ROOT).parse(at)?.time
      } catch (_: ParseException) {
        null
      }
  }
}
