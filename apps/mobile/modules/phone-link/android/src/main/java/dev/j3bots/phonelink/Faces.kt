// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The faces a conversation's notification shows, as the server draws them
 * (`GET /api/phone/faces/…`, decision 0147), kept in the app's cache under
 * the key a `notify` names them by: the same key is the same picture, so each
 * is fetched once for each look. Android may empty the cache; a face is then
 * fetched again when a notification next needs it.
 */
internal class Faces(context: Context) {
  private val folder = File(context.cacheDir, "faces")

  /** The face kept under `key`; null when none is. */
  fun kept(key: String): Bitmap? = file(key).takeIf { it.isFile }?.let { BitmapFactory.decodeFile(it.path) }

  /**
   * Fetches the face of `target` under `key` from the server of `config` and
   * keeps it; whether one was had. Blocks while it fetches, so it runs on
   * `FaceFetches`, never on `NoticeThread`.
   */
  fun fetch(config: LinkConfig, target: Target, key: String): Boolean {
    val (png, current) = LinkClient.face(config.server, config.token, target) ?: return false
    if (BitmapFactory.decodeByteArray(png, 0, png.size) == null) return false
    // The look changed since the notification was sent: the picture is the
    // newer one's, and is kept under its own key, and under the one asked
    // for, which this notification names it by.
    keep(key, png)
    if (current != null && current != key) keep(current, png)
    return true
  }

  private fun keep(key: String, png: ByteArray) {
    try {
      folder.mkdirs()
      val partial = File(folder, "${digest(key)}.partial")
      partial.writeBytes(png)
      if (!partial.renameTo(file(key))) partial.delete()
      prune()
    } catch (_: IOException) {
      // Not kept: fetched again next time.
    }
  }

  /** The newest `MOST` faces stay; a bot's older looks go. */
  private fun prune() {
    val kept = folder.listFiles { file -> file.name.endsWith(".png") } ?: return
    if (kept.size <= MOST) return
    kept.sortedByDescending { it.lastModified() }.drop(MOST).forEach { it.delete() }
  }

  /** A key is the server's text: named by its digest, it is always a file's name. */
  private fun file(key: String) = File(folder, "${digest(key)}.png")

  private fun digest(key: String): String =
    MessageDigest.getInstance("SHA-256").digest(key.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

  private companion object {
    /** About two looks of each of the bots and rooms a person has. */
    const val MOST = 128
  }
}

/**
 * Fetches the faces a conversation's notification lacks, off `NoticeThread`,
 * so a slow server holds up no change to any notification: each shows at
 * once with the faces kept, and again once the ones it lacked arrive.
 */
internal object FaceFetches {
  /** Faces are fetched side by side, so a room's bots take as long as the slowest. */
  private const val THREADS = 4
  /** One deadline for all of a notification's faces, past each fetch's own (`LinkClient.face`). */
  private const val DEADLINE_SECONDS = 20L
  private val fetches: ExecutorService = Executors.newFixedThreadPool(THREADS) { work -> Thread(work, "j3-phone-faces") }
  private val batches: ExecutorService = Executors.newCachedThreadPool { work -> Thread(work, "j3-phone-face-batch") }
  /** The conversations whose faces are being fetched: one batch for each at a time. */
  private val fetching: MutableSet<String> = ConcurrentHashMap.newKeySet()

  /**
   * Runs `faces`, each fetching one, for the conversation `key`, under one deadline, unless its
   * faces are being fetched already; once they end, `arrived` runs on
   * `NoticeThread` if any was had.
   */
  fun fetch(key: String, faces: List<() -> Boolean>, arrived: () -> Unit) {
    if (faces.isEmpty() || !fetching.add(key)) return
    batches.execute {
      try {
        val ends = fetches.invokeAll(faces.map { face -> Callable { face() } }, DEADLINE_SECONDS, TimeUnit.SECONDS)
        val had =
          ends.any { end ->
            !end.isCancelled &&
              try {
                end.get()
              } catch (_: ExecutionException) {
                false
              }
          }
        if (had) NoticeThread.post(arrived)
      } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
      } finally {
        fetching.remove(key)
      }
    }
  }
}
