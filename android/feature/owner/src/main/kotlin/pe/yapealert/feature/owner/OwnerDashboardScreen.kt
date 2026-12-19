package pe.yapealert.feature.owner

import android.graphics.Bitmap
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.delay
import pe.yapealert.core.domain.audio.AnnouncementFormatter
import pe.yapealert.core.domain.model.ActiveHoursConfig
import pe.yapealert.core.domain.model.PaymentProvider
import pe.yapealert.core.network.dto.DeviceInfoDto
import pe.yapealert.core.ui.LivePulsePill
import pe.yapealert.core.ui.PagoAlertColors
import pe.yapealert.core.ui.PagoAlertMark
import pe.yapealert.core.ui.PagoAlertOutlinedCard
import pe.yapealert.core.ui.TermsAndConditionsDialog
import pe.yapealert.feature.onboarding.ServerConfigDialog
import java.text.SimpleDateFormat
import java.time.Instant
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OwnerDashboardScreen(
    onOpenPermissionsWizard: () -> Unit,
    onLoggedOut: () -> Unit,
    viewModel: OwnerViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val lifecycleOwner = LocalLifecycleOwner.current

    var selectedTab by remember { mutableIntStateOf(0) } // 0=Inicio, 1=Equipo, 2=Ajustes
    var pendingPinAction by remember { mutableStateOf<((String) -> Unit)?>(null) }
    var editingAliasDevice by remember { mutableStateOf<DeviceInfoDto?>(null) }
    var showServerDialog by remember { mutableStateOf(false) }
    var showTermsDialog by remember { mutableStateOf(false) }
    var versionTaps by remember { mutableIntStateOf(0) }

    DisposableEffect(lifecycleOwner) {
        val obs = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                viewModel.refreshHealth()
            }
        }
        lifecycleOwner.lifecycle.addObserver(obs)
        onDispose { lifecycleOwner.lifecycle.removeObserver(obs) }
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
                                text = state.businessName.ifBlank { "Mi Negocio" },
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "Panel del Dueño",
                                style = MaterialTheme.typography.labelSmall,
                                color = PagoAlertColors.TextSecondary
                            )
                        }
                    }
                },
                actions = {
                    IconButton(onClick = { viewModel.refreshAll() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Actualizar")
                    }
                }
            )
        },
        bottomBar = {
            NavigationBar(containerColor = PagoAlertColors.Surface) {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Default.Home, contentDescription = null) },
                    label = { Text("Inicio") }
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = { Icon(Icons.Default.Groups, contentDescription = null) },
                    label = { Text("Equipo") }
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                    label = { Text("Ajustes") }
                )
            }
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            state.infoBanner?.let { banner ->
                Surface(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                    shape = RoundedCornerShape(12.dp),
                    color = PagoAlertColors.SuccessBg,
                    border = BorderStroke(1.dp, PagoAlertColors.SuccessBorder)
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(banner, color = PagoAlertColors.SuccessText, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                        TextButton(onClick = { viewModel.clearMessages() }) { Text("OK") }
                    }
                }
            }

            when (selectedTab) {
                0 -> OwnerHomeTab(
                    state = state,
                    subscriptionWarning = viewModel.subscriptionBanner(),
                    onToggleHideAmounts = { viewModel.toggleHideAmounts() },
                    onOpenPermissionsWizard = onOpenPermissionsWizard
                )
                1 -> OwnerTeamTab(
                    devices = state.devices,
                    onAddWorker = { pendingPinAction = { pin -> viewModel.generatePairingCode(pin) } },
                    onEditAlias = { dev -> editingAliasDevice = dev },
                    onToggleMute = { dev -> pendingPinAction = { pin -> viewModel.toggleWorkerMuted(dev, pin) } },
                    onTogglePause = { dev -> pendingPinAction = { pin -> viewModel.toggleWorkerPaused(dev, pin) } },
                    onRevoke = { dev -> pendingPinAction = { pin -> viewModel.revokeWorker(dev.id, pin) } }
                )
                2 -> OwnerSettingsTab(
                    settings = state.settings,
                    onToggleSecurityCode = { next ->
                        pendingPinAction = { pin -> viewModel.toggleShowSecurityCode(next, pin) }
                    },
                    onToggleQuickPause = {
                        pendingPinAction = { pin -> viewModel.toggleQuickPause1Hour(pin) }
                    },
                    onSaveActiveHours = { hours ->
                        val hhmmRegex = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")
                        if (hours.enabled && (!hhmmRegex.matches(hours.startHhmm) || !hhmmRegex.matches(hours.endHhmm))) {
                            viewModel.showError("Usa formato 24 horas HH:mm (ej. 07:00 y 22:00).")
                        } else {
                            pendingPinAction = { pin -> viewModel.saveActiveHours(hours, pin) }
                        }
                    },
                    onOpenPermissionsWizard = onOpenPermissionsWizard,
                    onOpenTerms = { showTermsDialog = true },
                    onLogout = {
                        viewModel.logoutOwner()
                        onLoggedOut()
                    },
                    onVersionTap = {
                        versionTaps++
                        if (versionTaps >= 7) {
                            versionTaps = 0
                            viewModel.clearServerTestStatus()
                            showServerDialog = true
                        }
                    }
                )
            }
        }
    }

    pendingPinAction?.let { action ->
        PinPromptDialog(
            onDismiss = { pendingPinAction = null },
            onConfirm = { pin ->
                pendingPinAction = null
                action(pin)
            }
        )
    }

    editingAliasDevice?.let { dev ->
        EditAliasDialog(
            initialAlias = dev.alias?.takeIf { it.isNotBlank() } ?: dev.deviceName,
            onDismiss = { editingAliasDevice = null },
            onConfirm = { newAlias ->
                val target = dev
                editingAliasDevice = null
                pendingPinAction = { pin -> viewModel.updateWorkerAlias(target.id, newAlias, pin) }
            }
        )
    }

    state.pairingCode?.let { pairing ->
        PairingQrDialog(
            code = pairing.code,
            qrPayload = pairing.qrPayload,
            expiresAt = pairing.expiresAt,
            onRegenerate = {
                viewModel.dismissPairingCode()
                pendingPinAction = { pin -> viewModel.generatePairingCode(pin) }
            },
            onDismiss = { viewModel.dismissPairingCode() }
        )
    }

    if (showTermsDialog) {
        TermsAndConditionsDialog(onDismiss = { showTermsDialog = false })
    }

    if (showServerDialog) {
        ServerConfigDialog(
            initialUrl = state.serverUrl,
            isTesting = state.isTestingServer,
            statusMessage = state.serverTestStatus,
            statusOk = state.serverTestOk,
            onTest = { url -> viewModel.testServerConnection(url) },
            onSave = { url ->
                viewModel.saveServerUrl(url)
                showServerDialog = false
            },
            onDismiss = { showServerDialog = false }
        )
    }

    state.error?.let { err ->
        AlertDialog(
            onDismissRequest = { viewModel.clearMessages() },
            confirmButton = { TextButton(onClick = { viewModel.clearMessages() }) { Text("Entendido") } },
            title = { Text("Aviso") },
            text = { Text(err) }
        )
    }
}

