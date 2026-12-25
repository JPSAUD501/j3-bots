// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.crashnotes

import android.app.ActivityManager
import android.app.ActivityManager.RunningAppProcessInfo
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.SystemClock
import androidx.annotation.RequiresApi
import dev.j3bots.crashnotes.CrashNotes.attempt
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

/**
 * What went wrong in the app, for its JavaScript to tell (`CrashNotes`): the
 * errors the JavaScript gives it, the native errors that end the app, and, from
 * Android 11, how the system says the app last ended while it was on screen. An
 * error's message and the system's traces are never read.
 */
class CrashNotesModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("CrashNotes")

    OnCreate { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) attempt { noteLastEnds() } }

    /** Keeps `report`, written before it returns: the app may be about to end. */
    Function("add") { report: String -> attempt { CrashNotes.add(context, report) } }

    /** Takes every note out of the file. */
    Function("take") { attempt { CrashNotes.take(context) } ?: emptyList<String>() }

    /** How long the person has waited for the app, in milliseconds; null before any screen of it opened. */
    Function("sinceStart") { AppStart.at?.let { (SystemClock.uptimeMillis() - it).toDouble() } }
  }

  /** How the app ended since this was last asked, for the ends a person saw. */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun noteLastEnds() {
    val kept = context.getSharedPreferences("crash-notes", Context.MODE_PRIVATE)
    val seen = kept.getLong(LAST_END, -1)
    val ends =
      context
        .getSystemService(ActivityManager::class.java)
        .getHistoricalProcessExitReasons(context.packageName, 0, CrashNotes.MOST_KEPT)
        .filter { it.processName == context.packageName }
    kept.edit().putLong(LAST_END, maxOf(seen, ends.maxOfOrNull { it.timestamp } ?: 0)).apply()
    // Those before the app first asked are of a version that told none.
    if (seen < 0) return
    for (end in ends.filter { it.timestamp > seen }.sortedBy { it.timestamp }) {
      if (!wasOnScreen(end)) continue
      val reason = reasonOf(end.reason) ?: continue
      CrashNotes.add(
        context,
        CrashNotes.report(
          "process.ended",
          JSONObject()
            .put("process", "android")
            .put("reason", reason)
            .put("ranFor", JSONObject.NULL)
            .put("repeats", "0"),
        ),
      )
    }
  }

  /**
   * Whether the app ended on screen. Between the two importances is the one of
   * a foreground service with no screen, as the phone's link keeps the app all
   * day: the system ends it as it needs to and starts it again.
   */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun wasOnScreen(end: ApplicationExitInfo): Boolean =
    end.importance == RunningAppProcessInfo.IMPORTANCE_FOREGROUND ||
      end.importance == RunningAppProcessInfo.IMPORTANCE_VISIBLE

  @RequiresApi(Build.VERSION_CODES.R)
  private fun reasonOf(reason: Int): String? =
    when (reason) {
      ApplicationExitInfo.REASON_ANR -> "hung"
      ApplicationExitInfo.REASON_CRASH,
      ApplicationExitInfo.REASON_CRASH_NATIVE -> "crashed"
      ApplicationExitInfo.REASON_LOW_MEMORY -> "oom"
      ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "launch-failed"
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
      ApplicationExitInfo.REASON_SIGNALED -> "killed"
      // The person, an update or the app itself ended it.
      else -> null
    }

  private companion object {
    const val LAST_END = "lastEnd"
  }
}
