package pe.yapealert.feature.owner

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import pe.yapealert.core.domain.audio.AnnouncementFormatter
import pe.yapealert.core.network.dto.AdminTenantOverviewDto

@Composable
fun OwnerAdminSection(
    adminState: AdminPanelState,
    onRefresh: () -> Unit,
    onLockAdmin: () -> Unit,
    onUpdateSubscription: (tenantId: String, action: String, days: Int, paymentRef: String) -> Unit,
    onTestRegex: (pattern: String, text: String) -> Unit,
    onPublishRegex: (provider: String, packageName: String, pattern: String, priority: Int) -> Unit
) {
    var subTab by remember { mutableIntStateOf(0) } // 0=Locales, 1=Regex, 2=Logs
    var editingTenant by remember { mutableStateOf<AdminTenantOverviewDto?>(null) }

    Column(modifier = Modifier.fillMaxSize()) {
        TabRow(selectedTabIndex = subTab) {
            Tab(selected = subTab == 0, onClick = { subTab = 0 }, text = { Text("Locales (${adminState.overview.tenants.size})") })
            Tab(selected = subTab == 1, onClick = { subTab = 1 }, text = { Text("Regex v${adminState.regexRules.version}") })
            Tab(selected = subTab == 2, onClick = { subTab = 2 }, text = { Text("Logs") })
        }

        if (adminState.loading) {
            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        }

        when (subTab) {
            0 -> AdminTenantsView(
                adminState = adminState,
                onRefresh = onRefresh,
                onLockAdmin = onLockAdmin,
                onManageSubscription = { editingTenant = it }
            )
            1 -> AdminRegexView(
                adminState = adminState,
                onTestRegex = onTestRegex,
                onPublishRegex = onPublishRegex
            )
            2 -> AdminLogsView(adminState = adminState)
        }
    }

    editingTenant?.let { tenant ->
        SubscriptionActionDialog(
            tenant = tenant,
            onDismiss = { editingTenant = null },
            onSubmit = { action, days, ref ->
                editingTenant = null
                onUpdateSubscription(tenant.id, action, days, ref)
            }
        )
    }
}

