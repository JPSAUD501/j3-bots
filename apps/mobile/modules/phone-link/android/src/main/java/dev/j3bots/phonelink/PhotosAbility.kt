// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import java.io.ByteArrayOutputStream
import org.json.JSONArray
import org.json.JSONObject

/**
 * The phone's gallery, through Android's media store: the photos the app may
 * see (on Android 14 and later, maybe only those the person picked), found by
 * when they were taken and by album, and one sent at most `EDGE` pixels on
 * its longer side; and a bot's image saved to the album `ALBUM`.
 */
internal class PhotosAbility(private val context: Context) {
  private val resolver = context.contentResolver

  fun search(request: JSONObject): JSONObject {
    requireAccess()
    val conditions = ArrayList<String>()
    val args = ArrayList<String>()
    request.text("from")?.let {
      conditions += "${MediaStore.Images.Media.DATE_TAKEN} >= ?"
      args += Moments.parse(it).toString()
    }
    request.text("to")?.let {
      conditions += "${MediaStore.Images.Media.DATE_TAKEN} <= ?"
      args += Moments.parse(it).toString()
    }
    request.text("album")?.let {
      conditions += "${MediaStore.Images.Media.BUCKET_DISPLAY_NAME} = ?"
      args += it
    }
    val limit = request.getInt("limit")
    val photos = JSONArray()
    resolver
      .query(
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        COLUMNS,
        conditions.joinToString(" AND ").ifEmpty { null },
        args.toTypedArray().ifEmpty { null },
        "${MediaStore.Images.Media.DATE_TAKEN} DESC, ${MediaStore.Images.Media.DATE_ADDED} DESC",
      )
      ?.use { cursor -> while (cursor.moveToNext() && photos.length() < limit) photos.put(photoOf(cursor)) }
    return JSONObject().put("photos", photos)
  }

