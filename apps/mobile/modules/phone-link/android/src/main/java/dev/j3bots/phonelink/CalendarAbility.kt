// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.provider.CalendarContract
import android.provider.CalendarContract.Events
import android.provider.CalendarContract.Instances
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONObject

/**
 * The phone's calendars, through Android's calendar provider: the events of
 * every calendar the phone shows, each occurrence of a repeating event apart,
 * and changes to one event. A change to an occurrence of a repeating event
 * reaches that occurrence alone (`this`), as an exception of its series, or
 * the whole `series`, which keeps its times and how it repeats unless the
 * change moves them.
 *
 * An event's id is its row's; an occurrence of a series is named by its
 * series' row and its original start, as `12@1773491400000`.
 */
internal class CalendarAbility(private val context: Context) {
  private val resolver = context.contentResolver

  fun events(request: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR)
    val from = Moments.parse(request.getString("from"))
    val to = Moments.parse(request.getString("to"))
    val search = request.text("search")?.lowercase()
    val limit = request.getInt("limit")
    val events = JSONArray()
    resolver
      .query(instancesUri(from, to), INSTANCE_COLUMNS, "${Instances.VISIBLE} = 1 AND $NOT_CANCELLED", null, "${Instances.BEGIN} ASC")
      ?.use { cursor ->
        while (cursor.moveToNext() && events.length() < limit) {
          val event = occurrenceOf(cursor)
          if (search == null || matches(event, search)) events.put(event.json)
        }
      }
    return JSONObject().put("events", events)
  }

  fun create(draft: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val values =
      ContentValues().apply {
        putFields(draft)
        putTimes(Times.of(draft))
        put(Events.CALENDAR_ID, calendarFor(draft.text("calendar")))
      }
    val created =
      resolver.insert(Events.CONTENT_URI, values)
        ?: throw CallFailed(CallFailed.FAILED, "The calendar did not take the event.")
    return JSONObject().put("event", single(ContentUris.parseId(created)).json)
  }

  fun update(id: String, scope: String?, draft: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val current = find(id)
    val named = draft.text("calendar")
    if (named != null && named != current.calendar) {
      throw CallFailed(CallFailed.FAILED, "An event does not move to another calendar: create it there and delete this one.")
    }
    val times = Times.of(draft)
    val event =
      when (reach(current, scope)) {
        Reach.EVENT -> {
          val values = ContentValues().apply { putFields(draft); putTimes(times) }
          if (resolver.update(eventUri(current.eventId), values, null, null) == 0) throw CallFailed(CallFailed.NOT_FOUND)
          single(current.eventId)
        }
        Reach.OCCURRENCE -> {
          val values = ContentValues().apply { putFields(draft); putTimes(times) }
          single(exceptionOf(current, values))
        }
        Reach.SERIES -> {
          val seriesId = current.originalId ?: current.eventId
          val seriesBegin = current.originalTime ?: current.begin
          val values = ContentValues().apply { putFields(draft) }
          val begin =
            if (times.sameAs(current)) seriesBegin
            else {
              if (times.allDay != current.allDay) {
                throw CallFailed(CallFailed.FAILED, "A repeating event's series does not change between all-day and timed: change this occurrence, or the series in the calendar app.")
              }
              // The series moves as the occurrence named does, and keeps how it repeats.
              val shift = times.start - current.begin
              values.put(Events.DTSTART, seriesStart(seriesId) + shift)
              values.put(Events.DURATION, durationOf(times))
              seriesBegin + shift
            }
          if (resolver.update(eventUri(seriesId), values, null, null) == 0) throw CallFailed(CallFailed.NOT_FOUND)
          occurrence(seriesId, begin) ?: single(seriesId)
        }
      }
    return JSONObject().put("event", event.json)
  }

  /** Deletes the event, the occurrence or its series, and answers the occurrence as it was, so the person sees which went. */
  fun delete(id: String, scope: String?): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val current = find(id)
    when (reach(current, scope)) {
      Reach.EVENT -> if (resolver.delete(eventUri(current.eventId), null, null) == 0) throw CallFailed(CallFailed.NOT_FOUND)
      Reach.OCCURRENCE -> cancel(current)
      Reach.SERIES -> {
        // Its exceptions go with it.
        val seriesId = current.originalId ?: current.eventId
        if (resolver.delete(eventUri(seriesId), null, null) == 0) throw CallFailed(CallFailed.NOT_FOUND)
      }
    }
    return JSONObject().put("event", current.json)
  }

  /** What a change reaches: an event that does not repeat, one occurrence, or a whole series. */
  private enum class Reach { EVENT, OCCURRENCE, SERIES }

  private fun reach(event: Occurrence, scope: String?): Reach =
    when {
      !event.repeats -> Reach.EVENT
      scope == "this" -> Reach.OCCURRENCE
      scope == "series" -> Reach.SERIES
      else -> throw CallFailed(CallFailed.FAILED, "This event repeats: say `scope`, `this` occurrence alone or the whole `series`.")
    }

  /**
   * An occurrence on its own: an exception already made of it is changed in
   * place; otherwise one is made, an event of its own with its series as
   * `ORIGINAL_ID` and its original start as `ORIGINAL_INSTANCE_TIME`.
   */
  private fun exceptionOf(occurrence: Occurrence, values: ContentValues): Long {
    if (occurrence.originalId != null) {
      if (resolver.update(eventUri(occurrence.eventId), values, null, null) == 0) throw CallFailed(CallFailed.NOT_FOUND)
      return occurrence.eventId
    }
    values.put(Events.ORIGINAL_INSTANCE_TIME, occurrence.begin)
    val created =
      resolver.insert(ContentUris.withAppendedId(Events.CONTENT_EXCEPTION_URI, occurrence.eventId), values)
        ?: throw CallFailed(CallFailed.FAILED, "The calendar did not take the change of this occurrence.")
    return ContentUris.parseId(created)
  }

  /** Takes one occurrence out of its series, as a cancelled exception. */
  private fun cancel(occurrence: Occurrence) {
    val cancelled = ContentValues().apply { put(Events.STATUS, Events.STATUS_CANCELED) }
    if (occurrence.originalId != null) {
      // Deleting an exception would bring back the occurrence it replaced.
      if (resolver.update(eventUri(occurrence.eventId), cancelled, null, null) == 0) throw CallFailed(CallFailed.NOT_FOUND)
      return
    }
    cancelled.put(Events.ORIGINAL_INSTANCE_TIME, occurrence.begin)
    resolver.insert(ContentUris.withAppendedId(Events.CONTENT_EXCEPTION_URI, occurrence.eventId), cancelled)
      ?: throw CallFailed(CallFailed.FAILED, "The calendar did not take the deletion of this occurrence.")
  }

  /** The event or occurrence an id names. */
  private fun find(id: String): Occurrence {
    val eventId = id.substringBefore('@').toLongOrNull() ?: throw CallFailed(CallFailed.NOT_FOUND)
    val begin = id.substringAfter('@', "").ifEmpty { null }?.let { it.toLongOrNull() ?: throw CallFailed(CallFailed.NOT_FOUND) }
    return if (begin == null) single(eventId) else occurrence(eventId, begin) ?: throw CallFailed(CallFailed.NOT_FOUND)
  }

  /** The occurrence of `eventId` that starts at `begin`, if it still does. */
  private fun occurrence(eventId: Long, begin: Long): Occurrence? =
    resolver
      .query(
        instancesUri(begin, begin + 1),
        INSTANCE_COLUMNS,
        "${Instances.EVENT_ID} = ? AND ${Instances.BEGIN} = ? AND $NOT_CANCELLED",
        arrayOf(eventId.toString(), begin.toString()),
        null,
      )
      ?.use { cursor -> if (cursor.moveToFirst()) occurrenceOf(cursor) else null }

  /** An event as its row has it: a series by its first occurrence. */
  private fun single(eventId: Long): Occurrence =
    resolver.query(eventUri(eventId), EVENT_COLUMNS, null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) occurrenceOf(cursor) else null
    } ?: throw CallFailed(CallFailed.NOT_FOUND)

  /** The row `cursor` is on, of Instances or of Events, whose columns line up. */
  private fun occurrenceOf(cursor: Cursor): Occurrence {
    val eventId = cursor.getLong(0)
    val begin = cursor.getLong(2)
    val series = !cursor.isNull(8) || !cursor.isNull(9)
    val originalId = if (cursor.isNull(10)) null else cursor.getLong(10)
    return Occurrence.of(
      eventId = eventId,
      id = if (series) "$eventId@$begin" else eventId.toString(),
      title = cursor.getString(1),
      begin = begin,
      // A series' own row keeps a duration instead of an end.
      end = if (cursor.isNull(3)) begin else cursor.getLong(3),
      allDay = cursor.getInt(4) == 1,
      location = cursor.getString(5),
      notes = cursor.getString(6),
      calendar = cursor.getString(7),
      repeats = series || originalId != null,
      originalId = originalId,
      originalTime = if (cursor.isNull(11)) null else cursor.getLong(11),
    )
  }

  /** The start of a series' first occurrence, as its row keeps it. */
  private fun seriesStart(eventId: Long): Long =
    resolver.query(eventUri(eventId), arrayOf(Events.DTSTART), null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) cursor.getLong(0) else null
    } ?: throw CallFailed(CallFailed.NOT_FOUND)

  /** What every event keeps of a draft but its times. */
  private fun ContentValues.putFields(draft: JSONObject) {
    put(Events.TITLE, draft.getString("title"))
    put(Events.EVENT_LOCATION, draft.text("location"))
    put(Events.DESCRIPTION, draft.text("notes"))
  }

  /** An event's own times, for one that does not repeat: a start and an end, never a duration. */
  private fun ContentValues.putTimes(times: Times) {
    put(Events.ALL_DAY, if (times.allDay) 1 else 0)
    put(Events.DTSTART, times.start)
    put(Events.DTEND, times.end)
    putNull(Events.DURATION)
    // Android keeps an all-day event in UTC.
    put(Events.EVENT_TIMEZONE, if (times.allDay) "UTC" else TimeZone.getDefault().id)
  }

  /** A series' duration, as RFC 5545 writes it: in days for all-day events, as Android keeps them. */
  private fun durationOf(times: Times): String {
    val length = times.end - times.start
    return if (times.allDay) "P${length / DAY_MILLIS}D" else "P${length / 1_000}S"
  }

  /** The calendar a new event goes in: the one of that name, or the phone's own. */
  private fun calendarFor(name: String?): Long {
    val writable = "${CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL} >= ${CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR}"
    val (selection, args) =
      if (name == null) "$writable AND ${CalendarContract.Calendars.VISIBLE} = 1" to null
      else "$writable AND ${CalendarContract.Calendars.CALENDAR_DISPLAY_NAME} = ?" to arrayOf(name)
    return resolver
      .query(
        CalendarContract.Calendars.CONTENT_URI,
        arrayOf(CalendarContract.Calendars._ID, CalendarContract.Calendars.IS_PRIMARY),
        selection,
        args,
        "${CalendarContract.Calendars.IS_PRIMARY} DESC, ${CalendarContract.Calendars._ID} ASC",
      )
      ?.use { cursor -> if (cursor.moveToFirst()) cursor.getLong(0) else null }
      ?: throw CallFailed(
        CallFailed.NOT_FOUND,
        if (name == null) "The phone has no calendar it can add to." else "The phone has no calendar named $name that it can add to.",
      )
  }

  private fun matches(event: Occurrence, search: String): Boolean =
    listOf("title", "location", "notes").any { key -> event.json.optString(key).lowercase().contains(search) }

  private fun instancesUri(from: Long, to: Long) =
    Instances.CONTENT_URI.buildUpon()
      .also {
        ContentUris.appendId(it, from)
        ContentUris.appendId(it, to)
      }
      .build()

  private fun eventUri(id: Long) = ContentUris.withAppendedId(Events.CONTENT_URI, id)

  /** A draft's times, in epoch milliseconds. */
  private class Times(val allDay: Boolean, val start: Long, val end: Long) {
    fun sameAs(occurrence: Occurrence) = allDay == occurrence.allDay && start == occurrence.begin && end == occurrence.end

    companion object {
      fun of(draft: JSONObject): Times {
        val allDay = draft.getBoolean("allDay")
        val parse = if (allDay) Moments::parseDay else Moments::parse
        return Times(allDay, parse(draft.getString("start")), parse(draft.getString("end")))
      }
    }
  }

  /** One event, or one occurrence of a series, with what a change needs of it, and as `PhoneEvent` says it. */
  private class Occurrence(
    val eventId: Long,
    val begin: Long,
    val end: Long,
    val allDay: Boolean,
    val calendar: String,
    val repeats: Boolean,
    /** The series an exception replaces an occurrence of, and that occurrence's original start. */
    val originalId: Long?,
    val originalTime: Long?,
    val json: JSONObject,
  ) {
    companion object {
      fun of(
        eventId: Long,
        id: String,
        title: String?,
        begin: Long,
        end: Long,
        allDay: Boolean,
        location: String?,
        notes: String?,
        calendar: String?,
        repeats: Boolean,
        originalId: Long?,
        originalTime: Long?,
      ): Occurrence {
        val json =
          JSONObject()
            .put("id", id)
            .put("calendar", calendar.orEmpty().cut(MAX_NAME))
            .put("title", title.orEmpty().cut(MAX_TITLE))
            .put("allDay", allDay)
            .put("start", if (allDay) Moments.formatDay(begin) else Moments.format(begin))
            .put("end", if (allDay) Moments.formatDay(end) else Moments.format(end))
            .put("location", nullable(location?.ifBlank { null }?.cut(MAX_TITLE)))
            .put("notes", nullable(notes?.ifBlank { null }?.cut(MAX_NOTES)))
            .put("repeats", repeats)
        return Occurrence(eventId, begin, end, allDay, calendar.orEmpty(), repeats, originalId, originalTime, json)
      }
    }
  }

  private companion object {
    const val DAY_MILLIS = 86_400_000L
    const val NOT_CANCELLED = "(${Instances.STATUS} IS NULL OR ${Instances.STATUS} != ${Events.STATUS_CANCELED})"

    // Columns 8 to 11 are the same in both: whether it repeats, and the series it is an exception of.
    val INSTANCE_COLUMNS =
      arrayOf(
        Instances.EVENT_ID,
        Instances.TITLE,
        Instances.BEGIN,
        Instances.END,
        Instances.ALL_DAY,
        Instances.EVENT_LOCATION,
        Instances.DESCRIPTION,
        Instances.CALENDAR_DISPLAY_NAME,
        Instances.RRULE,
        Instances.RDATE,
        Instances.ORIGINAL_ID,
        Instances.ORIGINAL_INSTANCE_TIME,
      )
    val EVENT_COLUMNS =
      arrayOf(
        Events._ID,
        Events.TITLE,
        Events.DTSTART,
        Events.DTEND,
        Events.ALL_DAY,
        Events.EVENT_LOCATION,
        Events.DESCRIPTION,
        Events.CALENDAR_DISPLAY_NAME,
        Events.RRULE,
        Events.RDATE,
        Events.ORIGINAL_ID,
        Events.ORIGINAL_INSTANCE_TIME,
      )
  }
}
