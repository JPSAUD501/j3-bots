// SPDX-License-Identifier: AGPL-3.0-or-later
package dev.j3bots.phonelink

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.GeneralSecurityException
import java.security.KeyStore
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
)

/**
 * The link's config, kept so the link starts again after a restart of the
 * phone or an update of the app, when no JavaScript runs. The device token is
 * encrypted with a key in the Android Keystore, which never leaves this
 * phone: a copy of the app's files restored elsewhere cannot read it, and the
 * link then stays off.
 */
class LinkStore(context: Context) {
  private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** The config while the link is on, or null while it is off or cannot be read. */
  fun read(): LinkConfig? {
    val stored = prefs.getString(KEY_CONFIG, null) ?: return null
    return try {
      val json = JSONObject(stored)
      val token = decrypt(json.getString("token")) ?: return null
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
      )
    } catch (_: JSONException) {
      null
    }
  }

  fun write(config: LinkConfig) {
    val json =
      JSONObject()
        .put("server", config.server)
        .put("token", encrypt(config.token))
        .put("deviceId", config.deviceId)
        .put("scheme", config.scheme)
        .put("language", config.language)
        .put("channels", JSONObject(config.channels))
        .put("ongoingChannel", config.ongoingChannel)
        .put("connectedTitle", config.connectedTitle)
        .put("connectingTitle", config.connectingTitle)
    prefs.edit().putString(KEY_CONFIG, json.toString()).apply()
  }

  /** The link is off: nothing is kept of it. */
  fun clear() {
    prefs.edit().remove(KEY_CONFIG).apply()
  }

  private fun key(): SecretKey {
    val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let {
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

  private fun encrypt(value: String): String {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val sealed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(sealed, Base64.NO_WRAP)
  }

  private fun decrypt(value: String): String? =
    try {
      val sealed = Base64.decode(value, Base64.NO_WRAP)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES))
      String(cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES), Charsets.UTF_8)
    } catch (_: GeneralSecurityException) {
      null
    } catch (_: IllegalArgumentException) {
      null
    }

  private companion object {
    const val PREFS = "j3_phone_link"
    const val KEY_CONFIG = "config"
    const val KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "j3_phone_link_token"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val IV_BYTES = 12
    const val TAG_BITS = 128
  }
}
