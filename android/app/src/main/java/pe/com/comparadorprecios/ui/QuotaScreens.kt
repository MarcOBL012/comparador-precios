package pe.com.comparadorprecios.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.SearchOff
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import pe.com.comparadorprecios.data.UsageSnapshot

/** Valores del plan Gratis y Premium que muestra la pantalla de planes (los reales los manda el servidor). */
private object PlanDefaults {
    const val FREE_SCANS = 10
    const val FREE_INSIGHTS = 20
    const val PREMIUM_SCANS = 100
    const val PREMIUM_INSIGHTS = 500
}

/**
 * Indicador del cupo diario de IA sobre la cámara: «IA hoy: 2 de 5». En modo código de barras dice
 * que no gasta cupo, para que se note la ventaja. Al tocarlo abre la pantalla de planes.
 */
@Composable
fun UsageChip(usage: UsageSnapshot?, mode: ScanMode, onClick: () -> Unit) {
    val scans = usage?.scans ?: return
    val low = !usage.isPremium && scans.restantes <= 1
    val label = when {
        mode == ScanMode.BARCODE -> "Código de barras: sin límite"
        else -> "IA hoy: ${scans.usados} de ${scans.limite}" + if (usage.isPremium) " · Premium" else ""
    }
    Surface(
        shape = RoundedCornerShape(50),
        color = if (low && mode == ScanMode.PHOTO) MaterialTheme.colorScheme.errorContainer else Color.Black.copy(alpha = 0.6f),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(
                if (mode == ScanMode.BARCODE) Icons.Filled.QrCodeScanner else Icons.Filled.AutoAwesome,
                contentDescription = null,
                tint = if (low && mode == ScanMode.PHOTO) MaterialTheme.colorScheme.onErrorContainer else Color.White,
                modifier = Modifier.size(16.dp),
            )
            Text(
                label,
                style = MaterialTheme.typography.labelLarge,
                color = if (low && mode == ScanMode.PHOTO) MaterialTheme.colorScheme.onErrorContainer else Color.White,
            )
        }
    }
}

/** Se agotó el cupo diario de IA: se explica, se ofrece la alternativa gratis y se muestra el plan Premium. */
@Composable
fun QuotaExceededScreen(
    message: String,
    usage: UsageSnapshot?,
    onScanBarcode: () -> Unit,
    onSeePremium: () -> Unit,
    onBack: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            modifier = Modifier.size(80.dp).background(MaterialTheme.colorScheme.tertiaryContainer, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.Lock, contentDescription = null, tint = MaterialTheme.colorScheme.onTertiaryContainer, modifier = Modifier.size(40.dp))
        }
        Spacer(Modifier.height(16.dp))
        Text("Llegaste a tu límite de hoy", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        Text(message, textAlign = TextAlign.Center)
        usage?.scans?.let {
            Spacer(Modifier.height(8.dp))
            Text(
                "Usaste ${it.usados} de ${it.limite} escaneos con IA. El cupo se renueva a medianoche (hora de Lima).",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
        Spacer(Modifier.height(24.dp))
        Button(onClick = onScanBarcode, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Filled.QrCodeScanner, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text("Escanear código de barras (sin límite)")
        }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = onSeePremium, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Filled.WorkspacePremium, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text("Ver el plan Premium")
        }
        TextButton(onClick = onBack) { Text("Volver") }
    }
}

/** Ninguna tienda tiene ese código: no es un error de la persona, y la foto es la salida. */
@Composable
fun BarcodeNotFoundScreen(code: String, message: String, onScanAgain: () -> Unit, onTakePhoto: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            modifier = Modifier.size(80.dp).background(MaterialTheme.colorScheme.secondaryContainer, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.SearchOff, contentDescription = null, tint = MaterialTheme.colorScheme.onSecondaryContainer, modifier = Modifier.size(40.dp))
        }
        Spacer(Modifier.height(16.dp))
        Text("No encontramos ese código", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        if (code.isNotBlank()) {
            Spacer(Modifier.height(4.dp))
            Text(code, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.height(8.dp))
        Text(message, textAlign = TextAlign.Center)
        Spacer(Modifier.height(24.dp))
        Button(onClick = onTakePhoto, modifier = Modifier.fillMaxWidth()) { Text("Tomar una foto del producto") }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = onScanAgain, modifier = Modifier.fillMaxWidth()) { Text("Escanear otro código") }
    }
}

