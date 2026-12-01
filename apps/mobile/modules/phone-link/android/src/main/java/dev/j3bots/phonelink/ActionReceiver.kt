// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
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
  private val executor: ExecutorService = Executors.newSingleThreadExecutor { work -> Thread(work, "j3-phone-notices") }

  fun post(work: () -> Unit) {
    executor.execute(work)
  }
}

/**
 * Reply and Mark as read, from a conversation's notification (decision
 * 0147). Each is kept in the link's outbox until a link the server answers
 * on can carry it (`PhoneLinkService.flush`), so one made while the phone is
 * offline goes once it is back. A reply reads the conversation up to the
 * last message the notification showed, never past it.
 */
class ActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val target = Target.ofKey(intent.getStringExtra(TARGET)) ?: return
    val action = intent.action
    val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(REPLY_TEXT)?.toString()
    val app = context.applicationContext
    val pending = goAsync()
    NoticeThread.post {
      try {
        act(app, action, target, text)
      } finally {
        pending.finish()
      }
    }
  }

  private fun act(context: Context, action: String?, target: Target, text: String?) {
    val store = LinkStore(context)
    val conversations = Conversations(context)
    // The link is off, or its token cannot be read: nothing can carry it.
    val config = store.read() ?: return conversations.cancel(target)
    when (action) {
      MARK_READ -> {
        val through = conversations.held(target)?.lastOrder ?: return conversations.cancel(target)
        store.withOutbox { outbox -> outbox.withRead(Read(target, through)) to Unit }
        conversations.cancel(target)
        PhoneLinkService.flush(context)
      }
      REPLY -> {
        if (text.isNullOrBlank()) return conversations.again(config, target)
        val reply = Reply(UUID.randomUUID().toString(), target, text, conversations.held(target)?.lastOrder)
        // Longer than any message: the server would end the link over it.
        if (text.length > LinkClient.MAX_MESSAGE_LENGTH) return conversations.unsent(config, reply, gone = false)
        store.withOutbox { outbox -> outbox.withReply(reply) to Unit }
        conversations.replied(config, target, reply)
        PhoneLinkService.flush(context)
      }
    }
  }

  companion object {
    const val REPLY = "dev.j3bots.phonelink.REPLY"
    const val MARK_READ = "dev.j3bots.phonelink.MARK_READ"
    /** The reply's words, in the `RemoteInput` of Reply. */
    const val REPLY_TEXT = "text"
    private const val TARGET = "target"

    fun intent(context: Context, action: String, target: Target): Intent =
      Intent(context, ActionReceiver::class.java).setAction(action).putExtra(TARGET, target.key)
  }
}
