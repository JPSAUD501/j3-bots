// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.Manifest
import android.content.ContentProviderOperation
import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.ContactsContract
import android.provider.ContactsContract.AggregationExceptions
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Note
import android.provider.ContactsContract.CommonDataKinds.Organization
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.CommonDataKinds.StructuredName
import android.provider.ContactsContract.Data
import android.provider.ContactsContract.RawContacts
import org.json.JSONArray
import org.json.JSONObject

/**
 * The phone's contacts, through Android's contacts provider. A contact is
 * what the phone shows as one, joined from the entries each account and app
 * syncs to it. A new one is kept on the phone itself. A change goes to the
 * contact's own entry: one kept on the phone, or in an account the phone
 * writes back to; when it has none, as a contact only a messaging app syncs,
 * to a new entry on the phone, joined to it. So what another app syncs stays
 * as that app has it.
 */
internal class ContactsAbility(private val context: Context) {
  private val resolver = context.contentResolver

  fun search(query: String, limit: Int): JSONObject {
    context.require(Manifest.permission.READ_CONTACTS)
    val ids = LinkedHashSet<Long>()
    val encoded = Uri.encode(query)
    // By name, then by number, by address and by company: each match once, in that order.
    collect(ids, limit, Uri.withAppendedPath(ContactsContract.Contacts.CONTENT_FILTER_URI, encoded), ContactsContract.Contacts._ID)
    collect(ids, limit, Uri.withAppendedPath(Phone.CONTENT_FILTER_URI, encoded), Phone.CONTACT_ID)
    collect(ids, limit, Uri.withAppendedPath(Email.CONTENT_FILTER_URI, encoded), Email.CONTACT_ID)
    if (ids.size < limit) {
      resolver
        .query(
          Data.CONTENT_URI,
          arrayOf(Data.CONTACT_ID),
          "${Data.MIMETYPE} = ? AND ${Organization.COMPANY} LIKE ?",
          arrayOf(Organization.CONTENT_ITEM_TYPE, "%$query%"),
          null,
        )
        ?.use { cursor -> while (cursor.moveToNext() && ids.size < limit) ids.add(cursor.getLong(0)) }
    }
    val contacts = JSONArray()
    for (id in ids) read(id)?.let(contacts::put)
    return JSONObject().put("contacts", contacts)
  }

