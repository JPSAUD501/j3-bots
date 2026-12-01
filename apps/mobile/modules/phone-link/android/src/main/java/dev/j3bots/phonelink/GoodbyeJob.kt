// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/**
 * Says the goodbye of a link turned off while the server could not be
 * reached, once a network can carry it, again after a restart of the phone:
 * until the server hears it, it keeps the phone's notifications and counts
 * the phone as reachable. Done when the server closes after the goodbye, or
 * no longer knows the device or the link; otherwise Android runs it again,
 * later each time.
 */
class GoodbyeJob : JobService() {
  private var socket: WebSocket? = null

  override fun onStartJob(params: JobParameters): Boolean {
    val store = LinkStore(this)
    val goodbye = store.goodbye() ?: return false
    socket =
      LinkClient.dial(
        goodbye.server,
        goodbye.token,
        object : WebSocketListener() {
          override fun onOpen(webSocket: WebSocket, response: Response) {
            // Only to say goodbye: it takes no notification, so it names no feature.
            webSocket.send(LinkClient.hello(goodbye.language, messaging = false))
            webSocket.send(LinkClient.BYE)
          }

          override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(LinkClient.NORMAL_CLOSURE, null)
          }

          override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            // Heard, or never to be: the device was revoked, or the server speaks another version.
            val done =
              code == LinkClient.NORMAL_CLOSURE || code == LinkClient.CLOSE_REVOKED || code == LinkClient.CLOSE_VERSION
            if (done) store.clearGoodbye()
            jobFinished(params, !done)
          }

          override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            // Not known there, or no such route: nothing is kept there to say goodbye to.
            val gone =
              response?.code == LinkClient.HTTP_UNAUTHORIZED || response?.code == LinkClient.HTTP_NOT_FOUND
            if (gone) store.clearGoodbye()
            jobFinished(params, !gone)
          }
        },
      )
    if (socket == null) {
      store.clearGoodbye()
      return false
    }
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    socket?.cancel()
    socket = null
    return true
  }

  companion object {
    private const val JOB_ID = 4_410
    private const val BACKOFF_MILLIS = 30_000L

    /** Says the kept goodbye once a network can carry it. */
    fun schedule(context: Context) {
      val job =
        JobInfo.Builder(JOB_ID, ComponentName(context, GoodbyeJob::class.java))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
          .setPersisted(true)
          .setBackoffCriteria(BACKOFF_MILLIS, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
          .build()
      context.getSystemService(JobScheduler::class.java).schedule(job)
    }

    /** No goodbye to say: the link is on again, or the pairing ended. */
    fun cancel(context: Context) {
      context.getSystemService(JobScheduler::class.java).cancel(JOB_ID)
      LinkStore(context).clearGoodbye()
    }
  }
}
