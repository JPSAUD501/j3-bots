// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.appnightmode

import android.app.UiModeManager
import android.os.Build
import androidx.appcompat.app.AppCompatDelegate
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.appearance.AppearanceModule
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The app's side of its theme on Android.
 *
 * `set` takes the appearance the person chose. Android 12 and later keep it
 * for the app and draw its next splash screen in it, before any of the app's
 * code runs; without it, the splash follows the system's theme. Earlier
 * versions have no such setting.
 *
 * Each time the app comes to the front, it applies that choice again, then
 * has React Native read the theme. The choice lives in AppCompat's night mode,
 * which the app's JavaScript sets once, as it starts, and which expo-system-ui
 * sets back to the manifest's "follow the system" each time the main activity
 * is created. When Back closed the activity and the app came back in a new
 * one, with its JavaScript still running, nothing set it again, and the app
 * followed the system: light on a light phone, whatever the person chose. And
 * React Native hears of a change only from a running activity's
 * `onConfigurationChanged`: when the system's theme changed while the app was
 * away, nothing told it, and the app stayed in the old theme.
 * `onConfigurationChanged` tells the app only when the theme differs from the
 * one it last told it.
 */
class AppNightModeModule : Module() {
  /** The person's choice as AppCompat's night mode; null until the app says it. */
  @Volatile private var chosen: Int? = null

  override fun definition() = ModuleDefinition {
    Name("AppNightMode")

    Function("set") { appearance: String ->
      chosen =
        when (appearance) {
          "light" -> AppCompatDelegate.MODE_NIGHT_NO
          "dark" -> AppCompatDelegate.MODE_NIGHT_YES
          else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        }
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@Function
      val context = appContext.reactContext ?: return@Function
      val manager = context.getSystemService(UiModeManager::class.java) ?: return@Function
      manager.setApplicationNightMode(
        when (appearance) {
          "light" -> UiModeManager.MODE_NIGHT_NO
          "dark" -> UiModeManager.MODE_NIGHT_YES
          else -> UiModeManager.MODE_NIGHT_AUTO
        }
      )
    }

    OnActivityEntersForeground {
      // Before the activity draws, so it never shows in the other theme.
      val mode = chosen
      if (mode != null && AppCompatDelegate.getDefaultNightMode() != mode) {
        AppCompatDelegate.setDefaultNightMode(mode)
      }
      val activity = appContext.currentActivity ?: return@OnActivityEntersForeground
      val react = appContext.reactContext as? ReactContext ?: return@OnActivityEntersForeground
      react.getNativeModule(AppearanceModule::class.java)?.onConfigurationChanged(activity)
    }
  }
}
