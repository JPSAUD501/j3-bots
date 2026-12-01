// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.core.app.RemoteInput
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The one thread every change to a conversation's notification runs on, from
 * the link and from the person's actions alike, in the order each came:
 * each change builds on what the last one showed (`Conversations`).
 */
internal object NoticeThread {
  private const val TAG = "J3PhoneNotices"
  private val executor: ExecutorService = Executors.newSingleThreadExecutor { work -> Thread(work, "j3-phone-notices") }

  /**
   * Runs `work` after what came before it. One that fails in a way nothing
   * here foresaw is logged and the next runs: an exception left to the thread
   * would end the app, and the link with it.
   */
  fun post(work: () -> Unit) {
    executor.execute {
      try {
        work()
      } catch (failure: RuntimeException) {
        Log.e(TAG, "A change to a conversation's notification failed", failure)
      }
    }
  }
}

/**
 * Reply and Mark as read, from a conversation's notification (decision
 * 0147). Each is kept in the link's outbox until a link the server answers
 * on can carry it (`PhoneLinkService.flush`), so one made while the phone is
 * offline goes once it is back. Both read the conversation up to the last
 * message the notification showed as it was posted, never past it, and only
 * for the pairing that showed it.
 */
class ActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val shown = Shown.of(intent.data) ?: return
    val action = intent.action
    val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(REPLY_TEXT)?.toString()
    val app = context.applicationContext
    val pending = goAsync()
    NoticeThread.post {
      try {
        act(app, action, shown, text)
      } finally {
        pending.finish()
      }
    }
  }

  private fun act(context: Context, action: String?, shown: Shown, text: String?) {
    val store = LinkStore(context)
    val conversations = Conversations(context)
    val target = shown.target
    // The link is off, or its token cannot be read: nothing can carry it.
    // Paired anew since it showed: it is no one's to say.
    val config = store.read()?.takeIf { it.deviceId == shown.deviceId }
    if (config == null) return conversations.cancelFrom(target, shown.deviceId)
    when (action) {
      MARK_READ -> {
        store.withOutbox { outbox -> outbox.withRead(Read(shown.deviceId, target, shown.through)) to Unit }
        // A message shown since stays.
        conversations.dismiss(config, target, shown.through)
        PhoneLinkService.flush(context)
      }
      REPLY -> {
        if (text.isNullOrBlank()) return conversations.again(config, target)
        val reply = Reply(UUID.randomUUID().toString(), shown.deviceId, target, text, shown.through)
        // Longer than any message: the server would end the link over it.
        if (text.length > LinkClient.MAX_MESSAGE_LENGTH) return conversations.unsent(config, reply, gone = false)
        store.withOutbox { outbox -> outbox.withReply(reply) to Unit }
        conversations.replied(config, target, reply)
        PhoneLinkService.flush(context)
      }
    }
  }

  /**
   * What an action's notification showed as it was posted: its conversation,
   * the pairing it came through, and the last message it showed. They are
   * the intent's data, which Android tells intents apart by, so the action of
   * one conversation is never another's, and a notification posted later
   * never changes what an earlier one's action reads up to.
   */
  internal data class Shown(val target: Target, val deviceId: String, val through: Long) {
    fun uri(): Uri =
      Uri.Builder()
        .scheme(SCHEME)
        .authority(AUTHORITY)
        .appendPath(target.key)
        .appendQueryParameter(DEVICE, deviceId)
        .appendQueryParameter(THROUGH, through.toString())
        .build()

    companion object {
      fun of(uri: Uri?): Shown? {
        if (uri == null || uri.scheme != SCHEME || uri.authority != AUTHORITY) return null
        val target = Target.ofKey(uri.pathSegments.singleOrNull()) ?: return null
        val deviceId = uri.getQueryParameter(DEVICE)?.takeIf { it.isNotEmpty() } ?: return null
        val through = uri.getQueryParameter(THROUGH)?.toLongOrNull()?.takeIf { it >= 0 } ?: return null
        return Shown(target, deviceId, through)
      }
    }
  }

  companion object {
    const val REPLY = "dev.j3bots.phonelink.REPLY"
    const val MARK_READ = "dev.j3bots.phonelink.MARK_READ"
    /** The reply's words, in the `RemoteInput` of Reply. */
    const val REPLY_TEXT = "text"
    private const val SCHEME = "j3-phone-action"
    private const val AUTHORITY = "notification"
    private const val DEVICE = "device"
    private const val THROUGH = "through"

    internal fun intent(context: Context, action: String, shown: Shown): Intent =
      Intent(context, ActionReceiver::class.java).setAction(action).setData(shown.uri())
  }
}
