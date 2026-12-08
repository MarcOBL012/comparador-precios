package pe.com.comparadorprecios.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import pe.com.comparadorprecios.BuildConfig
import pe.com.comparadorprecios.data.RetrofitProvider

/** Recibe de Firebase el token nuevo del celular y los avisos que llegan con la app abierta. */
class FcmService : FirebaseMessagingService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        // El token cambia (reinstalar, restaurar, que Firebase lo rote): se avisa al backend con la sesión
        // actual. Si no hay sesión, falla en silencio y se registra al iniciar sesión.
        scope.launch {
            val api = RetrofitProvider.createWatchApi(BuildConfig.SCAN_BASE_URL, BuildConfig.DEBUG)
            PushRegistrar.create(applicationContext, api).register(knownToken = token)
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Con la app en segundo plano Android muestra el aviso solo; este método corre cuando está abierta.
        val title = message.notification?.title ?: message.data["title"] ?: return
        val body = message.notification?.body ?: message.data["body"].orEmpty()
        Notifier.show(applicationContext, title, body)
    }
}
