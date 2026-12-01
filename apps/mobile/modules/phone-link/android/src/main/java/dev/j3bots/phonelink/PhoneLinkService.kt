// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.app.AlarmManager
import android.app.NotificationManager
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
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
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
 * turns it off, saying goodbye so the server stops keeping notifications for
 * the phone (`GoodbyeJob` says it later when it cannot now), and for good
 * when the server no longer knows the phone. Until the config is read, as
 * the service starts, nothing dials.
 *
 * A `call` from the server, for something a bot asked to use on the phone
 * (`Abilities`), runs on threads of its own, with the phone held awake until
 * it is answered on the link it came on.
 *
 * With `messaging` on both sides (decision 0147), a message shows in its
 * conversation's notification (`Conversations`), on `NoticeThread`, which
 * may fetch a face first: the server hears `received` once it shows. The
 * replies and reads the person made in notifications go once the server's
 * `welcome` names `messaging`, and again on each link until it answers.
 */
class PhoneLinkService : Service() {
  private lateinit var thread: HandlerThread
  private lateinit var handler: Handler
  private lateinit var store: LinkStore
  private lateinit var notices: Notices
  private lateinit var conversations: Conversations
  private lateinit var wakeLock: PowerManager.WakeLock
  private lateinit var abilities: Abilities
  private lateinit var calls: ExecutorService
  private lateinit var callLock: PowerManager.WakeLock
  private var config: LinkConfig? = null
  private var socket: WebSocket? = null
  private var connected = false
  /** The server of this link named `messaging` in its `welcome`. */
  private var serverMessaging = false
  /** The replies said on this link, which says each once: the server answers it there. */
  private val repliesSaid = mutableSetOf<String>()
  private var foreground = false
  private var attempt = 0
  /** The person turned the link off: say goodbye, then end. */
  private var leaving = false
  private val redial = Runnable { dial() }
  private val unanswered = Runnable { socket?.cancel() }
  /** The goodbye did not get through in time: it is said later. */
  private val leave = Runnable {
    GoodbyeJob.schedule(this)
    finish()
  }

