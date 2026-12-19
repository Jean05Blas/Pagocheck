package pe.yapealert.feature.onboarding

import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import pe.yapealert.core.ui.PagoAlertBrandLockup
import pe.yapealert.core.ui.PagoAlertColors
import pe.yapealert.core.ui.PagoAlertOutlinedCard
import pe.yapealert.core.ui.TermsAndConditionsDialog

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OwnerAuthScreen(
    onBack: () -> Unit,
    onAuthenticated: () -> Unit,
    viewModel: OnboardingViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current

    var selectedTab by remember { mutableIntStateOf(0) } // 0 = Ingresar, 1 = Registrarse
    var email by remember(state.rememberedEmail) { mutableStateOf(state.rememberedEmail) }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var rememberEmail by remember { mutableStateOf(state.rememberedEmail.isNotBlank()) }
    var acceptedTerms by remember { mutableStateOf(false) }
    var showTermsDialog by remember { mutableStateOf(false) }
    var showResetDialog by remember { mutableStateOf(false) }

    // Guided onboarding step (when user is new and needs business details)
    var businessName by remember { mutableStateOf("") }
    var ownerPhone by remember { mutableStateOf("") }
    var pin by remember { mutableStateOf("") }
    var inviteCode by remember { mutableStateOf("") }

    LaunchedEffect(state.registeredSuccess) {
        if (state.registeredSuccess) {
            onAuthenticated()
        }
    }

    Scaffold(
        containerColor = PagoAlertColors.Background,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = PagoAlertColors.Surface),
                navigationIcon = {
                    IconButton(
                        onClick = {
                            if (state.needsOnboarding) viewModel.cancelOnboardingToAuth()
                            else onBack()
                        }
                    ) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Volver")
                    }
                },
                title = {
                    Text(if (state.needsOnboarding) "Configura tu negocio" else "Acceso Dueño")
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            if (!state.needsOnboarding) {
                Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    PagoAlertBrandLockup(markSize = 40.dp)
                }

                // Animated tabs: Ingresar | Registrarse
                SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                    SegmentedButton(
                        selected = selectedTab == 0,
                        onClick = {
                            selectedTab = 0
                            viewModel.clearMessages()
                        },
                        shape = SegmentedButtonDefaults.itemShape(index = 0, count = 2),
                        modifier = Modifier.heightIn(min = 48.dp)
                    ) {
                        Text("Ingresar")
                    }
                    SegmentedButton(
                        selected = selectedTab == 1,
                        onClick = {
                            selectedTab = 1
                            viewModel.clearMessages()
                        },
                        shape = SegmentedButtonDefaults.itemShape(index = 1, count = 2),
                        modifier = Modifier.heightIn(min = 48.dp)
                    ) {
                        Text("Registrarse")
                    }
                }

                PagoAlertOutlinedCard {
                    AnimatedContent(targetState = selectedTab, label = "auth_tab") { tab ->
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            OutlinedTextField(
                                value = email,
                                onValueChange = { email = it },
                                label = { Text("Correo electrónico") },
                                placeholder = { Text("tu@negocio.pe") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            )

                            OutlinedTextField(
                                value = password,
                                onValueChange = { password = it },
                                label = { Text("Contraseña") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                                trailingIcon = {
                                    IconButton(onClick = { showPassword = !showPassword }) {
                                        Icon(
                                            imageVector = if (showPassword) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                            contentDescription = if (showPassword) "Ocultar contraseña" else "Mostrar contraseña"
                                        )
                                    }
                                },
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            )

                            if (tab == 0) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier.clickable { rememberEmail = !rememberEmail }
                                    ) {
                                        Checkbox(
                                            checked = rememberEmail,
                                            onCheckedChange = { rememberEmail = it }
                                        )
                                        Text("Recordar correo", style = MaterialTheme.typography.bodySmall)
                                    }
                                    TextButton(onClick = { showResetDialog = true }) {
                                        Text("¿Olvidaste tu contraseña?", style = MaterialTheme.typography.labelMedium)
                                    }
                                }
                            } else {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Checkbox(
                                        checked = acceptedTerms,
                                        onCheckedChange = { acceptedTerms = it }
                                    )
                                    val termsText = buildAnnotatedString {
                                        append("Acepto los ")
                                        withStyle(
                                            SpanStyle(
                                                color = PagoAlertColors.IndigoPrimary,
                                                fontWeight = FontWeight.SemiBold,
                                                textDecoration = TextDecoration.Underline
                                            )
                                        ) {
                                            append("Términos y Condiciones")
                                        }
                                        append(" (versión piloto)")
                                    }
                                    Text(
                                        text = termsText,
                                        style = MaterialTheme.typography.bodySmall,
                                        modifier = Modifier.clickable { showTermsDialog = true }
                                    )
                                }
                            }

                            state.error?.let { err ->
                                FeedbackBox(err, isError = true)
                            }
                            state.infoMessage?.let { msg ->
                                FeedbackBox(msg, isError = false)
                            }

                            Button(
                                onClick = {
                                    if (tab == 0) {
                                        viewModel.signInWithEmail(email, password, rememberEmail)
                                    } else {
                                        viewModel.registerWithEmail(email, password, acceptedTerms)
                                    }
                                },
                                enabled = !state.isLoading,
                                modifier = Modifier.fillMaxWidth().height(52.dp),
                                shape = RoundedCornerShape(12.dp)
                            ) {
                                if (state.isLoading) {
                                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = Color.White)
                                } else {
                                    Text(if (tab == 0) "Ingresar" else "Crear cuenta")
                                }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                HorizontalDivider(modifier = Modifier.weight(1f), color = PagoAlertColors.Border)
                                Text(
                                    "  o  ",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = PagoAlertColors.TextSubtle
                                )
                                HorizontalDivider(modifier = Modifier.weight(1f), color = PagoAlertColors.Border)
                            }

                            OutlinedButton(
                                onClick = {
                                    viewModel.continueWithGoogle(
                                        activityContext = context,
                                        isRegistration = (tab == 1),
                                        acceptedTerms = acceptedTerms
                                    )
                                },
                                enabled = !state.isLoading,
                                modifier = Modifier.fillMaxWidth().height(50.dp),
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, PagoAlertColors.Border)
                            ) {
                                Text(
                                    if (tab == 0) "Continuar con Google" else "Registrarse con Google",
                                    color = PagoAlertColors.TextPrimary
                                )
                            }
                        }
                    }
                }
            } else {
                // Step 2: Guided business details after Firebase authentication
                PagoAlertOutlinedCard {
                    Column(
                        modifier = Modifier.padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Text("¡Ya casi terminamos!", style = MaterialTheme.typography.titleLarge)
                        if (state.pendingEmail.isNotBlank()) {
                            Text(
                                "Cuenta: ${state.pendingEmail}",
                                style = MaterialTheme.typography.bodySmall,
                                color = PagoAlertColors.IndigoPrimary,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Text(
                            "Completa los datos de tu local para comenzar tu prueba gratuita.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = PagoAlertColors.TextSecondary
                        )

                        OutlinedTextField(
                            value = businessName,
                            onValueChange = { businessName = it },
                            label = { Text("Nombre del negocio") },
                            placeholder = { Text("Bodega Don Pepe") },
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        )

                        OutlinedTextField(
                            value = ownerPhone,
                            onValueChange = { ownerPhone = it },
                            label = { Text("Celular") },
                            placeholder = { Text("987 654 321") },
                            supportingText = { Text("Ingresa tus 9 dígitos (con o sin +51).") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        )

                        OutlinedTextField(
                            value = pin,
                            onValueChange = { pin = it.filter { c -> c.isDigit() }.take(4) },
                            label = { Text("PIN de seguridad (4 dígitos)") },
                            supportingText = { Text("Se pedirá para revocar cajas o cambios sensibles.") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        )

                        if (state.inviteCodeRequired) {
                            OutlinedTextField(
                                value = inviteCode,
                                onValueChange = { inviteCode = it.trim() },
                                label = { Text("Código de invitación") },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            )
                        }

                        if (!state.hasAcceptedTerms) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Checkbox(
                                    checked = acceptedTerms,
                                    onCheckedChange = { acceptedTerms = it }
                                )
                                val termsText = buildAnnotatedString {
                                    append("Acepto los ")
                                    withStyle(
                                        SpanStyle(
                                            color = PagoAlertColors.IndigoPrimary,
                                            fontWeight = FontWeight.SemiBold,
                                            textDecoration = TextDecoration.Underline
                                        )
                                    ) {
                                        append("Términos y Condiciones")
                                    }
                                    append(" (versión piloto)")
                                }
                                Text(
                                    text = termsText,
                                    style = MaterialTheme.typography.bodySmall,
                                    modifier = Modifier.clickable { showTermsDialog = true }
                                )
                            }
                        }

                        state.error?.let { err ->
                            FeedbackBox(err, isError = true)
                        }

                        Button(
                            onClick = {
                                viewModel.completeBusinessOnboarding(
                                    businessName = businessName,
                                    ownerPhoneRaw = ownerPhone,
                                    pin = pin,
                                    inviteCode = inviteCode,
                                    acceptedTermsInStep2 = acceptedTerms
                                )
                            },
                            enabled = !state.isLoading,
                            modifier = Modifier.fillMaxWidth().height(52.dp),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            if (state.isLoading) {
                                CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = Color.White)
                            } else {
                                Text("Activar PagoAlert")
                            }
                        }
                    }
                }
            }
        }
    }

    if (showTermsDialog) {
        TermsAndConditionsDialog(onDismiss = { showTermsDialog = false })
    }

    if (showResetDialog) {
        var resetEmail by remember(email) { mutableStateOf(email) }
        AlertDialog(
            onDismissRequest = { showResetDialog = false },
            title = { Text("Recuperar contraseña") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Te enviaremos un correo para crear una nueva contraseña.", style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(
                        value = resetEmail,
                        onValueChange = { resetEmail = it },
                        label = { Text("Correo electrónico") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        showResetDialog = false
                        viewModel.sendPasswordReset(resetEmail)
                    },
                    enabled = resetEmail.contains("@")
                ) {
                    Text("Enviar enlace")
                }
            },
            dismissButton = {
                TextButton(onClick = { showResetDialog = false }) { Text("Cancelar") }
            }
        )
    }
}

@Composable
private fun FeedbackBox(message: String, isError: Boolean) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = if (isError) PagoAlertColors.DangerBg else PagoAlertColors.SuccessBg,
        border = BorderStroke(1.dp, if (isError) PagoAlertColors.DangerBorder else PagoAlertColors.SuccessBorder)
    ) {
        Text(
            text = message,
            modifier = Modifier.padding(12.dp),
            style = MaterialTheme.typography.bodySmall,
            color = if (isError) PagoAlertColors.DangerText else PagoAlertColors.SuccessText
        )
    }
}
