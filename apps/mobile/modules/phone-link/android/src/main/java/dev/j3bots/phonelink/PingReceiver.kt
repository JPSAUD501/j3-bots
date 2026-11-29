// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * The link's ping alarm. It reaches the running service directly, so a ping
 * starts no foreground service, which Android may refuse from an alarm, and a
 * refusal can never stop a link that is up. With no service running, as when
 * Android ended it, it tries to start one again.
 */
class PingReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (!PhoneLinkService.pingFromAlarm() && LinkStore(context).read() != null) {
      PhoneLinkService.start(context)
    }
  }
}
