// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import org.json.JSONArray
import org.json.JSONObject

/** A conversation with a bot, or a room: `AppTarget` in packages/contracts. */
data class Target(val room: Boolean, val id: String) {
  /** The notification's tag, and its shortcut's id: `bot:<id>` as Direct Share's (`ShareShortcuts`), or `room:<id>`. */
  val key: String
    get() = (if (room) ROOM else BOT) + id

  /** The part of the app's links that names it. */
  val linkPath: String
    get() = (if (room) "room/" else "conversation/") + android.net.Uri.encode(id)

  fun json(): JSONObject =
    if (room) JSONObject().put("_tag", "room").put("roomId", id)
    else JSONObject().put("_tag", "conversation").put("botId", id)

  companion object {
    private const val BOT = "bot:"
    private const val ROOM = "room:"

    /** The target a frame names; null for anything else. */
    fun of(json: JSONObject?): Target? {
      if (json == null) return null
      val target =
        when (json.optString("_tag")) {
          "conversation" -> Target(room = false, id = json.optString("botId"))
          "room" -> Target(room = true, id = json.optString("roomId"))
          else -> return null
        }
      return target.takeIf { it.id.isNotEmpty() }
    }

    /** The target a notification's tag names. */
    fun ofKey(key: String?): Target? =
      when {
        key == null -> null
        key.startsWith(BOT) -> Target(room = false, id = key.removePrefix(BOT))
        key.startsWith(ROOM) -> Target(room = true, id = key.removePrefix(ROOM))
        else -> null
      }?.takeIf { it.id.isNotEmpty() }
  }
}

/**
 * A reply the person wrote in a notification: its command id, which the
 * server sends it once under however often it is said, the pairing whose
 * notification it was written in, which alone may send it, and the last
 * message the notification showed, which the server marks the conversation
 * read up to.
 */
data class Reply(val id: String, val deviceId: String, val target: Target, val text: String, val readThrough: Long)

/** Mark as read, in a notification of the pairing `deviceId`: the conversation, read up to `through`. */
data class Read(val deviceId: String, val target: Target, val through: Long)

/**
 * What the person did in notifications that the server has not heard yet
 * (`LinkStore.outbox`), each kept with the pairing it was done under.
 */
data class Outbox(val replies: List<Reply>, val reads: List<Read>) {
  fun withReply(reply: Reply): Outbox = copy(replies = replies.filter { it.id != reply.id } + reply)

  fun withoutReply(id: String): Outbox = copy(replies = replies.filter { it.id != id })

  /** A later read of the same conversation on the same pairing says all an earlier one did. */
  fun withRead(read: Read): Outbox {
    val same = { other: Read -> other.target == read.target && other.deviceId == read.deviceId }
    val earlier = reads.firstOrNull(same)
    val through = maxOf(read.through, earlier?.through ?: read.through)
    return copy(reads = reads.filterNot(same) + read.copy(through = through))
  }

  /** Only what was done under the pairing `deviceId`: nothing of another's is that server's to hear. */
  fun of(deviceId: String): Outbox =
    Outbox(replies.filter { it.deviceId == deviceId }, reads.filter { it.deviceId == deviceId })

  fun json(): JSONObject =
    JSONObject()
      .put(
        "replies",
        JSONArray(
          replies.map { reply ->
            JSONObject()
              .put("id", reply.id)
              .put("deviceId", reply.deviceId)
              .put("target", reply.target.json())
              .put("text", reply.text)
              .put("readThrough", reply.readThrough)
          },
        ),
      )
      .put(
        "reads",
        JSONArray(
          reads.map { read ->
            JSONObject().put("deviceId", read.deviceId).put("target", read.target.json()).put("through", read.through)
          },
        ),
      )

  companion object {
    val EMPTY = Outbox(emptyList(), emptyList())

    /** The outbox `json` kept, passing over what it cannot read. */
    fun of(json: JSONObject): Outbox {
      val replies = json.optJSONArray("replies") ?: JSONArray()
      val reads = json.optJSONArray("reads") ?: JSONArray()
      return Outbox(
        replies =
          (0 until replies.length()).mapNotNull { index ->
            val reply = replies.optJSONObject(index) ?: return@mapNotNull null
            val target = Target.of(reply.optJSONObject("target")) ?: return@mapNotNull null
            val id = reply.optString("id")
            val deviceId = reply.optString("deviceId")
            val readThrough = reply.optLong("readThrough", -1)
            if (id.isEmpty() || deviceId.isEmpty() || readThrough < 0) return@mapNotNull null
            Reply(id, deviceId, target, reply.optString("text"), readThrough)
          },
        reads =
          (0 until reads.length()).mapNotNull { index ->
            val read = reads.optJSONObject(index) ?: return@mapNotNull null
            val target = Target.of(read.optJSONObject("target")) ?: return@mapNotNull null
            val deviceId = read.optString("deviceId")
            val through = read.optLong("through", -1)
            if (deviceId.isEmpty() || through < 0) null else Read(deviceId, target, through)
          },
      )
    }
  }
}