@Composable
private fun AdminTenantsView(
    adminState: AdminPanelState,
    onRefresh: () -> Unit,
    onLockAdmin: () -> Unit,
    onManageSubscription: (AdminTenantOverviewDto) -> Unit
) {
    val s = adminState.overview.summary
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(vertical = 12.dp)
    ) {
        item {
            ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Monitor Global", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        TextButton(onClick = onLockAdmin) { Text("Bloquear Admin") }
                    }
                    Text(
                        "Total: ${s.totalTenants} • Online: ${s.onlineCount} • Verificando: ${s.verifyingCount} • Sin señal: ${s.offlineCount}",
                        style = MaterialTheme.typography.bodySmall
                    )
                    Text(
                        "Trials: ${s.activeTrials} • Gracia: ${s.pastDueCount} • Suspendidos: ${s.suspendedCount}",
                        style = MaterialTheme.typography.bodySmall
                    )
                    OutlinedButton(onClick = onRefresh) { Text("Actualizar monitor") }
                }
            }
        }

        items(adminState.overview.tenants, key = { it.id }) { t ->
            ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(t.businessName, fontWeight = FontWeight.SemiBold)
                        val hbColor = when (t.heartbeat.status) {
                            "online" -> Color(0xFF16A34A)
                            "verifying" -> Color(0xFFD97706)
                            else -> Color(0xFFDC2626)
                        }
                        Text(t.heartbeat.status.uppercase(), color = hbColor, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                    }
                    Text("Tel: ${t.ownerPhone} • Plan: ${t.subscriptionStatus.uppercase()}", style = MaterialTheme.typography.bodySmall)
                    t.lastPayment?.let { lp ->
                        Text(
                            "Último: ${AnnouncementFormatter.formatCurrencyDisplay(lp.amountCents)} (${lp.provider}) - ${lp.senderName}",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        TextButton(onClick = { onManageSubscription(t) }) {
                            Text("Suscripción / Cobro")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AdminRegexView(
    adminState: AdminPanelState,
    onTestRegex: (String, String) -> Unit,
    onPublishRegex: (String, String, String, Int) -> Unit
) {
    var provider by remember { mutableStateOf("yape") }
    var pkg by remember { mutableStateOf("com.bcp.innovacxion.yapeapp") }
    var pattern by remember {
        mutableStateOf("(?i)^(?P<sender>.+?)\\s+te\\s+envi[oó]\\s+un\\s+pago\\s+por\\s+S/\\s*(?P<amount>[0-9]+(?:\\.[0-9]{1,2})?)")
    }
    var sampleText by remember { mutableStateOf("Juan Perez te envió un pago por S/ 25.50") }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(vertical = 12.dp)
    ) {
        item {
            ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Probador y Publicación Regex", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    OutlinedTextField(value = provider, onValueChange = { provider = it }, label = { Text("Proveedor") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = pkg, onValueChange = { pkg = it }, label = { Text("Package Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = pattern, onValueChange = { pattern = it }, label = { Text("Patrón RE2") }, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = sampleText, onValueChange = { sampleText = it }, label = { Text("Texto de prueba") }, modifier = Modifier.fillMaxWidth())

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { onTestRegex(pattern, sampleText) }, modifier = Modifier.weight(1f)) {
                            Text("Probar")
                        }
                        Button(onClick = { onPublishRegex(provider.trim(), pkg.trim(), pattern, 25) }, modifier = Modifier.weight(1f)) {
                            Text("Publicar")
                        }
                    }

                    adminState.regexTestResult?.let { res ->
                        Text(
                            text = if (res.matched) {
                                "MATCH: ${res.senderName ?: "?"} | ${res.amountCents?.let { AnnouncementFormatter.formatCurrencyDisplay(it) } ?: "?"} | cód: ${res.securityCode ?: "-"}"
                            } else {
                                "NO MATCH: ${res.error ?: "sin coincidencia"}"
                            },
                            color = if (res.matched) Color(0xFF16A34A) else MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }

        items(adminState.regexRules.rules, key = { it.id }) { rule ->
            ElevatedCard(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text("${rule.provider} • p=${rule.priority} • v${rule.version}", fontWeight = FontWeight.SemiBold)
                    Text(rule.packageName, style = MaterialTheme.typography.bodySmall)
                    Text(rule.pattern, style = MaterialTheme.typography.labelSmall, maxLines = 2)
                }
            }
        }
    }
}

@Composable
private fun AdminLogsView(adminState: AdminPanelState) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
        contentPadding = PaddingValues(vertical = 12.dp)
    ) {
        items(adminState.auditLogs, key = { it.id }) { log ->
            ListItem(
                headlineContent = { Text(log.action, fontWeight = FontWeight.Medium) },
                supportingContent = {
                    Text("${log.businessName ?: "Sistema"} • ${log.actorType} • ${log.createdAt}")
                }
            )
        }
    }
}

@Composable
private fun SubscriptionActionDialog(
    tenant: AdminTenantOverviewDto,
    onDismiss: () -> Unit,
    onSubmit: (action: String, days: Int, paymentRef: String) -> Unit
) {
    var daysStr by remember { mutableStateOf("30") }
    var ref by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Suscripción: ${tenant.businessName}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Estado actual: ${tenant.subscriptionStatus.uppercase()}", style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(
                    value = daysStr,
                    onValueChange = { daysStr = it.filter { c -> c.isDigit() }.take(3) },
                    label = { Text("Días (ej. 30)") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = ref,
                    onValueChange = { ref = it },
                    label = { Text("Ref. pago Yape/Plin (opcional)") },
                    singleLine = true
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(onClick = { onSubmit("suspend", 1, ref) }) { Text("Suspender") }
                    OutlinedButton(onClick = { onSubmit("reactivate", daysStr.toIntOrNull() ?: 30, ref) }) { Text("Reactivar") }
                }
            }
        },
        confirmButton = {
            Button(onClick = { onSubmit("extend", daysStr.toIntOrNull() ?: 30, ref) }) {
                Text("Extender / Activar")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cerrar") }
        }
    )
}