  private val network =
    object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        handler.post {
          when {
            // The connection may have stayed on the network that went: a ping finds out.
            connected -> ping()
            config != null && !leaving -> {
              attempt = 0
              dial()
            }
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
    conversations = Conversations(this)
    wakeLock =
      getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "j3bots:phone-link")
        .apply { setReferenceCounted(false) }
    abilities = Abilities(this)
    calls = Executors.newFixedThreadPool(CALL_THREADS)
    callLock =
      getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "j3bots:phone-call")
    getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network, handler)
    running = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      val ongoing = notices.ongoing(config, connected)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(Notices.ONGOING_ID, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(Notices.ONGOING_ID, ongoing)
      }
      foreground = true
    } catch (_: RuntimeException) {
      // Android refused it now (the app may not start one from the background).
      // A link already up stays up; otherwise the next start, from the app, a
      // restart or an update, tries again.
      if (!foreground) {
        stopSelf()
        return START_NOT_STICKY
      }
    }
    val action = intent?.action
    handler.post {
      when (action) {
        ACTION_LEAVE -> goodbye()
        else -> refresh()
      }
    }
    return START_STICKY
  }

  override fun onDestroy() {
    running = null
    handler.removeCallbacksAndMessages(null)
    cancelPing()
    getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
    socket?.cancel()
    socket = null
    if (wakeLock.isHeld) wakeLock.release()
    LinkState.set(LinkState.Status.OFF)
    calls.shutdownNow()
    thread.quitSafely()
    super.onDestroy()
  }

  /** Reads the config again: dials its server, or says hello again in a language changed since. */
  private fun refresh() {
    if (leaving) return
    // Off, or a token this phone can no longer read: the page asks to turn it on again.
    val next = store.read() ?: return finish()
    val previous = config
    config = next
    notices.nameChannels(next)
    val sameServer =
      previous != null &&
        previous.server == next.server &&
        previous.token == next.token &&
        previous.deviceId == next.deviceId
    val heard =
      previous != null && previous.language == next.language && (previous.words == null) == (next.words == null)
    when {
      socket == null || !sameServer -> dial()
      // A language chosen since, or the words a conversation's notification
      // needs, from an app that updated: `messaging` is named from now on.
      connected && !heard -> {
        socket?.send(LinkClient.hello(next.language, next.words != null))
        flush()
      }
    }
    showOngoing()
  }

  private fun dial() {
    handler.removeCallbacks(redial)
    val current = config ?: return
    socket?.cancel()
    connected = false
    serverMessaging = false
    repliesSaid.clear()
    LinkState.set(LinkState.Status.CONNECTING)
    showOngoing()
    socket = LinkClient.dial(current.server, current.token, Listener()) ?: return finish()
    schedulePing()
  }

  /** The alarm's ping, with the phone held awake until it is answered or given up on. */
  private fun alarmed() {
    wakeLock.acquire(AWAKE_MILLIS)
    handler.post { ping() }
  }

  private fun ping() {
    if (leaving) return
    schedulePing()
    if (!connected) {
      if (socket == null) dial()
      if (socket == null && wakeLock.isHeld) wakeLock.release()
      return
    }
    socket?.send(LinkClient.PING)
    handler.removeCallbacks(unanswered)
    handler.postDelayed(unanswered, ANSWER_MILLIS)
  }

  /**
   * The person turned the link off. Its config goes at once, and nothing
   * more shows; the goodbye, with the token it needs, is kept until the
   * server hears it: now, on the link that is up, or later (`GoodbyeJob`).
   */
  private fun goodbye() {
    if (leaving) return
    leaving = true
    val current = config ?: store.read()
    store.clear()
    if (current == null) return finish()
    GoodbyeJob.cancel(this)
    if (!store.holdGoodbye(current)) return finish()
    if (connected) {
      handler.postDelayed(leave, GOODBYE_MILLIS)
      socket?.send(LinkClient.BYE)
    } else {
      leave.run()
    }
  }

  private fun finish() {
    handler.removeCallbacksAndMessages(null)
    cancelPing()
    socket?.cancel()
    socket = null
    connected = false
    LinkState.set(LinkState.Status.OFF)
    if (wakeLock.isHeld) wakeLock.release()
    stopForeground(STOP_FOREGROUND_REMOVE)
    foreground = false
    stopSelf()
  }

  private fun showOngoing() {
    if (!foreground) return
    getSystemService(NotificationManager::class.java).notify(Notices.ONGOING_ID, notices.ongoing(config, connected))
  }

  private fun scheduled(): PendingIntent =
    PendingIntent.getBroadcast(
      this,
      0,
      Intent(this, PingReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

  private fun schedulePing() {
    val at = SystemClock.elapsedRealtime() + TimeUnit.SECONDS.toMillis(PING_SECONDS)
    getSystemService(AlarmManager::class.java)
      .setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, scheduled())
  }

  private fun cancelPing() {
    getSystemService(AlarmManager::class.java).cancel(scheduled())
  }

  /** Both sides take a conversation's notifications: the server said so, and the app gave their words. */
  private fun messaging(): Boolean = serverMessaging && config?.words != null

  /**
   * Says what the person did in notifications that the server has not heard
   * (`LinkStore.outbox`), on a link whose server takes it, and only what was
   * done under this link's pairing: what another left goes unsaid. A reply
   * stays until the server answers it, said once on each link; a read is
   * said once.
   */
  private fun flush() {
    val link = socket ?: return
    val deviceId = config?.deviceId ?: return
    if (!connected || !messaging() || leaving) return
    val kept = store.outbox()
    val outbox = kept.of(deviceId)
    if (outbox != kept) store.withOutbox { now -> now.of(deviceId) to Unit }
    for (reply in outbox.replies) {
      if (reply.id in repliesSaid) continue
      if (link.send(LinkClient.reply(reply))) repliesSaid.add(reply.id)
    }
    val said = outbox.reads.filter { link.send(LinkClient.read(it)) }
    if (said.isNotEmpty()) {
      store.withOutbox { now -> now.copy(reads = now.reads.filter { read -> read !in said }) to Unit }
    }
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
    connected = false
    serverMessaging = false
    repliesSaid.clear()
    handler.removeCallbacks(unanswered)
    if (wakeLock.isHeld) wakeLock.release()
    val revoked = answer == LinkClient.HTTP_UNAUTHORIZED || code == LinkClient.CLOSE_REVOKED
    when {
      leaving -> {
        // Heard, or nothing is kept there to say it to; otherwise it is said later.
        if (code == LinkClient.NORMAL_CLOSURE || revoked) store.clearGoodbye() else GoodbyeJob.schedule(this)
        finish()
      }
      // The server no longer knows this phone: the link stays off until the app turns it on again.
      revoked -> {
        store.clear()
        notices.clear()
        finish()
      }
      // The server speaks another version of the link, or one from before
      // it, which has no such route: it stays on, and the update of the app
      // or of the server brings it back as the app next starts it.
      code == LinkClient.CLOSE_VERSION || answer == LinkClient.HTTP_NOT_FOUND -> finish()
      else -> retry()
    }
  }

  /**
   * Does what the server asked, with the abilities on now, and answers on
   * the link it came on; a link gone meanwhile hears nothing, and the server
   * tells the bot so.
   */
  private fun answer(webSocket: WebSocket, id: String, request: JSONObject) {
    val on = store.abilities()
    callLock.acquire(CALL_AWAKE_MILLIS)
    try {
      calls.execute {
        try {
          webSocket.send(abilities.answer(id, request, on))
        } finally {
          if (callLock.isHeld) callLock.release()
        }
      }
    } catch (_: RejectedExecutionException) {
      // The service is ending.
      if (callLock.isHeld) callLock.release()
    }
  }

  private inner class Listener : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
      handler.post {
        if (webSocket !== socket) return@post
        val current = config ?: return@post
        connected = true
        attempt = 0
        webSocket.send(LinkClient.hello(current.language, current.words != null))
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
          "welcome" -> {
            val features = frame.optJSONArray("features")
            val named = features != null && (0 until features.length()).any { features.optString(it) == LinkClient.MESSAGING }
            serverMessaging = named
            flush()
          }
          "notify" -> {
            val current = config ?: return@post
            val id = frame.optString("id")
            // Turned off: nothing more shows, though the server sent it before it heard.
            val off = leaving
            val actions = messaging()
            if (frame.has("message") && current.words != null) {
              NoticeThread.post {
                if (!off && !conversations.show(current, frame, actions)) notices.show(current, frame)
                // Said even of one that could not be read: it never will be.
                if (id.isNotEmpty()) webSocket.send(LinkClient.received(id))
              }
              return@post
            }
            if (!off) notices.show(current, frame)
            // Said even of one that could not be read: it never will be.
            if (id.isNotEmpty()) webSocket.send(LinkClient.received(id))
          }
          "dismiss" -> {
            val id = frame.optString("id")
            val target = Target.of(frame.optJSONObject("target"))
            val through = frame.optLong("through", -1)
            val current = config
            NoticeThread.post {
              if (target != null && through >= 0) conversations.dismiss(current, target, through)
              if (id.isNotEmpty()) webSocket.send(LinkClient.received(id))
            }
          }
          "replied" -> {
            val id = frame.optString("id")
            store.withOutbox { outbox -> outbox.withoutReply(id) to Unit }
          }
          "unsent" -> {
            val id = frame.optString("id")
            val gone = frame.optString("reason") == "gone"
            val reply = store.withOutbox { outbox -> outbox.withoutReply(id) to outbox.replies.firstOrNull { it.id == id } }
            val current = config
            if (reply != null && current != null) NoticeThread.post { conversations.unsent(current, reply, gone) }
          }
          "call" -> {
            val id = frame.optString("id")
            val request = frame.optJSONObject("request")
            if (leaving || id.isEmpty() || request == null) return@post
            answer(webSocket, id, request)
          }
        }
      }
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      webSocket.close(LinkClient.NORMAL_CLOSURE, null)
    }

    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
      handler.post { if (webSocket === socket) ended(code, answer = null) }
    }

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
      handler.post { if (webSocket === socket) ended(null, answer = response?.code) }
    }
  }

  companion object {
    private const val ACTION_LEAVE = "dev.j3bots.phonelink.LEAVE"
    /** PHONE_PING_SECONDS in packages/contracts. */
    private const val PING_SECONDS = 180L
    private const val ANSWER_MILLIS = 20_000L
    private const val AWAKE_MILLIS = 30_000L
    private const val GOODBYE_MILLIS = 10_000L
    private const val MAX_BACKOFF_MILLIS = 5 * 60_000L
    /** Calls run side by side, so a slow one (a location fix) does not hold the next. */
    private const val CALL_THREADS = 2
    /** Past the server's wait for an answer. */
    private const val CALL_AWAKE_MILLIS = 30_000L

    /** The service while it runs, in this process, for the ping alarm (`PingReceiver`). */
    @Volatile private var running: PhoneLinkService? = null

    /** Pings on the running link; false when no service runs. */
    fun pingFromAlarm(): Boolean {
      val service = running ?: return false
      service.alarmed()
      return true
    }

    /**
     * Has the running link say what the person just did in a notification,
     * or starts it, which says it once its server answers.
     */
    fun flush(context: Context) {
      val service = running ?: return start(context)
      service.handler.post { service.flush() }
    }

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
