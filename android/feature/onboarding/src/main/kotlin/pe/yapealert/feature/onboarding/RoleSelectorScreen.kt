package pe.yapealert.feature.onboarding

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.RecordVoiceOver
import androidx.compose.material.icons.filled.Storefront
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import pe.yapealert.core.ui.PagoAlertBrandLockup
import pe.yapealert.core.ui.PagoAlertColors
import pe.yapealert.core.ui.TermsAndConditionsDialog

@Composable
fun RoleSelectorScreen(
    onSelectOwner: () -> Unit,
    onSelectWorker: () -> Unit,
    viewModel: OnboardingViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val currentServerUrl by viewModel.serverUrl.collectAsState()
    var showServerDialog by remember { mutableStateOf(false) }
    var showTerms by remember { mutableStateOf(false) }
    var versionTaps by remember { mutableIntStateOf(0) }

    Surface(modifier = Modifier.fillMaxSize(), color = PagoAlertColors.Background) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(24.dp),
            verticalArrangement = Arrangement.SpaceBetween,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(modifier = Modifier.height(12.dp))

            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                PagoAlertBrandLockup(markSize = 48.dp)
                Text(
                    text = "Tus cobros de Yape y Plin, anunciados al instante.",
                    style = MaterialTheme.typography.bodyLarge,
                    textAlign = TextAlign.Center,
                    color = PagoAlertColors.TextSecondary
                )
            }

            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text(
                    text = "¿Cómo funcionará este celular?",
                    style = MaterialTheme.typography.titleMedium,
                    color = PagoAlertColors.TextPrimary,
                    modifier = Modifier.padding(horizontal = 4.dp)
                )

                RoleOptionCard(
                    title = "Soy Dueño",
                    subtitle = "Administra tu negocio, lee tus cobros y gestiona tus cajas vinculadas.",
                    icon = Icons.Default.Storefront,
                    accent = PagoAlertColors.IndigoPrimary,
                    bgAccent = Color(0xFFEEF2FF),
                    onClick = onSelectOwner
                )

                RoleOptionCard(
                    title = "Soy Trabajador",
                    subtitle = "Recibe y escucha los cobros en voz alta en el mostrador.",
                    icon = Icons.Default.RecordVoiceOver,
                    accent = PagoAlertColors.Success,
                    bgAccent = PagoAlertColors.SuccessBg,
                    onClick = onSelectWorker
                )
            }

            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                TextButton(
                    onClick = { showTerms = true },
                    modifier = Modifier.heightIn(min = 48.dp)
                ) {
                    Text(
                        text = "Términos y Condiciones",
                        style = MaterialTheme.typography.labelLarge,
                        color = PagoAlertColors.IndigoPrimary
                    )
                }

                // Hidden technical server settings: opens ONLY after 7 consecutive taps on version string
                Text(
                    text = "PagoAlert v2.0.0",
                    style = MaterialTheme.typography.labelSmall,
                    color = PagoAlertColors.TextSubtle,
                    modifier = Modifier
                        .clickable(
                            indication = null,
                            interactionSource = remember { MutableInteractionSource() }
                        ) {
                            versionTaps++
                            if (versionTaps >= 7) {
                                versionTaps = 0
                                viewModel.clearServerTestStatus()
                                showServerDialog = true
                            }
                        }
                        .padding(horizontal = 16.dp, vertical = 8.dp)
                )
            }
        }
    }

    if (showTerms) {
        TermsAndConditionsDialog(onDismiss = { showTerms = false })
    }

    if (showServerDialog) {
        ServerConfigDialog(
            initialUrl = currentServerUrl,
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
}

@Composable
private fun RoleOptionCard(
    title: String,
    subtitle: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    accent: Color,
    bgAccent: Color,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = PagoAlertColors.Surface,
        border = BorderStroke(1.dp, PagoAlertColors.Border)
    ) {
        Row(
            modifier = Modifier.padding(20.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = bgAccent,
                modifier = Modifier.size(56.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = icon,
                        contentDescription = null,
                        modifier = Modifier.size(30.dp),
                        tint = accent
                    )
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = PagoAlertColors.TextPrimary
                )
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = PagoAlertColors.TextSecondary
                )
            }
        }
    }
}

@Composable
fun ServerConfigDialog(
    initialUrl: String,
    isTesting: Boolean,
    statusMessage: String?,
    statusOk: Boolean?,
    onTest: (String) -> Unit,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit
) {
    var urlInput by remember(initialUrl) { mutableStateOf(initialUrl) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Ajustes técnicos del servidor") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "Solo para soporte técnico. Ingresa la URL del servidor:",
                    style = MaterialTheme.typography.bodySmall
                )
                OutlinedTextField(
                    value = urlInput,
                    onValueChange = { urlInput = it },
                    label = { Text("URL Base") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    AssistChip(
                        onClick = { urlInput = "https://yapevoz-api-7cic.onrender.com" },
                        label = { Text("Producción") }
                    )
                    AssistChip(
                        onClick = { urlInput = "http://10.0.2.2:3000" },
                        label = { Text("Emulador") }
                    )
                    AssistChip(
                        onClick = { urlInput = "http://127.0.0.1:3000" },
                        label = { Text("ADB") }
                    )
                }
                OutlinedButton(
                    onClick = { onTest(urlInput) },
                    enabled = !isTesting,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                ) {
                    if (isTesting) CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    else Text("Probar conexión")
                }
                statusMessage?.let { msg ->
                    Text(
                        text = msg,
                        style = MaterialTheme.typography.bodySmall,
                        color = when (statusOk) {
                            true -> PagoAlertColors.SuccessText
                            false -> PagoAlertColors.Danger
                            null -> PagoAlertColors.TextSecondary
                        }
                    )
                }
            }
        },
        confirmButton = {
            Button(onClick = { onSave(urlInput) }, enabled = urlInput.isNotBlank()) {
                Text("Guardar")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cerrar") }
        }
    )
}