private data class OwnerDisplayPaymentRow(
    val key: String,
    val provider: PaymentProvider,
    val senderName: String,
    val amountCents: Long,
    val occurredAtMs: Long,
    val isGroupedSummary: Boolean,
    val securityCode: String?,
    val statusLabel: String,
    val isPending: Boolean
)

@Composable
private fun OwnerHomeTab(
    state: OwnerUiState,
    subscriptionWarning: String?,
    onToggleHideAmounts: () -> Unit,
    onOpenPermissionsWizard: () -> Unit
) {
    val timeFormatter = remember { SimpleDateFormat("hh:mm a", Locale("es", "PE")) }

    val displayRows = remember(state.recentLocalCaptures, state.summary.recentPayments) {
        val pendingLocal = state.recentLocalCaptures
            .filter { it.status != "SENT" }
            .map { item ->
                OwnerDisplayPaymentRow(
                    key = "local:${item.clientEventId}",
                    provider = PaymentProvider.fromWire(item.provider),
                    senderName = item.senderName,
                    amountCents = item.amountCents,
                    occurredAtMs = item.occurredAtMs,
                    isGroupedSummary = item.isGroupedSummary,
                    securityCode = item.securityCode,
                    statusLabel = "En cola",
                    isPending = true
                )
            }
        val serverRows = state.summary.recentPayments.map { item ->
            OwnerDisplayPaymentRow(
                key = "srv:${item.id}",
                provider = PaymentProvider.fromWire(item.provider),
                senderName = item.senderName,
                amountCents = item.amountCents,
                occurredAtMs = item.occurredAtMs,
                isGroupedSummary = item.isGroupedSummary,
                securityCode = item.securityCode,
                statusLabel = "Confirmado",
                isPending = false
            )
        }
        val sentLocalFallback = if (serverRows.isEmpty()) {
            state.recentLocalCaptures
                .filter { it.status == "SENT" }
                .map { item ->
                    OwnerDisplayPaymentRow(
                        key = "local:${item.clientEventId}",
                        provider = PaymentProvider.fromWire(item.provider),
                        senderName = item.senderName,
                        amountCents = item.amountCents,
                        occurredAtMs = item.occurredAtMs,
                        isGroupedSummary = item.isGroupedSummary,
                        securityCode = item.securityCode,
                        statusLabel = "Enviado",
                        isPending = false
                    )
                }
        } else {
            emptyList()
        }
        pendingLocal + serverRows + sentLocalFallback
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        contentPadding = PaddingValues(vertical = 12.dp)
    ) {
        subscriptionWarning?.let { warning ->
            item {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = PagoAlertColors.DangerBg,
                    border = BorderStroke(1.dp, PagoAlertColors.DangerBorder)
                ) {
                    Text(
                        text = warning,
                        modifier = Modifier.padding(14.dp),
                        color = PagoAlertColors.DangerText,
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        // Hero Gradient Card: Today / Yesterday / 7 days
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(PagoAlertColors.HeroGradient)
                    .padding(20.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(
                                text = "COBRADO HOY",
                                style = MaterialTheme.typography.labelMedium,
                                color = Color.White.copy(alpha = 0.85f)
                            )
                            Text(
                                text = if (state.hideAmounts) "S/ ****"
                                else AnnouncementFormatter.formatCurrencyDisplay(state.summary.todayCents),
                                fontSize = 34.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = Color.White,
                                style = MaterialTheme.typography.headlineLarge.copy(fontFeatureSettings = "tnum")
                            )
                        }
                        IconButton(onClick = onToggleHideAmounts) {
                            Icon(
                                imageVector = if (state.hideAmounts) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                contentDescription = if (state.hideAmounts) "Mostrar montos" else "Ocultar montos",
                                tint = Color.White
                            )
                        }
                    }

                    HorizontalDivider(color = Color.White.copy(alpha = 0.22f))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        HeroSubStat(
                            label = "Ayer",
                            value = if (state.hideAmounts) "S/ ****"
                            else AnnouncementFormatter.formatCurrencyDisplay(state.summary.yesterdayCents)
                        )
                        HeroSubStat(
                            label = "Últimos 7 días",
                            value = if (state.hideAmounts) "S/ ****"
                            else AnnouncementFormatter.formatCurrencyDisplay(state.summary.last7DaysCents)
                        )
                        HeroSubStat(
                            label = "Plan",
                            value = when (state.summary.subscriptionStatus.lowercase()) {
                                "trial" -> "Prueba"
                                "active" -> "Activo"
                                "past_due" -> "Por renovar"
                                "suspended" -> "En pausa"
                                else -> "Listo"
                            }
                        )
                    }
                }
            }
        }

        // 24/7 Health Card
        item {
            val ready = state.health.allCriticalReady
            PagoAlertOutlinedCard {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Celular principal",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        LivePulsePill(
                            label = if (ready) "Activo 24/7" else "Requiere ajuste",
                            isActive = ready
                        )
                    }
                    Text(
                        text = if (ready) {
                            "Lectura de notificaciones de pago lista.${if (state.pendingOutboxCount > 0) " Envíos pendientes: ${state.pendingOutboxCount}." else ""}"
                        } else {
                            "Faltan permisos para leer cobros con la pantalla apagada."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = PagoAlertColors.TextSecondary
                    )
                    if (!ready) {
                        Button(
                            onClick = onOpenPermissionsWizard,
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Activar permisos")
                        }
                    }
                }
            }
        }

        item {
            Text(
                text = "Cobros recientes",
                style = MaterialTheme.typography.titleMedium,
                color = PagoAlertColors.TextPrimary
            )
        }

        if (displayRows.isEmpty()) {
            item {
                PagoAlertOutlinedCard {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(Icons.Default.Payments, contentDescription = null, tint = PagoAlertColors.TextSubtle, modifier = Modifier.size(30.dp))
                        Text("Aún no hay cobros hoy", fontWeight = FontWeight.SemiBold)
                        Text(
                            "Cuando recibas un Yape o Plin en este celular aparecerá aquí.",
                            style = MaterialTheme.typography.bodySmall,
                            color = PagoAlertColors.TextSecondary
                        )
                    }
                }
            }
        } else {
            items(displayRows, key = { it.key }) { item ->
                PagoAlertOutlinedCard {
                    Row(
                        modifier = Modifier.padding(14.dp).fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = if (item.isGroupedSummary) "Pagos agrupados" else item.senderName,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = buildString {
                                    append("${item.provider.displayName} · ${timeFormatter.format(Date(item.occurredAtMs))}")
                                    item.securityCode?.let { append(" · Cód: $it") }
                                },
                                style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                                color = PagoAlertColors.TextSecondary
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                text = if (item.isGroupedSummary) "Revisar"
                                else if (state.hideAmounts) "S/ ****"
                                else AnnouncementFormatter.formatCurrencyDisplay(item.amountCents),
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.titleMedium.copy(fontFeatureSettings = "tnum")
                            )
                            Text(
                                text = item.statusLabel,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (item.isPending) PagoAlertColors.WarningText else PagoAlertColors.SuccessText
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HeroSubStat(label: String, value: String) {
    Column {
        Text(label, style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.78f))
        Text(
            text = value,
            style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
            fontWeight = FontWeight.Bold,
            color = Color.White
        )
    }
}

@Composable
private fun OwnerTeamTab(
    devices: List<DeviceInfoDto>,
    onAddWorker: () -> Unit,
    onEditAlias: (DeviceInfoDto) -> Unit,
    onToggleMute: (DeviceInfoDto) -> Unit,
    onTogglePause: (DeviceInfoDto) -> Unit,
    onRevoke: (DeviceInfoDto) -> Unit
) {
    val workers = devices.filter { it.role == "worker_speaker" && !it.isRevoked }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        contentPadding = PaddingValues(vertical = 12.dp)
    ) {
        item {
            Button(
                onClick = onAddWorker,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(Icons.Default.QrCode2, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("+ Añadir trabajador")
            }
        }

        if (workers.isEmpty()) {
            item {
                PagoAlertOutlinedCard {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(Icons.Default.Devices, contentDescription = null, tint = PagoAlertColors.TextSubtle, modifier = Modifier.size(32.dp))
                        Text("Tu negocio aún no tiene cajas vinculadas", fontWeight = FontWeight.SemiBold)
                        Text(
                            "Agrega un trabajador para que escuche los cobros en mostrador.",
                            style = MaterialTheme.typography.bodySmall,
                            color = PagoAlertColors.TextSecondary
                        )
                    }
                }
            }
        } else {
            items(workers, key = { it.id }) { dev ->
                WorkerControlCard(
                    device = dev,
                    onEditAlias = { onEditAlias(dev) },
                    onToggleMute = { onToggleMute(dev) },
                    onTogglePause = { onTogglePause(dev) },
                    onRevoke = { onRevoke(dev) }
                )
            }
        }
    }
}

@Composable
private fun WorkerControlCard(
    device: DeviceInfoDto,
    onEditAlias: () -> Unit,
    onToggleMute: () -> Unit,
    onTogglePause: () -> Unit,
    onRevoke: () -> Unit
) {
    val hb = device.heartbeat
    val isPaused = device.effectivelyPaused()
    val isMuted = device.effectivelyMuted()
    val statusLabel: String
    val statusBg: Color
    val statusBorder: Color
    val statusText: Color

    when {
        isPaused -> {
            statusLabel = "Pausado (sin alertas)"
            statusBg = PagoAlertColors.PausedBg
            statusBorder = PagoAlertColors.PausedBorder
            statusText = PagoAlertColors.PausedText
        }
        isMuted -> {
            statusLabel = "Silenciado (solo audio)"
            statusBg = PagoAlertColors.WarningBg
            statusBorder = PagoAlertColors.WarningBorder
            statusText = PagoAlertColors.WarningText
        }
        hb?.status == "online" -> {
            statusLabel = "Activo"
            statusBg = PagoAlertColors.SuccessBg
            statusBorder = PagoAlertColors.SuccessBorder
            statusText = PagoAlertColors.SuccessText
        }
        else -> {
            statusLabel = "Sin señal"
            statusBg = PagoAlertColors.PausedSlateBg
            statusBorder = PagoAlertColors.Border
            statusText = PagoAlertColors.TextSecondary
        }
    }

    PagoAlertOutlinedCard {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Text(
                        text = device.alias?.takeIf { it.isNotBlank() } ?: device.deviceName,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    IconButton(onClick = onEditAlias, modifier = Modifier.size(48.dp)) {
                        Icon(Icons.Default.Edit, contentDescription = "Editar alias", modifier = Modifier.size(18.dp))
                    }
                }
                Surface(
                    shape = CircleShape,
                    color = statusBg,
                    border = BorderStroke(1.dp, statusBorder)
                ) {
                    Text(
                        text = statusLabel,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = statusText
                    )
                }
            }

            if (hb != null) {
                val meta = buildList {
                    hb.batteryPct?.let { add("Batería $it%") }
                    if (hb.volumeZero == true) add("¡Volumen en 0!")
                    if (hb.btConnected == true) add("Parlante BT")
                }.joinToString(" · ")
                if (meta.isNotBlank()) {
                    Text(meta, style = MaterialTheme.typography.bodySmall, color = PagoAlertColors.TextSecondary)
                }
            }

            Text(
                text = when {
                    isPaused -> "Este equipo no recibe avisos ni cobros en pantalla hasta reanudarlo."
                    isMuted -> "Solo apaga voz y avisos push: el trabajador sigue viendo los cobros en pantalla."
                    else -> "Silenciar apaga solo el audio; Pausar detiene todas las alertas; Revocar elimina el equipo."
                },
                style = MaterialTheme.typography.bodySmall,
                color = PagoAlertColors.TextSecondary
            )

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = onToggleMute,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(
                        if (isMuted) Icons.AutoMirrored.Filled.VolumeUp else Icons.AutoMirrored.Filled.VolumeOff,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(if (isMuted) "Con voz" else "Silenciar", maxLines = 1)
                }
                OutlinedButton(
                    onClick = onTogglePause,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(
                        if (isPaused) Icons.Default.PlayArrow else Icons.Default.Pause,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(if (isPaused) "Reanudar" else "Pausar", maxLines = 1)
                }
                OutlinedButton(
                    onClick = onRevoke,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, PagoAlertColors.DangerBorder)
                ) {
                    Text("Revocar", color = PagoAlertColors.Danger, maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun OwnerSettingsTab(
    settings: pe.yapealert.core.domain.model.TenantSettings,
    onToggleSecurityCode: (Boolean) -> Unit,
    onToggleQuickPause: () -> Unit,
    onSaveActiveHours: (ActiveHoursConfig) -> Unit,
    onOpenPermissionsWizard: () -> Unit,
    onOpenTerms: () -> Unit,
    onLogout: () -> Unit,
    onVersionTap: () -> Unit
) {
    var hoursEnabled by remember(settings.activeHours.enabled) { mutableStateOf(settings.activeHours.enabled) }
    var selectedDays by remember(settings.activeHours.days) { mutableStateOf(settings.activeHours.days.toSet()) }
    var startHhmm by remember(settings.activeHours.startHhmm) { mutableStateOf(settings.activeHours.startHhmm) }
    var endHhmm by remember(settings.activeHours.endHhmm) { mutableStateOf(settings.activeHours.endHhmm) }

    val quickPaused = !settings.quickPauseUntil.isNullOrBlank() &&
        runCatching { Instant.parse(settings.quickPauseUntil).isAfter(Instant.now()) }.getOrDefault(false)

    val dayLabels = listOf(1 to "L", 2 to "M", 3 to "X", 4 to "J", 5 to "V", 6 to "S", 7 to "D")

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        contentPadding = PaddingValues(vertical = 12.dp)
    ) {
        item {
            PagoAlertOutlinedCard {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Preferencias de cobros", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                            Text("Código de seguridad en pantalla (solo visual)", fontWeight = FontWeight.SemiBold)
                            Text(
                                "Se muestra temporalmente en pantalla y nunca se lee en voz alta.",
                                style = MaterialTheme.typography.bodySmall,
                                color = PagoAlertColors.TextSecondary
                            )
                        }
                        Switch(
                            checked = settings.showSecurityCode,
                            onCheckedChange = onToggleSecurityCode
                        )
                    }

                    HorizontalDivider(color = PagoAlertColors.Border)

                    OutlinedButton(
                        onClick = onToggleQuickPause,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.PauseCircle, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(if (quickPaused) "Desactivar pausa rápida (1h)" else "Pausa rápida 1 hora (modo personal)")
                    }
                }
            }
        }

        // Full schedule editor
        item {
            PagoAlertOutlinedCard {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Horario comercial", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Text(
                                "Solo anuncia pagos dentro de los días y horas elegidos.",
                                style = MaterialTheme.typography.bodySmall,
                                color = PagoAlertColors.TextSecondary
                            )
                        }
                        Switch(checked = hoursEnabled, onCheckedChange = { hoursEnabled = it })
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        dayLabels.forEach { (dayNum, label) ->
                            val selected = dayNum in selectedDays
                            FilterChip(
                                selected = selected,
                                onClick = {
                                    selectedDays = if (selected) selectedDays - dayNum else selectedDays + dayNum
                                },
                                label = { Text(label) }
                            )
                        }
                    }

                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedTextField(
                            value = startHhmm,
                            onValueChange = { startHhmm = it.take(5) },
                            label = { Text("Desde (HH:mm)") },
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedTextField(
                            value = endHhmm,
                            onValueChange = { endHhmm = it.take(5) },
                            label = { Text("Hasta (HH:mm)") },
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f)
                        )
                    }

                    Button(
                        onClick = {
                            onSaveActiveHours(
                                ActiveHoursConfig(
                                    enabled = hoursEnabled,
                                    days = selectedDays.sorted(),
                                    startHhmm = startHhmm.trim(),
                                    endHhmm = endHhmm.trim()
                                )
                            )
                        },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Text("Guardar horario")
                    }
                }
            }
        }

        item {
            PagoAlertOutlinedCard {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedButton(
                        onClick = onOpenPermissionsWizard,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Text("Permisos de batería y notificaciones")
                    }
                    OutlinedButton(
                        onClick = onOpenTerms,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Text("Términos y Condiciones")
                    }
                    OutlinedButton(
                        onClick = onLogout,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, PagoAlertColors.DangerBorder)
                    ) {
                        Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, tint = PagoAlertColors.Danger)
                        Spacer(Modifier.width(8.dp))
                        Text("Cerrar sesión", color = PagoAlertColors.Danger)
                    }
                }
            }
        }

        item {
            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text(
                    text = "PagoAlert v2.0.0",
                    style = MaterialTheme.typography.labelSmall,
                    color = PagoAlertColors.TextSubtle,
                    modifier = Modifier
                        .clickable(
                            indication = null,
                            interactionSource = remember { MutableInteractionSource() }
                        ) { onVersionTap() }
                        .padding(12.dp)
                )
            }
        }
    }
}

