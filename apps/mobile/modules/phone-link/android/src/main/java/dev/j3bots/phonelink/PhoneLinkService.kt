// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONException
import org.json.JSONObject

/**
 * The phone's link to its server (decision 0128): a foreground service that
 * keeps one WebSocket open to `/api/phone/link`, which the server sends this
 * phone's notifications over while the app is closed.
 *
 * Everything runs on one thread of its own. The link says it is there every
 * `PING_SECONDS`, on an alarm that wakes the phone even while it dozes (at
 * most every nine minutes then), holding the phone awake only until the
 * server answers; one that does not answer in time is taken for gone. A link
 * that drops is dialed again at once when a network comes up, and otherwise
 * after a wait that doubles up to five minutes. It ends when the person
 * turns it off (saying goodbye, so the server stops keeping notifications for
 * the phone), and for good when the server no longer knows the phone.
 */
class PhoneLinkService : Service() {
  private lateinit var thread: HandlerThread
  private lateinit var handler: Handler
  private lateinit var store: LinkStore
  private lateinit var notices: Notices
  private lateinit var wakeLock: PowerManager.WakeLock
  private var config: LinkConfig? = null
  private var socket: WebSocket? = null
  private var connected = false
  private var attempt = 0
  /** The person turned the link off: say goodbye, then end. */
  private var leaving = false
  private val redial = Runnable { dial() }
  private val unanswered = Runnable { socket?.cancel() }
  private val leave = Runnable { finish() }

