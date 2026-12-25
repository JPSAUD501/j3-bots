// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.crashnotes

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * Watches from the process's start: the phone's link and the widget can run,
 * and fail, with no JavaScript to load the module. Expo finds it by the end of
 * its name.
 */
class CrashNotesPackage : Package {
  override fun createApplicationLifecycleListeners(
    context: Context
  ): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) {
          CrashNotes.watch(application)
          AppStart.watch(application)
        }
      }
    )
}
