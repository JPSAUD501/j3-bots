// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Starts the link again after the phone restarts or the app updates, when
 * the person left it on: Android ends the service with either, and lets an
 * app start one from these two broadcasts.
 */
class RestartReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED -> if (LinkStore(context).read() != null) PhoneLinkService.start(context)
    }
  }
}