@Composable
private fun PinPromptDialog(
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    var pin by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Ingresa tu PIN de 4 dígitos") },
        text = {
            OutlinedTextField(
                value = pin,
                onValueChange = { pin = it.filter { c -> c.isDigit() }.take(4) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                shape = RoundedCornerShape(12.dp)
            )
        },
        confirmButton = {
            Button(onClick = { onConfirm(pin) }, enabled = pin.length == 4) { Text("Confirmar") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancelar") }
        }
    )
}

@Composable
private fun EditAliasDialog(
    initialAlias: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    var alias by remember(initialAlias) { mutableStateOf(initialAlias) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Nombre de caja / trabajador") },
        text = {
            OutlinedTextField(
                value = alias,
                onValueChange = { alias = it.take(40) },
                label = { Text("Ej. Caja Principal / Mostrador") },
                singleLine = true,
                shape = RoundedCornerShape(12.dp)
            )
        },
        confirmButton = {
            Button(onClick = { onConfirm(alias) }, enabled = alias.isNotBlank()) { Text("Guardar") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancelar") }
        }
    )
}

@Composable
private fun PairingQrDialog(
    code: String,
    qrPayload: String,
    expiresAt: String,
    onRegenerate: () -> Unit,
    onDismiss: () -> Unit
) {
    val qrBitmap = remember(qrPayload) { generateQrBitmap(qrPayload, 512) }
    val initialRemaining = remember(code, expiresAt) {
        runCatching {
            val expMs = Instant.parse(expiresAt).toEpochMilli()
            ((expMs - System.currentTimeMillis()) / 1_000L).toInt().coerceIn(0, 600)
        }.getOrDefault(300)
    }
    var remainingSec by remember(code) { mutableIntStateOf(initialRemaining) }

    LaunchedEffect(code) {
        while (remainingSec > 0) {
            delay(1_000L)
            remainingSec--
        }
    }
    val mm = remainingSec / 60
    val ss = remainingSec % 60
    val countdown = String.format(Locale.US, "%02d:%02d", mm, ss)

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Vincular trabajador") },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                qrBitmap?.let { bmp ->
                    Image(bitmap = bmp.asImageBitmap(), contentDescription = "Código QR", modifier = Modifier.size(200.dp))
                }
                Text(
                    text = code,
                    style = MaterialTheme.typography.headlineMedium.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.ExtraBold,
                    color = PagoAlertColors.IndigoPrimary
                )
                Text(
                    text = if (remainingSec > 0) "Vence en $countdown (un solo uso)" else "El código venció. Genera uno nuevo.",
                    style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                    color = if (remainingSec > 0) PagoAlertColors.TextSecondary else PagoAlertColors.Danger
                )
                if (remainingSec == 0) {
                    OutlinedButton(onClick = onRegenerate) {
                        Text("Regenerar código")
                    }
                }
            }
        },
        confirmButton = {
            Button(onClick = onDismiss) { Text("Listo") }
        }
    )
}

private fun generateQrBitmap(content: String, sizePx: Int): Bitmap? {
    return runCatching {
        val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx)
        val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.RGB_565)
        for (x in 0 until sizePx) {
            for (y in 0 until sizePx) {
                bmp.setPixel(x, y, if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
            }
        }
        bmp
    }.getOrNull()
}
