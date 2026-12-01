// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONException
import org.json.JSONObject

/** What the link needs to dial its server and show what it sends, as the app gave it (`PhoneLinkModule.link`). */
data class LinkConfig(
  /** The server's origin, as http(s)://host[:port]. */
  val server: String,
  val token: String,
  val deviceId: String,
  /** The app's link scheme, which a tap on a notification opens the app through. */
  val scheme: String,
  /** The language the app shows, which the server words notifications in. */
  val language: String,
  /** Each kind of notification's channel name, by kind. */
  val channels: Map<String, String>,
  /** The ongoing notification's channel name, and its title while connected and while not. */
  val ongoingChannel: String,
  val connectedTitle: String,
  val connectingTitle: String,
  /**
   * The words of a conversation's notification (decision 0147), or null from
   * an app before them: the link then does not name `messaging`, and each
   * notification shows on its own, as before.
   */
  val words: MessagingWords?,
)

/** What a conversation's notification says beside what the server sent, in the app's language. */
data class MessagingWords(
  val reply: String,
  val markRead: String,
  /** The person, as their own replies show. */
  val you: String,
  /** How many messages a notification holds, where its words are not shown: `{count}` is the number. */
  val newMessagesOne: String,
  val newMessagesOther: String,
  /** A reply the server did not send: the title, and why, its bot or room gone or anything else. */
  val notSent: String,
  val notSentGone: String,
  val notSentRefused: String,
) {
  /** How many messages, in the form for `count`. */
  fun newMessages(count: Int): String = (if (count == 1) newMessagesOne else newMessagesOther).replace("{count}", "$count")

  fun json(): JSONObject =
    JSONObject()
      .put("reply", reply)
      .put("markRead", markRead)
      .put("you", you)
      .put("newMessagesOne", newMessagesOne)
      .put("newMessagesOther", newMessagesOther)
      .put("notSent", notSent)
      .put("notSentGone", notSentGone)
      .put("notSentRefused", notSentRefused)

  companion object {
    /** The words `json` kept; null when it holds none, as a config kept by an app before them. */
    fun of(json: JSONObject?): MessagingWords? =
      json?.let {
        MessagingWords(
          reply = it.getString("reply"),
          markRead = it.getString("markRead"),
          you = it.getString("you"),
          newMessagesOne = it.getString("newMessagesOne"),
          newMessagesOther = it.getString("newMessagesOther"),
          notSent = it.getString("notSent"),
          notSentGone = it.getString("notSentGone"),
          notSentRefused = it.getString("notSentRefused"),
        )
      }
  }
}

/** A goodbye the server has not heard yet: where to say it, and as which device. */
data class Goodbye(val server: String, val token: String, val language: String)

/**
 * The link's config, kept so the link starts again after a restart of the
 * phone or an update of the app, when no JavaScript runs, and a goodbye kept
 * until the server hears it. The device token is encrypted with a key in the
 * Android Keystore, which never leaves this phone: a copy of the app's files
 * restored elsewhere cannot read it, and the link then stays off.
 *
 * The Keystore fails in more ways than its API says, on some phones with a
 * runtime exception of the maker's own; every failure here is a token that
 * cannot be read or kept, never a crash.
 */
class LinkStore(context: Context) {
  private val context = context.applicationContext
  private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Whether the link is on: its config is kept, readable or not. */
  fun isOn(): Boolean = prefs.contains(KEY_CONFIG)

  /** The config while the link is on, or null while it is off or its token cannot be read. */
  fun read(): LinkConfig? {
    val stored = prefs.getString(KEY_CONFIG, null) ?: return null
    return guarded {
      val json = JSONObject(stored)
      val token = decrypt(json.getString("token"))
      val channels = json.getJSONObject("channels")
      LinkConfig(
        server = json.getString("server"),
        token = token,
        deviceId = json.getString("deviceId"),
        scheme = json.getString("scheme"),
        language = json.getString("language"),
        channels = channels.keys().asSequence().associateWith { channels.getString(it) },
        ongoingChannel = json.getString("ongoingChannel"),
        connectedTitle = json.getString("connectedTitle"),
        connectingTitle = json.getString("connectingTitle"),
        words = MessagingWords.of(json.optJSONObject("words")),
      )
    }
  }

  /**
   * Keeps `config`, turning the link on; false when its token could not be
   * encrypted, and nothing is kept. A config of another pairing than the one
   * kept, as when the phone pairs anew, leaves nothing of the one before:
   * what the person did in its notifications, which holds their words and
   * is that server's alone to hear, goes, and so do the notifications.
   */
  fun write(config: LinkConfig): Boolean {
    val token = sealed(config.token) ?: return false
    val json =
      JSONObject()
        .put("server", config.server)
        .put("token", token)
        .put("deviceId", config.deviceId)
        .put("scheme", config.scheme)
        .put("language", config.language)
        .put("channels", JSONObject(config.channels))
        .put("ongoingChannel", config.ongoingChannel)
        .put("connectedTitle", config.connectedTitle)
        .put("connectingTitle", config.connectingTitle)
        .put("words", config.words?.json())
    val anew =
      synchronized(OUTBOX_LOCK) {
        val before = pairedDevice()
        val other = before != null && before != config.deviceId
        val edit = prefs.edit().putString(KEY_CONFIG, json.toString())
        if (other) edit.remove(KEY_OUTBOX)
        if (!edit.commit()) return false
        other
      }
    // After every change to a notification already asked for.
    if (anew) NoticeThread.post { Conversations(context).cancelOutside(config.deviceId) }
    return true
  }

