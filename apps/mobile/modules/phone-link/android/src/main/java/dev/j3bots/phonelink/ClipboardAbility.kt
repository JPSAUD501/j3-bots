// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * The phone's clipboard, which a bot only writes to: what it copies there is
 * what the person pastes next. Android lets an app read the clipboard only
 * while it is in front, and this never reads it.
 */
internal class ClipboardAbility(private val context: Context) {
  fun set(text: String): JSONObject {
    val copied = CountDownLatch(1)
    var failed: RuntimeException? = null
    // The clipboard's service is reached from the main thread.
    Handler(Looper.getMainLooper()).post {
      try {
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(LABEL, text))
      } catch (error: RuntimeException) {
        failed = error
      }
      copied.countDown()
    }
    if (!copied.await(WAIT_SECONDS, TimeUnit.SECONDS)) throw CallFailed(CallFailed.FAILED)
    failed?.let { throw it }
    return JSONObject()
  }

  private companion object {
    const val LABEL = "J3 Bots"
    const val WAIT_SECONDS = 5L
  }
}
