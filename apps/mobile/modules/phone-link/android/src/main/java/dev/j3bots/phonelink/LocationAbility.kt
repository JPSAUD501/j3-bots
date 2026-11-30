// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * Where the phone is, through Android's own location service, with no
 * service of Google's: a new fix within `FIX_MILLIS`, or else the last one
 * the phone knows. The server asks with the app closed, so Android must let
 * the app know its location all the time.
 */
internal class LocationAbility(private val context: Context) {
  private val manager = context.getSystemService(LocationManager::class.java)

  @SuppressLint("MissingPermission")
  fun current(): JSONObject {
    requireAccess()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && !manager.isLocationEnabled) {
      throw CallFailed(CallFailed.UNAVAILABLE, "Location is turned off on the phone.")
    }
    val providers = manager.getProviders(true)
    val provider =
      PREFERRED.firstOrNull { it in providers }
        ?: throw CallFailed(CallFailed.UNAVAILABLE, "The phone has no way to find where it is now.")
    val location =
      fix(provider)
        ?: providers.mapNotNull { manager.getLastKnownLocation(it) }.maxByOrNull { it.time }
        ?: throw CallFailed(CallFailed.UNAVAILABLE, "The phone could not find where it is.")
    return JSONObject()
      .put("latitude", location.latitude)
      .put("longitude", location.longitude)
      .put("accuracyMeters", if (location.hasAccuracy()) location.accuracy.toDouble() else JSONObject.NULL)
      .put("at", Moments.format(location.time))
  }

  private fun requireAccess() {
    val granted = { permission: String -> context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED }
    val located = granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)
    val always = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    if (!located) throw CallFailed(CallFailed.PERMISSION)
    if (!always) throw CallFailed(CallFailed.PERMISSION, "The phone lets the app know its location only while it is open.")
  }

  /** A new fix from `provider`, waited for on this thread, or null when none came in time. */
  @SuppressLint("MissingPermission")
  private fun fix(provider: String): Location? {
    val came = CountDownLatch(1)
    var found: Location? = null
    val main = Handler(Looper.getMainLooper())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val cancel = CancellationSignal()
      manager.getCurrentLocation(provider, cancel, context.mainExecutor) { location ->
        found = location
        came.countDown()
      }
      if (!came.await(FIX_MILLIS, TimeUnit.MILLISECONDS)) cancel.cancel()
    } else {
      val listener =
        object : LocationListener {
          override fun onLocationChanged(location: Location) {
            found = location
            came.countDown()
          }

          @Deprecated("Called only before Android 10")
          override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

          override fun onProviderEnabled(provider: String) {}

          override fun onProviderDisabled(provider: String) {}
        }
      @Suppress("DEPRECATION")
      manager.requestSingleUpdate(provider, listener, Looper.getMainLooper())
      if (!came.await(FIX_MILLIS, TimeUnit.MILLISECONDS)) main.post { manager.removeUpdates(listener) }
    }
    return found
  }

  private companion object {
    /** How long the phone looks for a new fix: within the server's wait for the answer. */
    const val FIX_MILLIS = 12_000L

    /** Android's fused location first, from Android 12 on; then satellites, then the network. */
    val PREFERRED = listOf("fused", LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
  }
}