  /** The pairing of the config kept, which needs no key to read; null while none is. */
  private fun pairedDevice(): String? =
    prefs.getString(KEY_CONFIG, null)?.let { stored -> guarded { JSONObject(stored).getString("deviceId") } }

  /** The link is off: nothing is kept of it, nor of what bots may use over it, nor what it still had to say. */
  fun clear() {
    synchronized(OUTBOX_LOCK) { prefs.edit().remove(KEY_CONFIG).remove(KEY_ABILITIES).remove(KEY_OUTBOX).apply() }
  }

  /**
   * What the person did in a notification that the server has not heard yet
   * (decision 0147): replies, kept until the server answers `replied` or
   * `unsent`, and reads, kept until they are said on a link. The service and
   * the notification's actions (`ActionReceiver`) each change it, from their
   * own threads.
   */
  fun outbox(): Outbox = synchronized(OUTBOX_LOCK) { readOutbox() }

  /** Changes the outbox with `change`, and returns what it returns. */
  fun <T> withOutbox(change: (Outbox) -> Pair<Outbox, T>): T =
    synchronized(OUTBOX_LOCK) {
      val (next, result) = change(readOutbox())
      prefs.edit().putString(KEY_OUTBOX, next.json().toString()).commit()
      result
    }

  private fun readOutbox(): Outbox =
    prefs.getString(KEY_OUTBOX, null)?.let { stored -> guarded { Outbox.of(JSONObject(stored)) } } ?: Outbox.EMPTY

  /** What the person keeps on here for bots to use over the link (decision 0130), by `PhoneAbility`. */
  fun abilities(): Set<String> = prefs.getStringSet(KEY_ABILITIES, null).orEmpty().toSet()

  fun setAbilities(abilities: Set<String>) {
    prefs.edit().putStringSet(KEY_ABILITIES, abilities).apply()
  }

  /** Keeps a goodbye to say for `config` once a network can carry it; false when it could not be kept. */
  fun holdGoodbye(config: LinkConfig): Boolean {
    val token = sealed(config.token) ?: return false
    val json =
      JSONObject().put("server", config.server).put("token", token).put("language", config.language)
    return prefs.edit().putString(KEY_GOODBYE, json.toString()).commit()
  }

  /** The goodbye still to say, or null when there is none or it cannot be read. */
  fun goodbye(): Goodbye? {
    val stored = prefs.getString(KEY_GOODBYE, null) ?: return null
    return guarded {
      val json = JSONObject(stored)
      Goodbye(json.getString("server"), decrypt(json.getString("token")), json.getString("language"))
    }
  }

  /** The server heard the goodbye, or no longer needs it. */
  fun clearGoodbye() {
    prefs.edit().remove(KEY_GOODBYE).apply()
  }

  /**
   * `value` encrypted; a key that no longer works is made anew once, which
   * leaves a token kept under the old one unreadable, as it already was.
   */
  private fun sealed(value: String): String? =
    guarded { encrypt(value) } ?: guarded {
      deleteKey()
      encrypt(value)
    }

  private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

  private fun key(): SecretKey {
    (keyStore().getKey(KEY_ALIAS, null) as? SecretKey)?.let {
      return it
    }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    generator.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }

  private fun deleteKey() {
    keyStore().deleteEntry(KEY_ALIAS)
  }

  private fun encrypt(value: String): String {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val sealed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(sealed, Base64.NO_WRAP)
  }

  private fun decrypt(value: String): String {
    val sealed = Base64.decode(value, Base64.NO_WRAP)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES))
    return String(cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES), Charsets.UTF_8)
  }

  private companion object {
    const val PREFS = "j3_phone_link"
    const val KEY_CONFIG = "config"
    const val KEY_GOODBYE = "goodbye"
    const val KEY_ABILITIES = "abilities"
    const val KEY_OUTBOX = "outbox"
    /** One for every store of the process: the service and the actions each make their own. */
    val OUTBOX_LOCK = Any()
    const val KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "j3_phone_link_token"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val IV_BYTES = 12
    const val TAG_BITS = 128

    /**
     * `block`'s value, or null when the Keystore, the cipher or the kept
     * JSON failed: each way they are known to, the makers' runtime
     * exceptions (`ProviderException`) and a malformed value included.
     */
    inline fun <T> guarded(block: () -> T): T? =
      try {
        block()
      } catch (_: GeneralSecurityException) {
        null
      } catch (_: IOException) {
        null
      } catch (_: ProviderException) {
        null
      } catch (_: JSONException) {
        null
      } catch (_: IllegalArgumentException) {
        null
      } catch (_: IllegalStateException) {
        null
      }
  }
}