/** Aviso dentro de la tarjeta de consejos cuando se agotó su cupo del día. */
@Composable
fun InsightsQuotaNotice(message: String, onSeePremium: (() -> Unit)?) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(message, style = MaterialTheme.typography.bodyMedium)
        if (onSeePremium != null) {
            TextButton(onClick = onSeePremium) {
                Icon(Icons.Filled.WorkspacePremium, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.size(6.dp))
                Text("Ver el plan Premium")
            }
        }
    }
}

/**
 * Plan Gratis vs. Premium. Es solo interfaz: este es un trabajo de clase y no hay pasarela de pagos,
 * así que el botón explica eso en vez de cobrar. Los límites reales los define el servidor.
 */
@Composable
fun PremiumScreen(usage: UsageSnapshot?, onBack: () -> Unit) {
    var showDemoNotice by remember { mutableStateOf(false) }
    val freeScans = usage?.takeIf { !it.isPremium }?.scans?.limite ?: PlanDefaults.FREE_SCANS
    val freeInsights = usage?.takeIf { !it.isPremium }?.insights?.limite ?: PlanDefaults.FREE_INSIGHTS
    val premiumScans = usage?.takeIf { it.isPremium }?.scans?.limite ?: PlanDefaults.PREMIUM_SCANS
    val premiumInsights = usage?.takeIf { it.isPremium }?.insights?.limite ?: PlanDefaults.PREMIUM_INSIGHTS

    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Volver") }
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.WorkspacePremium, contentDescription = null, tint = MaterialTheme.colorScheme.tertiary, modifier = Modifier.size(56.dp))
            Spacer(Modifier.height(8.dp))
            Text("Comparador Premium", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(4.dp))
            Text(
                "Escanea más productos con IA cada día. El código de barras es ilimitado en los dos planes.",
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(20.dp))
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    PlanRow("", "Gratis", "Premium", header = true, currentIsPremium = usage?.isPremium == true)
                    PlanRow("Escaneos con IA por día", "$freeScans", "$premiumScans")
                    PlanRow("Consejos del producto por día", "$freeInsights", "$premiumInsights")
                    PlanRow("Escaneo por código de barras", "Ilimitado", "Ilimitado")
                    PlanRow("Seguimiento de precios y alertas", "Incluido", "Incluido")
                }
            }
            if (usage != null) {
                Spacer(Modifier.height(8.dp))
                Text(
                    if (usage.isPremium) "Tu plan actual: Premium" else "Tu plan actual: Gratis",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            Spacer(Modifier.height(24.dp))
            Button(onClick = { showDemoNotice = true }, modifier = Modifier.fillMaxWidth()) { Text("Pasarme a Premium") }
            Spacer(Modifier.height(8.dp))
            Text(
                "Los límites sirven para controlar el costo de la inteligencia artificial.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
    }

    if (showDemoNotice) {
        AlertDialog(
            onDismissRequest = { showDemoNotice = false },
            icon = { Icon(Icons.Filled.WorkspacePremium, contentDescription = null) },
            title = { Text("Demo universitaria") },
            text = { Text("Este proyecto es un trabajo de clase y todavía no tiene pasarela de pagos. En una versión real, aquí se abriría Google Play para suscribirte.") },
            confirmButton = { TextButton(onClick = { showDemoNotice = false }) { Text("Entendido") } },
        )
    }
}

@Composable
private fun PlanRow(label: String, free: String, premium: String, header: Boolean = false, currentIsPremium: Boolean = false) {
    val weight = if (header) FontWeight.Bold else FontWeight.Normal
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, modifier = Modifier.weight(1.6f), fontWeight = weight, style = MaterialTheme.typography.bodyMedium)
        Text(
            free,
            modifier = Modifier.weight(1f),
            textAlign = TextAlign.Center,
            fontWeight = if (header && !currentIsPremium) FontWeight.ExtraBold else weight,
        )
        Text(
            premium,
            modifier = Modifier.weight(1f),
            textAlign = TextAlign.Center,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.tertiary,
        )
    }
}
