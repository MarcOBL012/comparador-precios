package pe.com.comparadorprecios.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import pe.com.comparadorprecios.MainActivity
import pe.com.comparadorprecios.R

/** Avisos de bajada de precio: el canal, y mostrar el aviso cuando la app está abierta. */
object Notifier {
    /** Mismo id que `ANDROID_CHANNEL_ID` del backend (lib/push/fcm.ts): sin él Android no muestra el aviso. */
    const val CHANNEL_ID = "alertas_precio"

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(CHANNEL_ID, "Alertas de precio", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Avisos cuando un producto que sigues baja de precio"
        }
        manager.createNotificationChannel(channel)
    }

    /**
     * Con la app en segundo plano Android muestra el aviso solo; con la app abierta hay que dibujarlo a
     * mano. Sin el permiso de notificaciones (Android 13+) no se muestra nada: no es un error.
     */
    fun show(context: Context, title: String, body: String) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return
        }
        val open = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_price)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(open)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        context.getSystemService(NotificationManager::class.java).notify((System.currentTimeMillis() % Int.MAX_VALUE).toInt(), notification)
    }
}
