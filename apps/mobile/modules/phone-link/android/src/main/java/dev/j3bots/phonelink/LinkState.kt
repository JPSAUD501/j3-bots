// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import java.util.concurrent.CopyOnWriteArraySet

/**
 * Where the link stands now, for the app's Settings: off, dialing its
 * server, or connected since `since` (epoch milliseconds). Lives in the app's
 * process, as the service does.
 */
object LinkState {
  enum class Status(val wire: String) {
    OFF("off"),
    CONNECTING("connecting"),
    CONNECTED("connected"),
  }

  @Volatile var status: Status = Status.OFF
    private set

  @Volatile var since: Long? = null
    private set

  private val listeners = CopyOnWriteArraySet<() -> Unit>()

  fun set(next: Status) {
    if (next == status) return
    status = next
    since = if (next == Status.CONNECTED) System.currentTimeMillis() else null
    listeners.forEach { it() }
  }

  fun listen(listener: () -> Unit) = listeners.add(listener)

  fun unlisten(listener: () -> Unit) = listeners.remove(listener)
}