  private val network =
    object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        handler.post {
          if (connected) {
            // The connection may have stayed on the network that went: a ping finds out.
            ping()
          } else {
            attempt = 0
            dial()
          }
        }
      }
    }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    thread = HandlerThread("j3-phone-link").apply { start() }
    handler = Handler(thread.looper)
    store = LinkStore(this)
    notices = Notices(this)
    wakeLock =
      getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "j3bots:phone-link")
        .apply { setReferenceCounted(false) }
    getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network, handler)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.action
    // Awake until this is handled: an alarm keeps the phone awake only while it delivers.
    if (action == ACTION_PING) wakeLock.acquire(AWAKE_MILLIS)
    val current = config ?: store.read()
    try {
      val ongoing = notices.ongoing(current, connected)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(Notices.ONGOING_ID, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(Notices.ONGOING_ID, ongoing)
      }
    } catch (_: RuntimeException) {
      // Android refused it now (the app may not start one from the background):
      // the next start, from the app, a restart or an update, tries again.
      stopSelf()
      return START_NOT_STICKY
    }
    handler.post {
      when (action) {
        ACTION_PING -> ping()
        ACTION_LEAVE -> goodbye()
        else -> refresh()
      }
    }
    return START_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    cancelPing()
    getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
    socket?.cancel()
    socket = null
    if (wakeLock.isHeld) wakeLock.release()
    LinkState.set(LinkState.Status.OFF)
    thread.quitSafely()
    super.onDestroy()
  }

  /** Reads the config again: dials its server, or says hello again in a language changed since. */
  private fun refresh() {
    val next = store.read()
    if (next == null) return finish()
    val previous = config
    config = next
    notices.nameChannels(next)
    val sameServer =
      previous != null &&
        previous.server == next.server &&
        previous.token == next.token &&
        previous.deviceId == next.deviceId
    when {
      socket == null || !sameServer -> dial()
      connected && previous?.language != next.language -> socket?.send(hello(next))
    }
    showOngoing()
  }

  private fun dial() {
    handler.removeCallbacks(redial)
    val current = config ?: return finish()
    socket?.cancel()
    connected = false
    LinkState.set(LinkState.Status.CONNECTING)
    showOngoing()
    val url = current.server.replaceFirst(Regex("^http"), "ws") + LINK_PATH
    val request =
      try {
        Request.Builder().url(url).header("Authorization", "Bearer ${current.token}").build()
      } catch (_: IllegalArgumentException) {
        return finish()
      }
    socket = client.newWebSocket(request, Listener())
    schedulePing()
  }

  private fun ping() {
    schedulePing()
    if (!connected) {
      if (socket == null) dial()
      return
    }
    socket?.send(PING)
    handler.removeCallbacks(unanswered)
    handler.postDelayed(unanswered, ANSWER_MILLIS)
  }

  /** The person turned the link off: goodbye to the server if it can be reached soon, then the end. */
  private fun goodbye() {
    leaving = true
    config = config ?: store.read()
    store.clear()
    handler.postDelayed(leave, GOODBYE_MILLIS)
    if (connected) {
      socket?.send(BYE)
      socket?.close(NORMAL_CLOSURE, null)
    } else if (config != null) {
      dial()
    } else {
      finish()
    }
  }

  private fun finish() {
    handler.removeCallbacksAndMessages(null)
    cancelPing()
    socket?.cancel()
    socket = null
    connected = false
    LinkState.set(LinkState.Status.OFF)
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun showOngoing() {
    getSystemService(android.app.NotificationManager::class.java)
      .notify(Notices.ONGOING_ID, notices.ongoing(config, connected))
  }

  private fun scheduled(): PendingIntent {
    val intent = Intent(this, PhoneLinkService::class.java).setAction(ACTION_PING)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      PendingIntent.getForegroundService(this, 0, intent, flags)
    } else {
      PendingIntent.getService(this, 0, intent, flags)
    }
  }

  private fun schedulePing() {
    val at = SystemClock.elapsedRealtime() + TimeUnit.SECONDS.toMillis(PING_SECONDS)
    getSystemService(AlarmManager::class.java)
      .setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, scheduled())
  }

  private fun cancelPing() {
    getSystemService(AlarmManager::class.java).cancel(scheduled())
  }

  /** After a link that dropped: again when a network comes up, or after a wait that doubles. */
  private fun retry() {
    val afterMillis = backoff()
    connected = false
    LinkState.set(LinkState.Status.CONNECTING)
    showOngoing()
    handler.removeCallbacks(redial)
    handler.postDelayed(redial, afterMillis)
  }

  private fun backoff(): Long {
    val wait = minOf(MAX_BACKOFF_MILLIS, 1_000L shl minOf(attempt, 16))
    attempt += 1
    return wait
  }

  /** The link ended: closed with `code`, or failed with the HTTP status `answer` the server gave the upgrade. */
  private fun ended(code: Int?, answer: Int?) {
    socket = null
    handler.removeCallbacks(unanswered)
    if (wakeLock.isHeld) wakeLock.release()
    when {
      leaving -> finish()
      // The server no longer knows this phone: the link stays off until the app turns it on again.
      answer == HTTP_UNAUTHORIZED || code == CLOSE_REVOKED -> {
        store.clear()
        notices.clear()
        finish()
      }
      // The server speaks another version of the link, or one from before
      // it, which has no such route: it stays on, and the update of the app
      // or of the server brings it back as the app next starts it.
      code == CLOSE_VERSION || answer == HTTP_NOT_FOUND -> finish()
      else -> retry()
    }
  }

  private inner class Listener : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      handler.post {
        if (webSocket !== socket) return@post
        val current = config ?: return@post
        connected = true
        attempt = 0
        webSocket.send(hello(current))
        if (leaving) {
          webSocket.send(BYE)
          webSocket.close(NORMAL_CLOSURE, null)
          return@post
        }
        LinkState.set(LinkState.Status.CONNECTED)
        showOngoing()
      }
    }

    override fun onMessage(webSocket: WebSocket, text: String) {
      handler.post {
        if (webSocket !== socket) return@post
        val frame =
          try {
            JSONObject(text)
          } catch (_: JSONException) {
            return@post
          }
        when (frame.optString("type")) {
          "pong" -> {
            handler.removeCallbacks(unanswered)
            if (wakeLock.isHeld) wakeLock.release()
          }
          "notify" -> {
            val current = config ?: return@post
            val id = frame.optString("id")
            notices.show(current, frame)
            // Said even of one that could not be read: it never will be.
            if (id.isNotEmpty()) webSocket.send(JSONObject().put("type", "received").put("id", id).toString())
          }
        }
      }
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      webSocket.close(NORMAL_CLOSURE, null)
    }

    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
      handler.post { if (webSocket === socket) ended(code, answer = null) }
    }

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
      handler.post { if (webSocket === socket) ended(null, answer = response?.code) }
    }
  }

  companion object {
    private const val ACTION_PING = "dev.j3bots.phonelink.PING"
    private const val ACTION_LEAVE = "dev.j3bots.phonelink.LEAVE"
    private const val LINK_PATH = "/api/phone/link"
    /** PHONE_LINK_PROTOCOL_VERSION and PHONE_PING_SECONDS in packages/contracts. */
    private const val PROTOCOL = 1
    private const val PING_SECONDS = 180L
    /** PHONE_CLOSE_CODES in packages/contracts. */
    private const val CLOSE_REVOKED = 4401
    private const val CLOSE_VERSION = 4426
    private const val NORMAL_CLOSURE = 1000
    private const val HTTP_UNAUTHORIZED = 401
    private const val HTTP_NOT_FOUND = 404
    private const val ANSWER_MILLIS = 20_000L
    private const val AWAKE_MILLIS = 30_000L
    private const val GOODBYE_MILLIS = 10_000L
    private const val MAX_BACKOFF_MILLIS = 5 * 60_000L
    private val PING = JSONObject().put("type", "ping").toString()
    private val BYE = JSONObject().put("type", "bye").toString()

    /** One client for every link: no ping of its own, and no read timeout, for the link pings. */
    private val client =
      OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()

    private fun hello(config: LinkConfig): String =
      JSONObject().put("type", "hello").put("protocol", PROTOCOL).put("language", config.language).toString()

    /** Starts the link, or has it read its config again. */
    fun start(context: Context) = send(context, null)

    /** Turns the link off: it says goodbye to the server, then ends. */
    fun leave(context: Context) = send(context, ACTION_LEAVE)

    private fun send(context: Context, action: String?) {
      val intent = Intent(context, PhoneLinkService::class.java).setAction(action)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
        else context.startService(intent)
      } catch (_: RuntimeException) {
        // Not allowed now: the next start, from the app, a restart or an update, tries again.
      }
    }
  }
}
