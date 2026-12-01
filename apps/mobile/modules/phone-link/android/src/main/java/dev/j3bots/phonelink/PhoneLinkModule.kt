// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** The words of a conversation's notification (`MessagingWords`). */
class WordsRecord : Record {
  @Field val reply: String = ""
  @Field val markRead: String = ""
  @Field val you: String = ""
  @Field val newMessagesOne: String = ""
  @Field val newMessagesOther: String = ""
  @Field val notSent: String = ""
  @Field val notSentGone: String = ""
  @Field val notSentRefused: String = ""

  fun words() =
    MessagingWords(
      reply = reply,
      markRead = markRead,
      you = you,
      newMessagesOne = newMessagesOne,
      newMessagesOther = newMessagesOther,
      notSent = notSent,
      notSentGone = notSentGone,
      notSentRefused = notSentRefused,
    )
}

/** What `link` and `update` take (src/platform/phoneLink.ts). */
class ConfigRecord : Record {
  @Field val server: String = ""
  @Field val token: String = ""
  @Field val deviceId: String = ""
  @Field val scheme: String = ""
  @Field val language: String = ""
  @Field val channels: Map<String, String> = emptyMap()
  @Field val ongoingChannel: String = ""
  @Field val connectedTitle: String = ""
  @Field val connectingTitle: String = ""
  @Field val words: WordsRecord? = null

  fun config() =
    LinkConfig(
      server = server,
      token = token,
      deviceId = deviceId,
      scheme = scheme,
      language = language,
      channels = channels,
      ongoingChannel = ongoingChannel,
      connectedTitle = connectedTitle,
      connectingTitle = connectingTitle,
      words = words?.words(),
    )
}

/**
 * The link's side in Kotlin (src/platform/phoneLink.ts): turning it on and
 * off, where it stands, what bots may use over it, and what keeps it going
 * on this phone, Android's battery optimization and its notifications setting.
 */
class PhoneLinkModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val changed: () -> Unit = { sendEvent("onStatus", status()) }

  /** Where the link stands; `unreadable` while it is on with a token this phone can no longer read. */
  private fun status(): Map<String, Any?> {
    val store = LinkStore(context)
    val on = store.isOn()
    return mapOf(
      "on" to on,
      "status" to if (on && store.read() == null) UNREADABLE else LinkState.status.wire,
      "since" to LinkState.since?.toDouble(),
    )
  }

  override fun definition() = ModuleDefinition {
    Name("J3PhoneLink")

    /** Where the link stands changed: `{ on, status, since }`, as `status` says it. */
    Events("onStatus")

    OnStartObserving("onStatus") { LinkState.listen(changed) }

    OnStopObserving("onStatus") { LinkState.unlisten(changed) }

    /**
     * Turns the link on with `config`, or gives a link that is on a config
     * changed since; a goodbye still to say is not said. False when the
     * token could not be kept on this phone: the link stays off.
     */
    Function("link") { config: ConfigRecord ->
      GoodbyeJob.cancel(context)
      if (!LinkStore(context).write(config.config())) return@Function false
      PhoneLinkService.start(context)
      true
    }

    /** Gives the link `config` only while it is on, starting it if Android ended it. */
    Function("update") { config: ConfigRecord ->
      val store = LinkStore(context)
      if (store.read() != null && store.write(config.config())) PhoneLinkService.start(context)
    }

    /**
     * Turns the link off: it says goodbye to the server, now or once it can.
     * A link whose token cannot be read has no way to: it is only forgotten.
     */
    Function("unlink") {
      val store = LinkStore(context)
      if (store.read() != null) PhoneLinkService.leave(context) else store.clear()
      sendEvent("onStatus", status())
    }

    /**
     * Turns the link off for a pairing that ended, with the notifications
     * it showed: the server already forgot the phone.
     */
    Function("forget") {
      GoodbyeJob.cancel(context)
      LinkStore(context).clear()
      context.stopService(Intent(context, PhoneLinkService::class.java))
      context.getSystemService(NotificationManager::class.java).cancelAll()
    }

    /**
     * What the person keeps on here for bots to use over the link, by
     * `PhoneAbility`: a call for any other is answered `off`. The server
     * keeps which bots may use each (`phone.setAbility`).
     */
    Function("setAbilities") { abilities: List<String> -> LinkStore(context).setAbilities(abilities.toSet()) }

    /**
     * `{ on, status, since }`: whether the link is on, and `off`,
     * `connecting`, `connected` since `since`, or `unreadable`.
     */
    Function("status") { status() }

    /** Whether Android leaves the app out of its battery optimization, which keeps the link alive. */
    Function("batteryExempt") {
      context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)
    }

    /** Asks the person, in Android's own dialog, to let the app run unoptimized. */
    @SuppressLint("BatteryLife")
    Function("askBatteryExemption") {
      val intent =
        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    /** Whether notifications are allowed for the app in Android's settings. */
    Function("notificationsAllowed") {
      context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
    }
  }

  private companion object {
    const val UNREADABLE = "unreadable"
  }
}