  fun create(draft: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS)
    val operations =
      arrayListOf(
        ContentProviderOperation.newInsert(RawContacts.CONTENT_URI)
          .withValue(RawContacts.ACCOUNT_TYPE, null)
          .withValue(RawContacts.ACCOUNT_NAME, null)
          .build(),
      )
    operations += rows(BACK_REFERENCE, draft)
    val results = resolver.applyBatch(ContactsContract.AUTHORITY, operations)
    val rawId =
      results.firstOrNull()?.uri?.let(ContentUris::parseId)
        ?: throw CallFailed(CallFailed.FAILED, "The phone did not keep the contact.")
    return JSONObject().put("contact", read(contactOf(rawId)) ?: throw CallFailed(CallFailed.FAILED))
  }

  fun update(id: String, changes: JSONObject): JSONObject {
    context.require(Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS)
    val contactId = id.toLongOrNull() ?: throw CallFailed(CallFailed.NOT_FOUND)
    val entries = entriesOf(contactId)
    val first = entries.firstOrNull() ?: throw CallFailed(CallFailed.NOT_FOUND)
    val own = entries.filter { it.own }.minByOrNull { if (it.accountType == null) 0 else 1 }
    if (own == null) return JSONObject().put("contact", joined(first.id, changes))
    val rawId = own.id
    val operations = ArrayList<ContentProviderOperation>()
    // Each kind given takes the place of what the entry had of it.
    for ((key, mimeType) in KINDS) {
      if (!changes.has(key)) continue
      operations +=
        ContentProviderOperation.newDelete(Data.CONTENT_URI)
          .withSelection("${Data.RAW_CONTACT_ID} = ? AND ${Data.MIMETYPE} = ?", arrayOf(rawId.toString(), mimeType))
          .build()
    }
    operations += rows(rawId, changes)
    resolver.applyBatch(ContactsContract.AUTHORITY, operations)
    return JSONObject().put("contact", read(contactId) ?: throw CallFailed(CallFailed.NOT_FOUND))
  }

  /** One entry of a contact, as an account or an app keeps it. */
  private class Entry(val id: Long, val accountType: String?, val own: Boolean)

  /**
   * The contact's entries, oldest first, each marked `own` when a change may
   * go to it: kept on the phone, or in an account whose contacts the phone
   * writes back to; not one an app syncs and only reads, as a messaging app's.
   */
  private fun entriesOf(contactId: Long): List<Entry> {
    val onlyRead =
      ContentResolver.getSyncAdapterTypes()
        .filter { it.authority == ContactsContract.AUTHORITY && !it.supportsUploading() }
        .map { it.accountType }
        .toSet()
    val entries = ArrayList<Entry>()
    resolver
      .query(
        RawContacts.CONTENT_URI,
        arrayOf(RawContacts._ID, RawContacts.ACCOUNT_TYPE, RawContacts.RAW_CONTACT_IS_READ_ONLY),
        "${RawContacts.CONTACT_ID} = ? AND ${RawContacts.DELETED} = 0",
        arrayOf(contactId.toString()),
        "${RawContacts._ID} ASC",
      )
      ?.use { cursor ->
        while (cursor.moveToNext()) {
          val accountType = cursor.getString(1)
          val own = cursor.getInt(2) == 0 && (accountType == null || accountType !in onlyRead)
          entries += Entry(cursor.getLong(0), accountType, own)
        }
      }
    return entries
  }

  /**
   * A new entry on the phone with `changes`, joined to the contact of the
   * entry `rawId`, whose own entries are all another app's; the contact as
   * the phone now shows it.
   */
  private fun joined(rawId: Long, changes: JSONObject): JSONObject {
    val operations =
      arrayListOf(
        ContentProviderOperation.newInsert(RawContacts.CONTENT_URI)
          .withValue(RawContacts.ACCOUNT_TYPE, null)
          .withValue(RawContacts.ACCOUNT_NAME, null)
          .build(),
      )
    operations += rows(BACK_REFERENCE, changes)
    operations +=
      ContentProviderOperation.newUpdate(AggregationExceptions.CONTENT_URI)
        .withValue(AggregationExceptions.TYPE, AggregationExceptions.TYPE_KEEP_TOGETHER)
        .withValue(AggregationExceptions.RAW_CONTACT_ID1, rawId)
        .withValueBackReference(AggregationExceptions.RAW_CONTACT_ID2, 0)
        .build()
    resolver.applyBatch(ContactsContract.AUTHORITY, operations)
    return read(contactOf(rawId)) ?: throw CallFailed(CallFailed.NOT_FOUND)
  }

  private fun collect(ids: MutableSet<Long>, limit: Int, uri: Uri, column: String) {
    if (ids.size >= limit) return
    resolver.query(uri, arrayOf(column), null, null, null)?.use { cursor ->
      while (cursor.moveToNext() && ids.size < limit) ids.add(cursor.getLong(0))
    }
  }

  /** The data rows of `draft` for the entry `rawId`, or for the one inserted first in the batch. */
  private fun rows(rawId: Long, draft: JSONObject): List<ContentProviderOperation> {
    fun row(mimeType: String) =
      ContentProviderOperation.newInsert(Data.CONTENT_URI).apply {
        if (rawId == BACK_REFERENCE) withValueBackReference(Data.RAW_CONTACT_ID, 0)
        else withValue(Data.RAW_CONTACT_ID, rawId)
        withValue(Data.MIMETYPE, mimeType)
      }
    val operations = ArrayList<ContentProviderOperation>()
    draft.text("name")?.let {
      operations += row(StructuredName.CONTENT_ITEM_TYPE).withValue(StructuredName.DISPLAY_NAME, it).build()
    }
    draft.optJSONArray("phones")?.let { numbers ->
      for (i in 0 until numbers.length()) {
        operations +=
          row(Phone.CONTENT_ITEM_TYPE).withValue(Phone.NUMBER, numbers.getString(i)).withValue(Phone.TYPE, Phone.TYPE_MOBILE).build()
      }
    }
    draft.optJSONArray("emails")?.let { addresses ->
      for (i in 0 until addresses.length()) {
        operations +=
          row(Email.CONTENT_ITEM_TYPE).withValue(Email.ADDRESS, addresses.getString(i)).withValue(Email.TYPE, Email.TYPE_OTHER).build()
      }
    }
    draft.text("organization")?.takeIf { it.isNotBlank() }?.let {
      operations += row(Organization.CONTENT_ITEM_TYPE).withValue(Organization.COMPANY, it).build()
    }
    draft.text("note")?.takeIf { it.isNotBlank() }?.let {
      operations += row(Note.CONTENT_ITEM_TYPE).withValue(Note.NOTE, it).build()
    }
    return operations
  }

  private fun contactOf(rawId: Long): Long =
    resolver
      .query(ContentUris.withAppendedId(RawContacts.CONTENT_URI, rawId), arrayOf(RawContacts.CONTACT_ID), null, null, null)
      ?.use { cursor -> if (cursor.moveToFirst()) cursor.getLong(0) else null }
      ?: throw CallFailed(CallFailed.FAILED, "The phone did not keep the contact.")

  /** The contact as the phone shows it, or null when there is none of that id. */
  private fun read(id: Long): JSONObject? {
    val name =
      resolver
        .query(ContentUris.withAppendedId(ContactsContract.Contacts.CONTENT_URI, id), arrayOf(ContactsContract.Contacts.DISPLAY_NAME), null, null, null)
        ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0).orEmpty() else null }
        ?: return null
    val phones = JSONArray()
    val emails = JSONArray()
    var organization: String? = null
    var note: String? = null
    resolver
      .query(
        Data.CONTENT_URI,
        arrayOf(Data.MIMETYPE, Data.DATA1, Data.DATA2, Data.DATA3),
        "${Data.CONTACT_ID} = ?",
        arrayOf(id.toString()),
        null,
      )
      ?.use { cursor ->
        while (cursor.moveToNext()) {
          val value = cursor.getString(1) ?: continue
          val type = if (cursor.isNull(2)) 0 else cursor.getInt(2)
          val custom = cursor.getString(3)
          when (cursor.getString(0)) {
            Phone.CONTENT_ITEM_TYPE ->
              if (phones.length() < MAX_VALUES) phones.put(JSONObject().put("number", value.cut(MAX_TITLE)).put("label", labelOf(Phone.getTypeLabel(context.resources, type, custom))))
            Email.CONTENT_ITEM_TYPE ->
              if (emails.length() < MAX_VALUES) emails.put(JSONObject().put("address", value.cut(MAX_TITLE)).put("label", labelOf(Email.getTypeLabel(context.resources, type, custom))))
            Organization.CONTENT_ITEM_TYPE -> if (organization == null) organization = value.cut(MAX_NAME)
            Note.CONTENT_ITEM_TYPE -> if (note == null && value.isNotBlank()) note = value.cut(MAX_NOTES)
          }
        }
      }
    return JSONObject()
      .put("id", id.toString())
      .put("name", name.cut(MAX_NAME))
      .put("phones", phones)
      .put("emails", emails)
      .put("organization", nullable(organization))
      .put("note", nullable(note))
  }

  private fun labelOf(label: CharSequence?): Any = nullable(label?.toString()?.ifBlank { null }?.cut(MAX_NAME))

  private companion object {
    /** The entry the same batch inserts first, in place of an id it does not have yet. */
    const val BACK_REFERENCE = -1L

    /** The most numbers, and the most addresses, a contact answers with: as many as a change takes. */
    const val MAX_VALUES = 20

    /** The draft's fields that each are a kind of data row, by key. */
    val KINDS =
      listOf(
        "name" to StructuredName.CONTENT_ITEM_TYPE,
        "phones" to Phone.CONTENT_ITEM_TYPE,
        "emails" to Email.CONTENT_ITEM_TYPE,
        "organization" to Organization.CONTENT_ITEM_TYPE,
        "note" to Note.CONTENT_ITEM_TYPE,
      )
  }
}
