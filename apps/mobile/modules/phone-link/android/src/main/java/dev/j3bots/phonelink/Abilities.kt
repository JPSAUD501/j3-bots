// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.Context
import android.content.pm.PackageManager
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import org.json.JSONException
import org.json.JSONObject

/** Why a call was not done, as `PhoneFailure` in packages/contracts names it. */
internal class CallFailed(val reason: String, val detail: String? = null) : Exception(detail ?: reason) {
  companion object {
    const val OFF = "off"
    const val PERMISSION = "permission"
    const val NOT_FOUND = "not-found"
    const val UNAVAILABLE = "unavailable"
    const val FAILED = "failed"
  }
}

/**
 * What a bot may use on this phone over its link (decision 0130), each only
 * while the person keeps it on here (`LinkStore.abilities`) and Android lets
 * the app: the answer to each `call` the server sends, as `PhoneOutcome` in
 * packages/contracts says it. Each runs off the link's thread, since some wait.
 */
internal class Abilities(private val context: Context) {
  private val calendar = CalendarAbility(context)
  private val contacts = ContactsAbility(context)
  private val photos = PhotosAbility(context)
  private val location = LocationAbility(context)
  private val clipboard = ClipboardAbility(context)

  /**
   * The answer frame for the call `id`, asking `request`, with the abilities
   * on now, within the length the server takes for its action
   * (`PHONE_ANSWER_LENGTH` in packages/contracts): past it, a failure.
   */
  fun answer(id: String, request: JSONObject, on: Set<String>): String {
    val outcome =
      try {
        done(run(request, on))
      } catch (failed: CallFailed) {
        failed(failed.reason, failed.detail)
      } catch (_: SecurityException) {
        failed(CallFailed.PERMISSION, null)
      } catch (_: JSONException) {
        failed(CallFailed.FAILED, "The phone could not read the request: its app may need an update.")
      } catch (_: Exception) {
        // A provider that failed, or a file that could not be read: the bot hears it did not happen.
        failed(CallFailed.FAILED, null)
      }
    val frame = frameOf(id, outcome)
    val longest = if (request.optString("action") == "photos.get") MAX_IMAGE_ANSWER else MAX_TEXT_ANSWER
    return if (frame.length <= longest) frame
    else frameOf(id, failed(CallFailed.FAILED, "The answer was longer than the phone's link carries: ask for fewer."))
  }

  private fun frameOf(id: String, outcome: JSONObject) =
    JSONObject().put("type", "answer").put("id", id).put("outcome", outcome).toString()

  private fun run(request: JSONObject, on: Set<String>): JSONObject {
    val action = request.getString("action")
    val ability = action.substringBefore('.')
    if (ability !in on) throw CallFailed(CallFailed.OFF)
    return when (action) {
      "calendar.events" -> calendar.events(request)
      "calendar.create" -> calendar.create(request.getJSONObject("event"))
      "calendar.update" -> calendar.update(request.getString("id"), request.text("scope"), request.getJSONObject("event"))
      "calendar.delete" -> calendar.delete(request.getString("id"), request.text("scope"))
      "contacts.search" -> contacts.search(request.getString("query"), request.getInt("limit"))
      "contacts.create" -> contacts.create(request.getJSONObject("contact"))
      "contacts.update" -> contacts.update(request.getString("id"), request.getJSONObject("changes"))
      "photos.search" -> photos.search(request)
      "photos.get" -> photos.get(request.getString("id"))
      "photos.save" -> photos.save(request.getString("name"), request.getString("mimeType"), request.getString("data"))
      "location.current" -> location.current()
      "clipboard.set" -> clipboard.set(request.getString("text"))
      else -> throw CallFailed(CallFailed.FAILED, "This phone's app does not know that action: it may need an update.")
    }
  }

  private fun done(value: JSONObject) = JSONObject().put("_tag", "done").put("value", value)

  private fun failed(reason: String, detail: String?): JSONObject {
    val outcome = JSONObject().put("_tag", "failed").put("reason", reason)
    if (detail != null) outcome.put("detail", detail.take(MAX_DETAIL))
    return outcome
  }

  private companion object {
    /** The longest detail `PhoneOutcome` takes. */
    const val MAX_DETAIL = 500

    /** `PHONE_ANSWER_LENGTH` in packages/contracts, in UTF-16 units as the server counts them. */
    const val MAX_TEXT_ANSWER = 256 * 1024
    const val MAX_IMAGE_ANSWER = 2 * 1024 * 1024
  }
}

/** The longest a name the phone answers may be: a calendar's, a contact's, an album's, a label. */
internal const val MAX_NAME = 200

/** The longest a title or a place the phone answers may be. */
internal const val MAX_TITLE = 500

/** The longest notes the phone answers may be: an event's, a contact's. */
internal const val MAX_NOTES = 4_000

/**
 * The text cut to `max` characters, with an ellipsis, when it is longer: so
 * an answer of many items stays within the link's length.
 */
internal fun String.cut(max: Int): String {
  if (length <= max) return this
  val end = if (Character.isHighSurrogate(this[max - 2])) max - 2 else max - 1
  return substring(0, end) + "…"
}

/** Refuses the call unless Android lets the app use every one of `permissions` now. */
internal fun Context.require(vararg permissions: String) {
  if (permissions.any { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }) {
    throw CallFailed(CallFailed.PERMISSION)
  }
}

/** A string field that may be left out, as JSON gives it. */
internal fun JSONObject.text(key: String): String? = if (has(key) && !isNull(key)) getString(key) else null

/** `value`, or JSON's null. */
internal fun nullable(value: String?): Any = value ?: JSONObject.NULL

/**
 * Moments and days as `PhoneDateTime` and `PhoneDate` in packages/contracts
 * write them, without `java.time`, which Android has only from version 8.
 */
internal object Moments {
  private val MOMENT =
    Regex("""^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2}))$""")
  private val DAY = Regex("""^(\d{4})-(\d{2})-(\d{2})$""")

  /** Epoch milliseconds of a moment with its offset. */
  fun parse(value: String): Long {
    val match = MOMENT.matchEntire(value) ?: throw CallFailed(CallFailed.FAILED, "Not a moment: $value")
    val g = match.groupValues
    val utc = utcCalendar()
    utc.set(g[1].toInt(), g[2].toInt() - 1, g[3].toInt(), g[4].toInt(), g[5].toInt(), g[6].ifEmpty { "0" }.toInt())
    utc.set(Calendar.MILLISECOND, g[7].padEnd(3, '0').take(3).toInt())
    val offsetMinutes =
      if (g[8] == "Z") 0 else (if (g[9] == "-") -1 else 1) * (g[10].toInt() * 60 + g[11].toInt())
    return utc.timeInMillis - offsetMinutes * 60_000L
  }

  /** Epoch milliseconds of a day's midnight in UTC, as Android keeps an all-day event's. */
  fun parseDay(value: String): Long {
    val match = DAY.matchEntire(value) ?: throw CallFailed(CallFailed.FAILED, "Not a day: $value")
    val g = match.groupValues
    val utc = utcCalendar()
    utc.set(g[1].toInt(), g[2].toInt() - 1, g[3].toInt(), 0, 0, 0)
    utc.set(Calendar.MILLISECOND, 0)
    return utc.timeInMillis
  }

  /** A moment in the phone's own time zone, with its offset. */
  fun format(millis: Long): String =
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US).format(Date(millis))

  /** The day of a UTC midnight, as an all-day event's. */
  fun formatDay(millis: Long): String =
    SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(millis))

  private fun utcCalendar(): Calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { clear() }
}
