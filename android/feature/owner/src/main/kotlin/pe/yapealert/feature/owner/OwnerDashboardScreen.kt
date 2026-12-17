package pe.yapealert.feature.owner

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.QrCode2
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import pe.yapealert.core.domain.audio.AnnouncementFormatter
import pe.yapealert.feature.onboarding.ServerConfigDialog

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OwnerDashboardScreen(
    onOpenPermissionsWizard: () -> Unit,
    onLoggedOut: () -> Unit,
    viewModel: OwnerViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val lifecycleOwner = LocalLifecycleOwner.current
    var pendingPinAction by remember { mutableStateOf<((String) -> Unit)?>(null) }
    var showAdminUnlockDialog by remember { mutableStateOf(false) }
    var showServerDialog by remember { mutableStateOf(false) }
    var showAdminView by remember { mutableStateOf(false) }

    LaunchedEffect(state.admin.unlocked) {
        if (!state.admin.unlocked) showAdminView = false
    }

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
        topBar = {
            TopAppBar(
                title = { Text(state.businessName.ifBlank { "Panel Dueño" }) },
                actions = {
                    IconButton(onClick = { showServerDialog = true }) {
                        Icon(Icons.Default.Dns, contentDescription = "Servidor remoto")
                    }
                    IconButton(onClick = {
                        if (state.admin.unlocked) showAdminView = !showAdminView
                        else showAdminUnlockDialog = true
                    }) {
                        Icon(
                            Icons.Default.AdminPanelSettings,
                            contentDescription = "Operador / Admin",
                            tint = if (state.admin.unlocked) MaterialTheme.colorScheme.primary else LocalContentColor.current
                        )
                    }
                    IconButton(onClick = { viewModel.refreshAll() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Actualizar")
                    }
                }
            )
        }
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            if (state.admin.unlocked) {
                TabRow(selectedTabIndex = if (showAdminView) 1 else 0) {
                    Tab(selected = !showAdminView, onClick = { showAdminView = false }, text = { Text("Mi Negocio") })
                    Tab(selected = showAdminView, onClick = { showAdminView = true }, text = { Text("Admin Operador") })
                }
            }

            if (showAdminView && state.admin.unlocked) {
                OwnerAdminSection(
                    adminState = state.admin,
                    onRefresh = { viewModel.refreshAdminData() },
                    onLockAdmin = { viewModel.lockAdmin() },
                    onUpdateSubscription = { tid, action, days, ref ->
                        viewModel.updateSubscription(tid, action, days, ref)
                    },
                    onTestRegex = { pat, txt -> viewModel.testAdminRegex(pat, txt) },
                    onPublishRegex = { prov, pkg, pat, prio ->
                        viewModel.publishAdminRegex(prov, pkg, pat, prio)
                    }
                )
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    contentPadding = PaddingValues(vertical = 12.dp)
                ) {
                    item {
                        viewModel.subscriptionBanner()?.let { warning ->
                            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
                                Text(warning, modifier = Modifier.padding(14.dp), color = MaterialTheme.colorScheme.onErrorContainer)
                            }
                        }
                    }

                    item {
                        ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                val ready = state.health.allCriticalReady
                                Text(
                                    text = if (ready) "Semáforo: Sistema Activo 24/7" else "Semáforo: Faltan permisos críticos",
                                    fontWeight = FontWeight.Bold,
                                    color = if (ready) Color(0xFF16A34A) else Color(0xFFDC2626)
                                )
                                Text(
                                    "Plan: ${state.summary.subscriptionStatus.uppercase()} • Cola offline: ${state.pendingOutboxCount}",
                                    style = MaterialTheme.typography.bodySmall
                                )
                                if (!ready) {
                                    Button(onClick = onOpenPermissionsWizard) {
                                        Text("Reparar permisos")
                                    }
                                }
                            }
                        }
                    }

                    item {
                        ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text("Resumen de cobros", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                                    IconButton(onClick = { viewModel.toggleHideAmounts() }) {
                                        Icon(
                                            imageVector = if (state.hideAmounts) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                            contentDescription = "Ocultar cifras"
                                        )
                                    }
                                }
                                val mask = "S/ ****"
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    SummaryStat("Hoy", if (state.hideAmounts) mask else AnnouncementFormatter.formatCurrencyDisplay(state.summary.todayCents))
                                    SummaryStat("Ayer", if (state.hideAmounts) mask else AnnouncementFormatter.formatCurrencyDisplay(state.summary.yesterdayCents))
                                    SummaryStat("7 días", if (state.hideAmounts) mask else AnnouncementFormatter.formatCurrencyDisplay(state.summary.last7DaysCents))
                                }
                            }
                        }
                    }

                    item {
                        ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text("Controles rápidos (requiere PIN)", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Text("Mostrar código de seguridad en pantalla")
                                    Switch(
                                        checked = state.settings.showSecurityCode,
                                        onCheckedChange = { next ->
                                            pendingPinAction = { pin -> viewModel.toggleShowSecurityCode(next, pin) }
                                        }
                                    )
                                }
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Text("Horario comercial activo")
                                    Switch(
                                        checked = state.settings.activeHours.enabled,
                                        onCheckedChange = { next ->
                                            pendingPinAction = { pin -> viewModel.toggleActiveHours(next, pin) }
                                        }
                                    )
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(
                                        onClick = { pendingPinAction = { pin -> viewModel.toggleQuickPause1Hour(pin) } },
                                        modifier = Modifier.weight(1f)
                                    ) {
                                        Text("Pausa rápida 1h")
                                    }
                                    Button(
                                        onClick = { pendingPinAction = { pin -> viewModel.generatePairingCode(pin) } },
                                        modifier = Modifier.weight(1f)
                                    ) {
                                        Icon(Icons.Default.QrCode2, contentDescription = null)
                                        Spacer(Modifier.width(6.dp))
                                        Text("Vincular caja")
                                    }
                                }
                            }
                        }
                    }

                    item {
                        Text("Cajas / Trabajadores vinculados", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    }
                    items(state.devices.filter { it.role == "worker_speaker" && !it.isRevoked }, key = { it.id }) { dev ->
                        ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier.padding(14.dp).fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column {
                                    Text(dev.deviceName, fontWeight = FontWeight.Medium)
                                    Text("Última conexión: ${dev.lastSeenAt ?: "Reciente"}", style = MaterialTheme.typography.bodySmall)
                                }
                                TextButton(onClick = {
                                    pendingPinAction = { pin -> viewModel.revokeWorker(dev.id, pin) }
                                }) {
                                    Text("Revocar", color = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                    }

                    item {
                        Text("Últimos cobros capturados", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    }
                    items(state.recentLocalCaptures, key = { it.clientEventId }) { item ->
                        ListItem(
                            headlineContent = {
                                Text(
                                    if (item.isGroupedSummary) "Pagos agrupados (${item.provider})"
                                    else if (state.hideAmounts) "${item.senderName} • S/ ****"
                                    else "${item.senderName} • ${AnnouncementFormatter.formatCurrencyDisplay(item.amountCents)}"
                                )
                            },
                            supportingContent = { Text("${item.provider.uppercase()} • Estado: ${item.status}") }
                        )
                    }

                    item {
                        OutlinedButton(
                            onClick = {
                                viewModel.logoutOwner()
                                onLoggedOut()
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Cerrar sesión en este equipo")
                        }
                    }
                }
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

    if (showAdminUnlockDialog) {
        AdminUnlockDialog(
            onDismiss = { showAdminUnlockDialog = false },
            onConfirm = { key ->
                showAdminUnlockDialog = false
                viewModel.unlockAdmin(key)
                showAdminView = true
            }
        )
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

    state.pairingCode?.let { pairing ->
        PairingQrDialog(
            code = pairing.code,
            qrPayload = pairing.qrPayload,
            onDismiss = { viewModel.dismissPairingCode() }
        )
    }

    state.error?.let { err ->
        AlertDialog(
            onDismissRequest = { viewModel.clearMessages() },
            confirmButton = { TextButton(onClick = { viewModel.clearMessages() }) { Text("OK") } },
            title = { Text("Aviso") },
            text = { Text(err) }
        )
    }
}

@Composable
private fun SummaryStat(label: String, value: String) {
    Column {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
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
                singleLine = true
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
private fun AdminUnlockDialog(
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    var adminKey by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Acceso Operador / Admin") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Ingresa la Admin Key para desbloquear el monitor global y gestor de suscripciones.", style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(
                    value = adminKey,
                    onValueChange = { adminKey = it },
                    label = { Text("Admin Key") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true
                )
            }
        },
        confirmButton = {
            Button(onClick = { onConfirm(adminKey) }, enabled = adminKey.isNotBlank()) { Text("Desbloquear") }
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
    onDismiss: () -> Unit
) {
    val qrBitmap = remember(qrPayload) { generateQrBitmap(qrPayload, 512) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Vincular Trabajador") },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                qrBitmap?.let { bmp ->
                    Image(bitmap = bmp.asImageBitmap(), contentDescription = "QR", modifier = Modifier.size(200.dp))
                }
                Text("Código: $code", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text("Expira en 5 minutos (un solo uso).", style = MaterialTheme.typography.bodySmall)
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
