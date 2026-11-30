// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.provider.CalendarContract
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONObject

/**
 * The phone's calendars, through Android's calendar provider: the events of
 * every calendar the phone shows, as each of a repeating event's occurrences,
 * and changes to one event, a repeating one as a whole.
 */
internal class CalendarAbility(private val context: Context) {
  private val resolver = context.contentResolver

  fun events(request: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR)
    val from = Moments.parse(request.getString("from"))
    val to = Moments.parse(request.getString("to"))
    val search = request.text("search")?.lowercase()
    val limit = request.getInt("limit")
    val uri =
      CalendarContract.Instances.CONTENT_URI.buildUpon()
        .also {
          ContentUris.appendId(it, from)
          ContentUris.appendId(it, to)
        }
        .build()
    val events = JSONArray()
    resolver
      .query(uri, INSTANCE_COLUMNS, "${CalendarContract.Instances.VISIBLE} = 1", null, "${CalendarContract.Instances.BEGIN} ASC")
      ?.use { cursor ->
        while (cursor.moveToNext() && events.length() < limit) {
          val event =
            eventOf(
              id = cursor.getLong(0),
              title = cursor.getString(1),
              start = cursor.getLong(2),
              end = cursor.getLong(3),
              allDay = cursor.getInt(4) == 1,
              location = cursor.getString(5),
              notes = cursor.getString(6),
              calendar = cursor.getString(7),
            )
          if (search == null || matches(event, search)) events.put(event)
        }
      }
    return JSONObject().put("events", events)
  }

  fun create(draft: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val values = valuesOf(draft).apply { put(CalendarContract.Events.CALENDAR_ID, calendarFor(draft.text("calendar"))) }
    val created =
      resolver.insert(CalendarContract.Events.CONTENT_URI, values)
        ?: throw CallFailed(CallFailed.FAILED, "The calendar did not take the event.")
    return JSONObject().put("event", read(ContentUris.parseId(created)))
  }

  fun update(id: String, draft: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val eventId = idOf(id)
    val current = read(eventId)
    val named = draft.text("calendar")
    if (named != null && named != current.getString("calendar")) {
      throw CallFailed(CallFailed.FAILED, "An event does not move to another calendar: create it there and delete this one.")
    }
    val changed = resolver.update(eventUri(eventId), valuesOf(draft), null, null)
    if (changed == 0) throw CallFailed(CallFailed.NOT_FOUND)
    return JSONObject().put("event", read(eventId))
  }

  /** Deletes the event, and answers it as it was, so the person sees which went. */
  fun delete(id: String): JSONObject {
    context.require(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
    val eventId = idOf(id)
    val event = read(eventId)
    if (resolver.delete(eventUri(eventId), null, null) == 0) throw CallFailed(CallFailed.NOT_FOUND)
    return JSONObject().put("event", event)
  }

  /** The event as the calendar now has it. */
  private fun read(id: Long): JSONObject =
    resolver.query(eventUri(id), EVENT_COLUMNS, null, null, null)?.use { cursor ->
      if (!cursor.moveToFirst()) null
      else {
        val start = cursor.getLong(2)
        eventOf(
          id = cursor.getLong(0),
          title = cursor.getString(1),
          start = start,
          // A repeating event has a duration instead of an end.
          end = if (cursor.isNull(3)) start else cursor.getLong(3),
          allDay = cursor.getInt(4) == 1,
          location = cursor.getString(5),
          notes = cursor.getString(6),
          calendar = cursor.getString(7),
        )
      }
    } ?: throw CallFailed(CallFailed.NOT_FOUND)

  private fun valuesOf(draft: JSONObject): ContentValues {
    val allDay = draft.getBoolean("allDay")
    val start = draft.getString("start")
    val end = draft.getString("end")
    return ContentValues().apply {
      put(CalendarContract.Events.TITLE, draft.getString("title"))
      put(CalendarContract.Events.ALL_DAY, if (allDay) 1 else 0)
      put(CalendarContract.Events.DTSTART, if (allDay) Moments.parseDay(start) else Moments.parse(start))
      put(CalendarContract.Events.DTEND, if (allDay) Moments.parseDay(end) else Moments.parse(end))
      // Android keeps an all-day event in UTC.
      put(CalendarContract.Events.EVENT_TIMEZONE, if (allDay) "UTC" else TimeZone.getDefault().id)
      put(CalendarContract.Events.EVENT_LOCATION, draft.text("location"))
      put(CalendarContract.Events.DESCRIPTION, draft.text("notes"))
    }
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

  private fun eventOf(
    id: Long,
    title: String?,
    start: Long,
    end: Long,
    allDay: Boolean,
    location: String?,
    notes: String?,
    calendar: String?,
  ): JSONObject =
    JSONObject()
      .put("id", id.toString())
      .put("calendar", calendar.orEmpty())
      .put("title", title.orEmpty())
      .put("allDay", allDay)
      .put("start", if (allDay) Moments.formatDay(start) else Moments.format(start))
      .put("end", if (allDay) Moments.formatDay(end) else Moments.format(end))
      .put("location", nullable(location?.ifBlank { null }))
      .put("notes", nullable(notes?.ifBlank { null }))

  private fun matches(event: JSONObject, search: String): Boolean =
    listOf("title", "location", "notes").any { key -> event.optString(key).lowercase().contains(search) }

  private fun idOf(id: String): Long = id.toLongOrNull() ?: throw CallFailed(CallFailed.NOT_FOUND)

  private fun eventUri(id: Long) = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id)

  private companion object {
    val INSTANCE_COLUMNS =
      arrayOf(
        CalendarContract.Instances.EVENT_ID,
        CalendarContract.Instances.TITLE,
        CalendarContract.Instances.BEGIN,
        CalendarContract.Instances.END,
        CalendarContract.Instances.ALL_DAY,
        CalendarContract.Instances.EVENT_LOCATION,
        CalendarContract.Instances.DESCRIPTION,
        CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
      )
    val EVENT_COLUMNS =
      arrayOf(
        CalendarContract.Events._ID,
        CalendarContract.Events.TITLE,
        CalendarContract.Events.DTSTART,
        CalendarContract.Events.DTEND,
        CalendarContract.Events.ALL_DAY,
        CalendarContract.Events.EVENT_LOCATION,
        CalendarContract.Events.DESCRIPTION,
        CalendarContract.Events.CALENDAR_DISPLAY_NAME,
      )
  }
}
