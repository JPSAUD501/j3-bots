// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import org.json.JSONObject

/**
 * What the link shows: the ongoing notification of its foreground service,
 * and each notification the server sends, in the channel its kind names.
 */
class Notices(private val context: Context) {
  private val manager = context.getSystemService(NotificationManager::class.java)

  /**
   * Creates the channels in the names `config` gives, the app's language's:
   * one per kind, whose id is the kind the server names, so the person can
   * silence one kind alone, and the ongoing notification's, which makes no
   * sound. A channel made before keeps what the person chose for it.
   */
  fun nameChannels(config: LinkConfig) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    // The channel of a kind no server sends any more.
    manager.deleteNotificationChannel(RETIRED_CHANNEL)
    for ((kind, name) in config.channels) {
      manager.createNotificationChannel(NotificationChannel(kind, name, NotificationManager.IMPORTANCE_HIGH))
    }
    manager.createNotificationChannel(
      NotificationChannel(ONGOING_CHANNEL, config.ongoingChannel, NotificationManager.IMPORTANCE_MIN).apply {
        setShowBadge(false)
      },
    )
  }

  /** The foreground service's notification: discreet, and a tap opens the app. */
  fun ongoing(config: LinkConfig?, connected: Boolean): Notification {
    val title = if (connected) config?.connectedTitle else config?.connectingTitle
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
    return builder(ONGOING_CHANNEL)
      .setContentTitle(title.orEmpty())
      .setOngoing(true)
      .setShowWhen(false)
      .apply {
        if (launch != null) setContentIntent(activity(ONGOING_ID, launch))
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
          @Suppress("DEPRECATION")
          setPriority(Notification.PRIORITY_MIN)
        }
      }
      .build()
  }

  /**
   * Shows one notification the server sent (`notify`), under the entry it is
   * about, so a later one about the same entry takes its place. A tap opens
   * the app on a link that names the pairing it was sent to and what it is
   * about. False when it could not be read; nothing shows then. With
   * notifications blocked on the phone, Android shows nothing either.
   */
  fun show(config: LinkConfig, frame: JSONObject): Boolean {
    val data = frame.optJSONObject("data") ?: return false
    val target = data.optJSONObject("target") ?: return false
    val entryId = data.optString("entryId")
    val deviceId = data.optString("deviceId")
    val kind = frame.optString("kind")
    val targetPath =
      when (target.optString("_tag")) {
        "conversation" -> "conversation/${Uri.encode(target.optString("botId"))}"
        "room" -> "room/${Uri.encode(target.optString("roomId"))}"
        else -> return false
      }
    if (entryId.isEmpty() || deviceId.isEmpty() || kind.isEmpty()) return false
    val link = "${config.scheme}://open/notification/${Uri.encode(deviceId)}/$targetPath"
    val open = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName)
    val body = frame.optString("body")
    val notification =
      builder(kind)
        .setContentTitle(frame.optString("title"))
        .setContentText(body)
        .setStyle(Notification.BigTextStyle().bigText(body))
        .setAutoCancel(true)
        // One sent again in its place, as on a new link, replaces it without a sound.
        .setOnlyAlertOnce(true)
        .setContentIntent(activity(entryId.hashCode(), open))
        .apply {
          if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            @Suppress("DEPRECATION")
            setPriority(Notification.PRIORITY_HIGH)
          }
        }
        .build()
    try {
      manager.notify(entryId, SHOWN_ID, notification)
    } catch (_: SecurityException) {
      // Notifications are not allowed on this phone: nothing shows.
    }
    return true
  }

  /** Takes away every notification the link showed, as when the pairing they came through ended. */
  fun clear() {
    manager.cancelAll()
  }

  private fun builder(channel: String): Notification.Builder {
    val builder =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Notification.Builder(context, channel)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(context)
      }
    builder.setSmallIcon(smallIcon(context))
    iconColor(context)?.let { builder.setColor(it) }
    return builder
  }

  private fun activity(requestCode: Int, intent: Intent): PendingIntent =
    PendingIntent.getActivity(
      context,
      requestCode,
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

  companion object {
    /**
     * The small icon of every notification the link shows. Android draws it
     * from its alpha alone: the app's own (plugins/notificationIcon.js).
     */
    fun smallIcon(context: Context): Int {
      val icon = context.resources.getIdentifier(ICON, "drawable", context.packageName)
      return if (icon != 0) icon else context.applicationInfo.icon
    }

    /** The color of the icon's light, which tints the small icon. */
    fun iconColor(context: Context): Int? {
      val color = context.resources.getIdentifier(ICON_COLOR, "color", context.packageName)
      return if (color != 0) context.getColor(color) else null
    }

    const val ONGOING_ID = 4_409
    private const val SHOWN_ID = 1
    private const val ONGOING_CHANNEL = "link"
    private const val RETIRED_CHANNEL = "handoff"
    private const val ICON = "notification_icon"
    private const val ICON_COLOR = "notification_icon_color"
  }
}
