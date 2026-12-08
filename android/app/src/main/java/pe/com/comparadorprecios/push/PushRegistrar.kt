package pe.com.comparadorprecios.push

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.suspendCancellableCoroutine
import pe.com.comparadorprecios.data.RegisterDeviceRequest
import pe.com.comparadorprecios.data.WatchApi
import kotlin.coroutines.resume

/** Lo que el registro recuerda entre sesiones de la app. */
interface PushStore {
    var deviceId: String?
    /** Ya se pidió el permiso de notificaciones: no se vuelve a insistir en cada apertura. */
    var permissionAsked: Boolean
}

class SharedPrefsPushStore(context: Context) : PushStore {
    private val prefs = context.getSharedPreferences("push", Context.MODE_PRIVATE)
    override var deviceId: String?
        get() = prefs.getString(KEY_DEVICE_ID, null)
        set(value) = prefs.edit().apply { if (value == null) remove(KEY_DEVICE_ID) else putString(KEY_DEVICE_ID, value) }.apply()
    override var permissionAsked: Boolean
        get() = prefs.getBoolean(KEY_PERMISSION_ASKED, false)
        set(value) = prefs.edit().putBoolean(KEY_PERMISSION_ASKED, value).apply()

    private companion object {
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_PERMISSION_ASKED = "permission_asked"
    }
}

/**
 * Registra este celular en el backend para recibir avisos de bajada de precio (FCM).
 *
 * Es OPCIONAL: sin `google-services.json` la app compila y funciona igual, solo que sin notificaciones
 * push (las alertas se siguen viendo dentro de la app). Por eso todo está detrás de [isAvailable] y
 * ningún fallo de red o de Firebase llega a la persona: registrar es un extra, nunca un error.
 */
class PushRegistrar(
    private val api: WatchApi,
    private val store: PushStore,
    private val isAvailable: () -> Boolean,
    private val fetchToken: suspend () -> String?,
) {
    /** Devuelve true si el celular quedó registrado (o ya lo estaba con el mismo token). */
    suspend fun register(knownToken: String? = null): Boolean {
        if (!isAvailable()) return false
        val token = knownToken ?: fetchToken() ?: return false
        return try {
            store.deviceId = api.registerDevice(RegisterDeviceRequest(token)).id
            true
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            false // sin red o sin sesión: se reintenta la próxima vez que se abra la app
        }
    }

    /** Al cerrar sesión: este celular deja de recibir los avisos de la cuenta que salió. */
    suspend fun unregister() {
        val id = store.deviceId ?: return
        try {
            api.unregisterDevice(id)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            // Si falla (sin red), el siguiente inicio de sesión reasigna el token a la cuenta nueva en el backend.
        }
        store.deviceId = null
    }

    companion object {
        fun create(context: Context, api: WatchApi): PushRegistrar = PushRegistrar(
            api = api,
            store = SharedPrefsPushStore(context),
            isAvailable = { FirebaseApp.getApps(context).isNotEmpty() },
            fetchToken = { firebaseToken() },
        )

        private suspend fun firebaseToken(): String? = suspendCancellableCoroutine { continuation ->
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (continuation.isActive) continuation.resume(if (task.isSuccessful) task.result else null)
            }
        }
    }
}
