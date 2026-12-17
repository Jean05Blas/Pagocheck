package pe.yapealert.feature.worker

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BluetoothAudio
import androidx.compose.material.icons.filled.Replay
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import pe.yapealert.core.domain.audio.AnnouncementFormatter
import pe.yapealert.core.domain.model.OwnerConnectionStatus
import pe.yapealert.core.domain.model.SubscriptionStatus

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkerDashboardScreen(
    onRevokedOrLoggedOut: () -> Unit,
    viewModel: WorkerViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val context = androidx.compose.ui.platform.LocalContext.current

    LaunchedEffect(state.revoked) {
        if (state.revoked) {
            WorkerForegroundService.stop(context)
            onRevokedOrLoggedOut()
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("${state.businessName.ifBlank { "Caja" }} • Trabajador") },
                actions = {
                    AssistChip(
                        onClick = { viewModel.refreshToday() },
                        label = { Text(if (state.wsConnected) "En línea" else "Reconectando") }
                    )
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (state.subscriptionStatus == SubscriptionStatus.SUSPENDED) {
                WarningBanner("SERVICIO PAUSADO — Revisar Yape/Plin manualmente")
            }
            if (state.ownerStatus == OwnerConnectionStatus.OFFLINE) {
                WarningBanner("Celular del dueño sin señal — pedir captura al cliente")
            }
            if (state.audioHealth.isVolumeZero) {
                WarningBanner("¡Volumen multimedia en 0! Sube el volumen para escuchar los cobros.")
            }
            if (state.audioHealth.isDndBlocking) {
                WarningBanner("Modo No Molestar activo: puede silenciar avisos.")
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = when {
                            state.audioHealth.isVolumeZero -> Icons.Default.VolumeOff
                            state.audioHealth.btDeviceName != null -> Icons.Default.BluetoothAudio
                            else -> Icons.Default.VolumeUp
                        },
                        contentDescription = null
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = state.audioHealth.btDeviceName?.let { "Parlante BT: $it" }
                            ?: "Altavoz interno (${state.audioHealth.volumePercent}%)",
                        style = MaterialTheme.typography.bodyMedium
                    )
                }
            }

            val latest = state.todayPayments.firstOrNull()
            ElevatedCard(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.primaryContainer)
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Último pago recibido", style = MaterialTheme.typography.labelLarge)
                    if (latest == null) {
                        Text("Esperando cobros del día...", style = MaterialTheme.typography.titleLarge)
                    } else if (latest.isGroupedSummary) {
                        Text("Pagos agrupados (${latest.provider.displayName})", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                        Text("Revisar celular del dueño", style = MaterialTheme.typography.bodyMedium)
                    } else {
                        Text(
                            text = AnnouncementFormatter.formatCurrencyDisplay(latest.amountCents),
                            style = MaterialTheme.typography.headlineLarge,
                            fontWeight = FontWeight.Bold
                        )
                        Text("${latest.provider.displayName} • ${latest.senderName}", style = MaterialTheme.typography.titleMedium)
                        latest.securityCode?.let { code ->
                            Text(
                                text = "Cód. seguridad (solo pantalla): $code",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { viewModel.testSound() },
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.Default.VolumeUp, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Probar sonido")
                }
                OutlinedButton(
                    onClick = { viewModel.repeatLatestPayment() },
                    enabled = latest != null,
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.Default.Replay, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("Repetir último")
                }
            }

            Text("Pagos de hoy (sin totales)", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)

            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(state.todayPayments, key = { it.id }) { p ->
                    ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                        Row(
                            modifier = Modifier.padding(12.dp).fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text(p.senderName, fontWeight = FontWeight.Medium)
                                Text(
                                    buildString {
                                        append(p.provider.displayName)
                                        p.securityCode?.let { append(" • Cód: $it") }
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Text(
                                text = if (p.isGroupedSummary) "Agrupado" else AnnouncementFormatter.formatCurrencyDisplay(p.amountCents),
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.titleMedium
                            )
                        }
                    }
                }
            }

            TextButton(
                onClick = {
                    viewModel.disconnectWorker()
                    onRevokedOrLoggedOut()
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Desvincular caja")
            }
        }
    }
}

@Composable
private fun WarningBanner(message: String) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = Color(0xFFDC2626))
    ) {
        Text(
            text = message,
            modifier = Modifier.padding(12.dp),
            color = Color.White,
            fontWeight = FontWeight.SemiBold,
            style = MaterialTheme.typography.bodyMedium
        )
    }
}
