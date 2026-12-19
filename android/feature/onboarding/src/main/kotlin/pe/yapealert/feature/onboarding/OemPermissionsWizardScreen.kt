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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import pe.yapealert.core.ui.PagoAlertColors
import pe.yapealert.core.ui.PagoAlertOutlinedCard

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

    Scaffold(containerColor = PagoAlertColors.Background) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                "Activa permisos en tu celular",
                style = MaterialTheme.typography.headlineSmall,
                color = PagoAlertColors.TextPrimary
            )
            Text(
                "Para anunciar tus cobros todo el día sin que el sistema cierre PagoAlert, completa estos pasos:",
                style = MaterialTheme.typography.bodyMedium,
                color = PagoAlertColors.TextSecondary
            )

            PermissionCheckCard(
                title = "1. Lectura de notificaciones de pago",
                subtitle = "PagoAlert lee de forma local solo las notificaciones de cobro de Yape y bancos de Plin autorizados.",
                isOk = snapshot.notificationListenerEnabled,
                buttonLabel = "Activar lectura de cobros",
                onClick = { OemHealthChecker.openNotificationListenerSettings(context) }
            )

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !snapshot.notificationListenerEnabled) {
                PagoAlertOutlinedCard(
                    containerColor = PagoAlertColors.WarningBg,
                    borderColor = PagoAlertColors.WarningBorder
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            "¿Aparece el botón en gris como 'Configuración restringida'?",
                            fontWeight = FontWeight.SemiBold,
                            color = PagoAlertColors.WarningText,
                            style = MaterialTheme.typography.bodyMedium
                        )
                        Text(
                            "Si instalaste el APK directo: 1) Toca el interruptor bloqueado, 2) Abre 'Info de app', 3) Toca los 3 puntos arriba a la derecha -> 'Permitir configuración restringida'.",
                            style = MaterialTheme.typography.bodySmall,
                            color = PagoAlertColors.WarningText
                        )
                        OutlinedButton(
                            onClick = { OemHealthChecker.openAppDetailsSettings(context) },
                            modifier = Modifier.heightIn(min = 48.dp)
                        ) {
                            Text("Abrir Info de app")
                        }
                    }
                }
            }

            PermissionCheckCard(
                title = "2. Batería sin restricciones",
                subtitle = "Evita que el ahorro de batería detenga el envío de cobros cuando la pantalla esté apagada.",
                isOk = snapshot.ignoringBatteryOptimizations,
                buttonLabel = "Quitar restricción de batería",
                onClick = { OemHealthChecker.openBatteryOptimizationSettings(context) }
            )

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                PermissionCheckCard(
                    title = "3. Aviso de servicio activo",
                    subtitle = "Mantiene el monitor de cobros funcionando en segundo plano.",
                    isOk = snapshot.postNotificationsGranted,
                    buttonLabel = "Permitir avisos",
                    onClick = { notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) }
                )
            }

            PagoAlertOutlinedCard {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        "Recomendaciones para tu celular (${snapshot.oemBrand.name})",
                        fontWeight = FontWeight.SemiBold
                    )
                    OemHealthChecker.oemInstructions(snapshot.oemBrand).forEach { line ->
                        Text(line, style = MaterialTheme.typography.bodySmall, color = PagoAlertColors.TextSecondary)
                    }
                    Spacer(modifier = Modifier.height(4.dp))
                    OutlinedButton(
                        onClick = { OemHealthChecker.openOemAutoStartSettings(context) },
                        modifier = Modifier.heightIn(min = 48.dp)
                    ) {
                        Text("Abrir ajustes de batería del equipo")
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
    PagoAlertOutlinedCard {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = if (isOk) Icons.Default.CheckCircle else Icons.Default.Warning,
                    contentDescription = null,
                    tint = if (isOk) PagoAlertColors.Success else PagoAlertColors.Warning
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
            }
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = PagoAlertColors.TextSecondary)
            if (!isOk) {
                Button(
                    onClick = onClick,
                    modifier = Modifier.heightIn(min = 48.dp)
                ) { Text(buttonLabel) }
            }
        }
    }
}
