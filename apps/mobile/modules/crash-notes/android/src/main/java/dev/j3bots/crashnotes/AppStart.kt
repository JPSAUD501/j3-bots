// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.crashnotes

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Process
import android.os.SystemClock

/**
 * When the person began to wait for the app. The phone's link and the widget
 * run in the app's process with none of its screens, so it can be hours old
 * when the first one opens.
 */
internal object AppStart : Application.ActivityLifecycleCallbacks {
  /** A process this young as its first screen opens was started for it, which is part of the wait. */
  private const val STARTED_FOR_IT_MS = 3_000

  /** By `SystemClock.uptimeMillis`; null until a screen opens. */
  @Volatile
  var at: Long? = null
    private set

  fun watch(application: Application) = application.registerActivityLifecycleCallbacks(this)

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
    activity.application.unregisterActivityLifecycleCallbacks(this)
    val now = SystemClock.uptimeMillis()
    val process = Process.getStartUptimeMillis()
    at = if (now - process < STARTED_FOR_IT_MS) process else now
  }

  override fun onActivityStarted(activity: Activity) = Unit

  override fun onActivityResumed(activity: Activity) = Unit

  override fun onActivityPaused(activity: Activity) = Unit

  override fun onActivityStopped(activity: Activity) = Unit

  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit

  override fun onActivityDestroyed(activity: Activity) = Unit
}
