package pe.yapealert.feature.worker

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.BluetoothAudio
import androidx.compose.material.icons.filled.PauseCircle
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.Replay
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import pe.yapealert.core.domain.audio.AnnouncementFormatter
import pe.yapealert.core.domain.model.OwnerConnectionStatus
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.domain.model.SubscriptionStatus
import pe.yapealert.core.ui.LivePulsePill
import pe.yapealert.core.ui.PagoAlertColors
import pe.yapealert.core.ui.PagoAlertMark
import pe.yapealert.core.ui.PagoAlertOutlinedCard
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkerDashboardScreen(
    onRevokedOrLoggedOut: () -> Unit,
    viewModel: WorkerViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current
    val ownerMuted = state.remoteControl.effectivelyMuted()
    val ownerPaused = state.remoteControl.effectivelyPaused()
    val timeFormatter = remember { SimpleDateFormat("hh:mm a", Locale("es", "PE")) }

    LaunchedEffect(state.revoked) {
        if (state.revoked) {
            WorkerForegroundService.stop(context)
        }
    }

    Scaffold(
        containerColor = PagoAlertColors.Background,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = PagoAlertColors.Surface),
                title = {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        PagoAlertMark(size = 34.dp)
                        Column {
                            Text(
                                text = state.businessName.ifBlank { "Caja" },
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = state.remoteControl.alias?.takeIf { it.isNotBlank() } ?: "Modo Trabajador",
                                style = MaterialTheme.typography.labelSmall,
                                color = PagoAlertColors.TextSecondary
                            )
                        }
                    }
                },
                actions = {
                    Box(modifier = Modifier.padding(end = 12.dp)) {
                        LivePulsePill(
                            label = if (state.wsConnected) "En vivo" else "Reconectando...",
                            isActive = state.wsConnected
                        )
                    }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (state.revoked) {
                StatusAlertBanner(
                    title = "Tu acceso fue retirado por el dueño",
                    bg = PagoAlertColors.DangerBg,
                    border = PagoAlertColors.DangerBorder,
                    textColor = PagoAlertColors.DangerText
                )
                Button(
                    onClick = onRevokedOrLoggedOut,
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) {
                    Text("Volver al inicio")
                }
                return@Column
            }

            if (state.subscriptionStatus == SubscriptionStatus.SUSPENDED) {
                StatusAlertBanner(
                    title = "Servicio en pausa por renovación pendiente — revisa Yape o Plin manualmente.",
                    bg = PagoAlertColors.DangerBg,
                    border = PagoAlertColors.DangerBorder,
                    textColor = PagoAlertColors.DangerText
                )
            }
            if (ownerPaused) {
                StatusAlertBanner(
                    title = "Pausado por el dueño — no recibirás nuevas alertas.",
                    bg = PagoAlertColors.PausedBg,
                    border = PagoAlertColors.PausedBorder,
                    textColor = PagoAlertColors.PausedText,
                    icon = Icons.Default.PauseCircle
                )
            } else if (ownerMuted) {
                StatusAlertBanner(
                    title = "Silenciado por el dueño (solo visual)",
                    bg = PagoAlertColors.WarningBg,
                    border = PagoAlertColors.WarningBorder,
                    textColor = PagoAlertColors.WarningText,
                    icon = Icons.AutoMirrored.Filled.VolumeOff
                )
            }
            if (state.localMuted) {
                StatusAlertBanner(
                    title = "Audio silenciado en este equipo",
                    bg = PagoAlertColors.WarningBg,
                    border = PagoAlertColors.WarningBorder,
                    textColor = PagoAlertColors.WarningText,
                    icon = Icons.AutoMirrored.Filled.VolumeOff
                )
            }
            if (state.ownerStatus == OwnerConnectionStatus.OFFLINE) {
                StatusAlertBanner(
                    title = "Celular del dueño sin señal — pide captura al cliente",
                    bg = PagoAlertColors.WarningBg,
                    border = PagoAlertColors.WarningBorder,
                    textColor = PagoAlertColors.WarningText
                )
            }
            if (state.audioHealth.isVolumeZero) {
                StatusAlertBanner(
                    title = "¡Volumen multimedia en 0! Sube el volumen para escuchar tus cobros.",
                    bg = PagoAlertColors.DangerBg,
                    border = PagoAlertColors.DangerBorder,
                    textColor = PagoAlertColors.DangerText
                )
            }
            if (state.audioHealth.isDndBlocking) {
                StatusAlertBanner(
                    title = "El modo No Molestar del celular puede silenciar las alertas.",
                    bg = PagoAlertColors.WarningBg,
                    border = PagoAlertColors.WarningBorder,
                    textColor = PagoAlertColors.WarningText
                )
            }

            // Output audio badge
            Surface(
                shape = CircleShape,
                color = PagoAlertColors.Surface,
                border = BorderStroke(1.dp, PagoAlertColors.Border)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Icon(
                        imageVector = when {
                            state.audioHealth.isVolumeZero || state.localMuted -> Icons.AutoMirrored.Filled.VolumeOff
                            state.audioHealth.btDeviceName != null -> Icons.Default.BluetoothAudio
                            else -> Icons.AutoMirrored.Filled.VolumeUp
                        },
                        contentDescription = null,
                        tint = PagoAlertColors.IndigoPrimary,
                        modifier = Modifier.size(18.dp)
                    )
                    Text(
                        text = state.audioHealth.btDeviceName?.let { "Parlante BT: $it" }
                            ?: "Altavoz del equipo (${state.audioHealth.volumePercent}%)",
                        style = MaterialTheme.typography.labelMedium,
                        color = PagoAlertColors.TextSecondary
                    )
                }
            }

            // High-contrast Counter Hero Card
            val latest = state.todayPayments.firstOrNull()
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(PagoAlertColors.HeroGradient)
                    .padding(20.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "ÚLTIMO COBRO RECIBIDO",
                        style = MaterialTheme.typography.labelMedium,
                        color = Color.White.copy(alpha = 0.85f)
                    )
                    if (latest == null) {
                        Text(
                            text = "Aún no hay cobros hoy",
                            style = MaterialTheme.typography.headlineSmall,
                            color = Color.White
                        )
                        Text(
                            text = "Cuando llegue un Yape o Plin aparecerá aquí al instante.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Color.White.copy(alpha = 0.88f)
                        )
                    } else if (latest.isGroupedSummary) {
                        Text(
                            text = "Pagos agrupados (${latest.provider.displayName})",
                            style = MaterialTheme.typography.headlineSmall,
                            color = Color.White
                        )
                        Text(
                            text = "Revisa el celular principal del dueño",
                            style = MaterialTheme.typography.bodyMedium,
                            color = Color.White.copy(alpha = 0.9f)
                        )
                    } else {
                        Text(
                            text = AnnouncementFormatter.formatCurrencyDisplay(latest.amountCents),
                            fontSize = 38.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = Color.White,
                            style = MaterialTheme.typography.headlineLarge.copy(fontFeatureSettings = "tnum")
                        )
                        Text(
                            text = "${latest.provider.displayName} · ${latest.senderName}",
                            style = MaterialTheme.typography.titleMedium,
                            color = Color.White.copy(alpha = 0.95f)
                        )
                        latest.securityCode?.let { code ->
                            Surface(
                                shape = CircleShape,
                                color = Color.White.copy(alpha = 0.2f)
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Icon(
                                        Icons.Default.Shield,
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Text(
                                        text = "Código de seguridad (solo visual): $code",
                                        style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum"),
                                        color = Color.White
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Counter quick actions
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { viewModel.toggleLocalMute() },
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(
                        if (state.localMuted) Icons.AutoMirrored.Filled.VolumeUp else Icons.AutoMirrored.Filled.VolumeOff,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(if (state.localMuted) "Activar" else "Silenciar", maxLines = 1)
                }
                Button(
                    onClick = { viewModel.testSound() },
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.AutoMirrored.Filled.VolumeUp, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Probar", maxLines = 1)
                }
                OutlinedButton(
                    onClick = { viewModel.repeatLatestPayment() },
                    enabled = latest != null,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.Replay, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Repetir", maxLines = 1)
                }
            }

            Text(
                text = "Cobros de hoy",
                style = MaterialTheme.typography.titleMedium,
                color = PagoAlertColors.TextPrimary
            )

            if (state.todayPayments.isEmpty()) {
                PagoAlertOutlinedCard {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            Icons.Default.Payments,
                            contentDescription = null,
                            tint = PagoAlertColors.TextSubtle,
                            modifier = Modifier.size(32.dp)
                        )
                        Text("Sin movimientos todavía", fontWeight = FontWeight.SemiBold)
                        Text(
                            "Los pagos aparecerán en orden cronológico sin mostrar totales del negocio.",
                            style = MaterialTheme.typography.bodySmall,
                            color = PagoAlertColors.TextSecondary
                        )
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(state.todayPayments, key = { it.id }) { p ->
                        val isYape = p.provider == PaymentProvider.YAPE
                        PagoAlertOutlinedCard {
                            Row(
                                modifier = Modifier.padding(14.dp).fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.weight(1f)) {
                                    Text(p.senderName, fontWeight = FontWeight.SemiBold, color = PagoAlertColors.TextPrimary)
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Surface(
                                            shape = CircleShape,
                                            color = if (isYape) PagoAlertColors.YapeBg else PagoAlertColors.PlinBg
                                        ) {
                                            Text(
                                                text = p.provider.displayName,
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                                style = MaterialTheme.typography.labelSmall,
                                                color = if (isYape) PagoAlertColors.YapeAccent else PagoAlertColors.PlinAccent
                                            )
                                        }
                                        Text(
                                            text = timeFormatter.format(Date(p.occurredAtMs)),
                                            style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                                            color = PagoAlertColors.TextSubtle
                                        )
                                        p.securityCode?.let { code ->
                                            Text(
                                                text = "Cód: $code",
                                                style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                                                color = PagoAlertColors.IndigoPrimary,
                                                fontWeight = FontWeight.Bold
                                            )
                                        }
                                    }
                                }
                                Text(
                                    text = if (p.isGroupedSummary) "Agrupado" else AnnouncementFormatter.formatCurrencyDisplay(p.amountCents),
                                    fontWeight = FontWeight.Bold,
                                    style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum"),
                                    color = PagoAlertColors.TextPrimary
                                )
                            }
                        }
                    }
                }
            }

            TextButton(
                onClick = {
                    viewModel.disconnectWorker()
                    onRevokedOrLoggedOut()
                },
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
            ) {
                Text("Desvincular este equipo", color = PagoAlertColors.TextSecondary)
            }
        }
    }
}

@Composable
private fun StatusAlertBanner(
    title: String,
    bg: Color,
    border: Color,
    textColor: Color,
    icon: androidx.compose.ui.graphics.vector.ImageVector? = null
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = bg,
        border = BorderStroke(1.dp, border)
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (icon != null) {
                Icon(icon, contentDescription = null, tint = textColor, modifier = Modifier.size(18.dp))
            }
            Text(
                text = title,
                color = textColor,
                fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.bodySmall
            )
        }
    }
}
