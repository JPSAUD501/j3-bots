// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.net.Uri
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject

/** What the link and its goodbye share: one HTTP client, the route, and the frames (`packages/contracts`, phone.ts). */
internal object LinkClient {
  private const val LINK_PATH = "/api/phone/link"
  /** HTTP_PATHS.phoneFaces in packages/contracts. */
  private const val FACES_PATH = "/api/phone/faces"
  /** What PHONE_LINK_FEATURES names in packages/contracts. */
  const val MESSAGING = "messaging"
  /** MAX_MESSAGE_LENGTH in packages/contracts: the longest reply the server takes. */
  const val MAX_MESSAGE_LENGTH = 100_000
  /** A face is a PNG of PHONE_FACE_SIZE px a side: a few dozen KiB. Past this it is not one. */
  private const val MAX_FACE_BYTES = 1L shl 20
  /** PHONE_LINK_PROTOCOL_VERSION in packages/contracts. */
  private const val PROTOCOL = 1

  /** PHONE_CLOSE_CODES in packages/contracts, and the codes the link answers with. */
  const val CLOSE_REVOKED = 4401
  const val CLOSE_VERSION = 4426
  const val NORMAL_CLOSURE = 1000
  const val HTTP_UNAUTHORIZED = 401
  const val HTTP_NOT_FOUND = 404

  val PING: String = JSONObject().put("type", "ping").toString()
  val BYE: String = JSONObject().put("type", "bye").toString()

  /** No ping of its own, and no read timeout: the link pings. */
  private val client =
    OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()

  /** Faces are fetched while a notification waits for them: a server that does not answer is given up on. */
  private val faces = client.newBuilder().readTimeout(10, TimeUnit.SECONDS).callTimeout(15, TimeUnit.SECONDS).build()

  /** The link's `hello`, naming `messaging` when the app gave the words its notifications need. */
  fun hello(language: String, messaging: Boolean): String =
    JSONObject()
      .put("type", "hello")
      .put("protocol", PROTOCOL)
      .put("language", language)
      .put("features", JSONArray(if (messaging) listOf(MESSAGING) else emptyList()))
      .toString()

  fun reply(reply: Reply): String =
    JSONObject()
      .put("type", "reply")
      .put("id", reply.id)
      .put("target", reply.target.json())
      .put("text", reply.text)
      .put("readThrough", reply.readThrough)
      .toString()

  fun read(read: Read): String =
    JSONObject().put("type", "read").put("target", read.target.json()).put("through", read.through).toString()

  fun received(id: String): String = JSONObject().put("type", "received").put("id", id).toString()

  /**
   * The face of `target` as the server draws it, a PNG, with the key the
   * server names it by now (its ETag); null when it could not be had.
   */
  fun face(server: String, token: String, target: Target): Pair<ByteArray, String?>? {
    val kind = if (target.room) "room" else "bot"
    val request =
      try {
        Request.Builder()
          .url("$server$FACES_PATH/$kind/${Uri.encode(target.id)}")
          .header("Authorization", "Bearer $token")
          .build()
      } catch (_: IllegalArgumentException) {
        return null
      }
    return try {
      faces.newCall(request).execute().use { response ->
        val body = response.body
        if (!response.isSuccessful || body == null) return null
        // Read up to one byte past the most a face may be: one that long is not a face.
        val source = body.source()
        if (source.request(MAX_FACE_BYTES + 1)) return null
        source.buffer.readByteArray() to response.header("ETag")?.removePrefix("W/")?.trim('"')
      }
    } catch (_: IOException) {
      null
    }
  }

  /** Dials `server`'s link as the device whose token is `token`; null when `server` is no address. */
  fun dial(server: String, token: String, listener: WebSocketListener): WebSocket? {
    val request =
      try {
        Request.Builder()
          .url(server.replaceFirst(Regex("^http"), "ws") + LINK_PATH)
          .header("Authorization", "Bearer $token")
          .build()
      } catch (_: IllegalArgumentException) {
        return null
      }
    return client.newWebSocket(request, listener)
  }
}
