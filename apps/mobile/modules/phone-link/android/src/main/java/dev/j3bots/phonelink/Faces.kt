// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File
import java.io.IOException
import java.security.MessageDigest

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
   * The face of `target` under `key`: the one kept, or one fetched now from
   * the server of `config`; null when neither could be had, and the
   * notification shows without it. Blocks while it fetches.
   */
  fun face(config: LinkConfig, target: Target, key: String): Bitmap? {
    kept(key)?.let {
      return it
    }
    val (png, current) = LinkClient.face(config.server, config.token, target) ?: return null
    val bitmap = BitmapFactory.decodeByteArray(png, 0, png.size) ?: return null
    // The look changed since the notification was sent: the picture is the
    // newer one's, and is kept under its own key.
    keep(current ?: key, png)
    return bitmap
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
