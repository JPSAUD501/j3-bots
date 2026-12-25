// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.crashnotes

import android.content.Context
import android.util.Log
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/**
 * What went wrong in the app, kept in a file until its JavaScript tells the
 * server, or deletes it while usage data is off. Each line is one
 * `ClientTelemetryEvent` as JSON, which the JavaScript checks again.
 *
 * The notes of another version are deleted: the places in them are of files
 * this one does not have.
 */
internal object CrashNotes {
  const val MOST_KEPT = 5
  private const val MOST_ERRORS = 3
  private const val MOST_PLACES = 30
  /** What React Native ends the app with after an error of the JavaScript's, which noted it. */
  private const val FROM_JAVASCRIPT = "JavascriptException"
  private val TYPE = Regex("[A-Za-z][A-Za-z0-9]{0,63}")
  /** The packages of Android's own errors: R8 gives those the app brings other names. */
  private val PLATFORM = listOf("java.", "javax.", "android.", "org.json.")
  /** The app's own packages, whose classes keep their names (consumer-rules.pro). */
  private const val OWN = "dev.j3bots."
  /** What a place's class may read as (`TELEMETRY_BUNDLE`): any other would cost the whole report. */
  private val CLASS = Regex("[A-Z][A-Za-z0-9_]{0,79}")

  private var file: File? = null

  private fun notesOf(context: Context): File =
    file
      ?: run {
        val folder = File(context.noBackupFilesDir, "crash-notes").apply { mkdirs() }
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val own = "${info.versionName}.jsonl"
        folder.listFiles()?.filter { it.name != own }?.forEach { it.delete() }
        File(folder, own).also { file = it }
      }

  private fun linesOf(notes: File): List<String> =
    if (notes.exists()) notes.readLines() else emptyList()

  @Synchronized
  fun add(context: Context, report: String) {
    val notes = notesOf(context)
    if (linesOf(notes).size < MOST_KEPT) notes.appendText("$report\n")
  }

  @Synchronized
  fun take(context: Context): List<String> {
    val notes = notesOf(context)
    return linesOf(notes).also { notes.delete() }
  }

  fun <T> attempt(work: () -> T): T? =
    try {
      work()
    } catch (error: Exception) {
      Log.w("CrashNotes", "Keeping what went wrong failed", error)
      null
    }

  fun report(event: String, properties: JSONObject): String =
    JSONObject().put("event", event).put("properties", properties).toString()

  /** Notes every native error that ends the app, from now on. */
  fun watch(context: Context) {
    val before = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      try {
        attempt { noteError(context, error) }
      } finally {
        // Also when noting met an Error, as with no memory left: this is what ends the app.
        before?.uncaughtException(thread, error)
      }
    }
  }

  private fun noteError(context: Context, error: Throwable) {
    val chain = generateSequence(error) { it.cause }.take(MOST_ERRORS).toList()
    if (chain.any { it.javaClass.simpleName == FROM_JAVASCRIPT }) return
    var foreign = 0
    val errors = JSONArray()
    for (each in chain) {
      val places = each.stackTrace.mapNotNull(::placeOf)
      foreign += each.stackTrace.size - places.size
      val frames = JSONArray()
      // A class calls itself often, and without a line that says nothing more.
      places
        .filterIndexed { index, place -> index == 0 || place != places[index - 1] }
        .take(MOST_PLACES)
        .forEach { frames.put(JSONObject().put("file", it).put("line", 0).put("column", 0)) }
      errors.put(JSONObject().put("type", typeOf(each)).put("frames", frames))
    }
    add(
      context,
      report(
        "error.caught",
        JSONObject()
          .put("process", "android-native")
          .put("severity", "fatal")
          .put("code", JSONObject.NULL)
          .put("foreignFrames", bucketOf(foreign))
          .put("repeats", "0")
          .put("errors", errors),
      ),
    )
  }

  /** The error's type, or the nearest one of Android's own it is a kind of. */
  private fun typeOf(error: Throwable): String =
    generateSequence<Class<*>>(error.javaClass) { it.superclass }
      .first { type -> PLATFORM.any { type.name.startsWith(it) } }
      .simpleName
      .takeIf(TYPE::matches) ?: "other"

  /**
   * The app's own class `frame` is in, by the outermost one's name; null in any
   * other's. R8 numbers a release's lines anew, so a line would say nothing.
   */
  private fun placeOf(frame: StackTraceElement): String? =
    frame.className
      .takeIf { it.startsWith(OWN) }
      ?.substringAfterLast('.')
      ?.substringBefore('$')
      ?.takeIf(CLASS::matches)
      ?.let { "android/$it" }

  private fun bucketOf(count: Int): String =
    when {
      count <= 1 -> "$count"
      count <= 3 -> "2-3"
      count <= 10 -> "4-10"
      else -> "11+"
    }
}
