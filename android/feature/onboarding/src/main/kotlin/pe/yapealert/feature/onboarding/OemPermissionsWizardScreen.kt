package pe.yapealert.feature.onboarding

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver

@Composable
fun OemPermissionsWizardScreen(
    onFinished: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var snapshot by remember { mutableStateOf(OemHealthChecker.getSnapshot(context)) }

    val notifPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        snapshot = OemHealthChecker.getSnapshot(context)
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                snapshot = OemHealthChecker.getSnapshot(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    Scaffold { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("Semáforo de Permisos (${snapshot.oemBrand.name})", style = MaterialTheme.typography.headlineSmall)
            Text(
                "Para funcionar 24/7 sin que Android cierre la app, activa estos permisos antes de empezar:",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            PermissionCheckCard(
                title = "1. Lectura de notificaciones Yape/Plin",
                subtitle = "Prominent Disclosure: solo leemos notificaciones de Yape y bancos Plin autorizados.",
                isOk = snapshot.notificationListenerEnabled,
                buttonLabel = "Activar Acceso a Notificaciones",
                onClick = { OemHealthChecker.openNotificationListenerSettings(context) }
            )

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !snapshot.notificationListenerEnabled) {
                ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            "¿Aparece 'Configuración restringida' en gris?",
                            fontWeight = FontWeight.SemiBold,
                            style = MaterialTheme.typography.bodyMedium
                        )
                        Text(
                            "En Android 13+ para APKs directos: 1) Toca el switch bloqueado, 2) Abre 'Info de app', 3) Toca los 3 puntos arriba a la derecha -> 'Permitir configuración restringida'.",
                            style = MaterialTheme.typography.bodySmall
                        )
                        OutlinedButton(onClick = { OemHealthChecker.openAppDetailsSettings(context) }) {
                            Text("Abrir Info de app")
                        }
                    }
                }
            }

            PermissionCheckCard(
                title = "2. Batería sin restricciones",
                subtitle = "Evita que Doze Mode duerma el envío de cobros.",
                isOk = snapshot.ignoringBatteryOptimizations,
                buttonLabel = "Quitar restricción de batería",
                onClick = { OemHealthChecker.openBatteryOptimizationSettings(context) }
            )

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                PermissionCheckCard(
                    title = "3. Notificación persistente del servicio",
                    subtitle = "Mantiene activo el monitoreo en segundo plano.",
                    isOk = snapshot.postNotificationsGranted,
                    buttonLabel = "Permitir notificaciones",
                    onClick = { notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) }
                )
            }

            ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Pasos recomendados para tu marca (${snapshot.oemBrand.name})", fontWeight = FontWeight.SemiBold)
                    OemHealthChecker.oemInstructions(snapshot.oemBrand).forEach { line ->
                        Text(line, style = MaterialTheme.typography.bodySmall)
                    }
                    Spacer(modifier = Modifier.height(4.dp))
                    OutlinedButton(onClick = { OemHealthChecker.openOemAutoStartSettings(context) }) {
                        Text("Abrir ajustes de Autostart / Batería OEM")
                    }
                }
            }

            Button(
                onClick = onFinished,
                enabled = snapshot.allCriticalReady,
                modifier = Modifier.fillMaxWidth().height(52.dp)
            ) {
                Text(if (snapshot.allCriticalReady) "Todo listo, ir al Panel" else "Completa los permisos obligatorios")
            }
        }
    }
}

@Composable
private fun PermissionCheckCard(
    title: String,
    subtitle: String,
    isOk: Boolean,
    buttonLabel: String,
    onClick: () -> Unit
) {
    ElevatedCard(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = if (isOk) Icons.Default.CheckCircle else Icons.Default.Warning,
                    contentDescription = null,
                    tint = if (isOk) Color(0xFF16A34A) else Color(0xFFD97706)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
            }
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (!isOk) {
                Button(onClick = onClick) { Text(buttonLabel) }
            }
        }
    }
}
