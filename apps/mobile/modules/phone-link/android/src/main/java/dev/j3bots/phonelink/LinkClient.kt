// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/** What the link and its goodbye share: one HTTP client, the route, and the frames (`packages/contracts`, phone.ts). */
internal object LinkClient {
  private const val LINK_PATH = "/api/phone/link"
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

  fun hello(language: String): String =
    JSONObject().put("type", "hello").put("protocol", PROTOCOL).put("language", language).toString()

  fun received(id: String): String = JSONObject().put("type", "received").put("id", id).toString()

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