  fun get(id: String): JSONObject {
    requireAccess()
    val photoId = id.toLongOrNull() ?: throw CallFailed(CallFailed.NOT_FOUND)
    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, photoId)
    val photo =
      resolver.query(uri, COLUMNS, null, null, null)?.use { cursor -> if (cursor.moveToFirst()) photoOf(cursor) else null }
        ?: throw CallFailed(CallFailed.NOT_FOUND)
    return JSONObject().put("photo", photo).put("jpeg", Base64.encodeToString(jpegOf(uri), Base64.NO_WRAP))
  }

  /**
   * Saves a bot's image to the gallery, in the album `ALBUM`, only when
   * Android reads it as the type it was sent as, and at most `MAX_SAVED_EDGE`
   * pixels on a side and `MAX_SAVED_PIXELS` in all, so no gallery decodes an
   * image far larger than its file. The file is the app's own, which needs no
   * permission from Android 10; it shows in the gallery only once it is whole.
   */
  fun save(name: String, mimeType: String, data: String): JSONObject {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      throw CallFailed(CallFailed.UNAVAILABLE, "Saving to the gallery needs Android 10 or later.")
    }
    val bytes =
      try {
        Base64.decode(data, Base64.DEFAULT)
      } catch (_: IllegalArgumentException) {
        throw CallFailed(CallFailed.FAILED, "The image could not be read.")
      }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw CallFailed(CallFailed.FAILED, "The image could not be read.")
    if (bounds.outMimeType != mimeType) {
      throw CallFailed(CallFailed.FAILED, "The image is not the $mimeType it was sent as.")
    }
    if (
      maxOf(bounds.outWidth, bounds.outHeight) > MAX_SAVED_EDGE ||
        bounds.outWidth.toLong() * bounds.outHeight > MAX_SAVED_PIXELS
    ) {
      throw CallFailed(
        CallFailed.FAILED,
        "The image is ${bounds.outWidth} by ${bounds.outHeight} pixels: the gallery takes at most $MAX_SAVED_EDGE on a side and ${MAX_SAVED_PIXELS / 1_000_000} million in all.",
      )
    }
    val values =
      ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, name)
        put(MediaStore.Images.Media.MIME_TYPE, mimeType)
        put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/$ALBUM")
        put(MediaStore.Images.Media.DATE_TAKEN, System.currentTimeMillis())
        put(MediaStore.Images.Media.WIDTH, bounds.outWidth)
        put(MediaStore.Images.Media.HEIGHT, bounds.outHeight)
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
    val uri =
      resolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
        ?: throw CallFailed(CallFailed.FAILED, "The gallery did not take the image.")
    try {
      resolver.openOutputStream(uri)?.use { it.write(bytes) }
        ?: throw CallFailed(CallFailed.FAILED, "The gallery did not take the image.")
      resolver.update(uri, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
    } catch (failed: Exception) {
      // Half an image never stays in the gallery.
      resolver.delete(uri, null, null)
      throw failed
    }
    val photo =
      resolver.query(uri, COLUMNS, null, null, null)?.use { cursor -> if (cursor.moveToFirst()) photoOf(cursor) else null }
        ?: throw CallFailed(CallFailed.FAILED, "The gallery did not keep the image.")
    return JSONObject().put("photo", photo)
  }

  private fun requireAccess() {
    val granted = { permission: String -> context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED }
    val allowed =
      when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE ->
          granted(Manifest.permission.READ_MEDIA_IMAGES) || granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> granted(Manifest.permission.READ_MEDIA_IMAGES)
        else -> granted(Manifest.permission.READ_EXTERNAL_STORAGE)
      }
    if (!allowed) throw CallFailed(CallFailed.PERMISSION)
  }

  private fun photoOf(cursor: Cursor): JSONObject {
    // Taken, or added when the phone does not know: the store keeps that one in seconds.
    val taken = if (cursor.isNull(2) || cursor.getLong(2) == 0L) cursor.getLong(3) * 1_000 else cursor.getLong(2)
    return JSONObject()
      .put("id", cursor.getLong(0).toString())
      .put("name", cursor.getString(1).orEmpty().cut(MAX_TITLE))
      .put("takenAt", Moments.format(taken))
      .put("width", cursor.getInt(4))
      .put("height", cursor.getInt(5))
      .put("album", nullable(cursor.getString(6)?.cut(MAX_NAME)))
  }

  /** The photo as a JPEG at most `EDGE` on its longer side, turned upright. */
  private fun jpegOf(uri: Uri): ByteArray {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    val longer = maxOf(bounds.outWidth, bounds.outHeight)
    if (longer <= 0) throw CallFailed(CallFailed.FAILED, "The photo could not be read.")
    var sample = 1
    while (longer / (sample * 2) >= EDGE) sample *= 2
    val decoded =
      resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
        ?: throw CallFailed(CallFailed.FAILED, "The photo could not be read.")
    val scale = EDGE.toFloat() / maxOf(decoded.width, decoded.height)
    val turn = resolver.openInputStream(uri)?.use { degreesOf(ExifInterface(it)) } ?: 0
    val matrix = Matrix().apply {
      if (scale < 1f) postScale(scale, scale)
      if (turn != 0) postRotate(turn.toFloat())
    }
    val upright =
      if (matrix.isIdentity) decoded else Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
    return ByteArrayOutputStream().use { out ->
      upright.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)
      if (upright !== decoded) upright.recycle()
      decoded.recycle()
      out.toByteArray()
    }
  }

  private fun degreesOf(exif: ExifInterface): Int =
    when (exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90
      ExifInterface.ORIENTATION_ROTATE_180 -> 180
      ExifInterface.ORIENTATION_ROTATE_270 -> 270
      else -> 0
    }

  private companion object {
    /** PHONE_PHOTO_EDGE in packages/contracts. */
    const val EDGE = 1_024
    const val QUALITY = 85

    /** The album a bot's images are saved to. */
    const val ALBUM = "J3 Bots"

    /** The largest image saved, on its longer side and in all. */
    const val MAX_SAVED_EDGE = 16_384
    const val MAX_SAVED_PIXELS = 50_000_000L

    val COLUMNS =
      arrayOf(
        MediaStore.Images.Media._ID,
        MediaStore.Images.Media.DISPLAY_NAME,
        MediaStore.Images.Media.DATE_TAKEN,
        MediaStore.Images.Media.DATE_ADDED,
        MediaStore.Images.Media.WIDTH,
        MediaStore.Images.Media.HEIGHT,
        MediaStore.Images.Media.BUCKET_DISPLAY_NAME,
      )
  }
}
