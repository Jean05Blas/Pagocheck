package pe.yapealert.core.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
fun TermsAndConditionsDialog(
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Términos y Condiciones — PagoAlert", style = MaterialTheme.typography.titleLarge)
                Text(
                    "Versión piloto 2026-12-v1",
                    style = MaterialTheme.typography.labelMedium,
                    color = PagoAlertColors.TextSecondary
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 380.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                TermSection(
                    title = "1. ¿Qué hace PagoAlert?",
                    body = "PagoAlert es una herramienta de apoyo para negocios que permite leer de forma local en el celular principal del dueño únicamente las notificaciones de cobro recibidas de Yape, Plin y aplicaciones bancarias permitidas, para mostrarlas y anunciarlas en voz alta en el panel del dueño y en las cajas vinculadas. No es una billetera ni un banco y no puede realizar pagos ni transferencias."
                )
                TermSection(
                    title = "2. Privacidad y código de seguridad",
                    body = "Solo procesamos los datos mínimos de cada cobro (billetera/banco, monto, nombre del remitente si aparece y fecha/hora). Cuando activas mostrar el código de seguridad de Yape (3 dígitos), este dato se muestra únicamente de forma visual y temporal: nunca se lee en voz alta ni se guarda de forma permanente."
                )
                TermSection(
                    title = "3. Responsabilidad del dueño",
                    body = "El dueño es responsable de proteger su correo, contraseña, PIN y celular principal, compartir códigos de vinculación solo con personal de confianza, revocar de inmediato el acceso de extrabajadores y verificar siempre en la app oficial de Yape, Plin o su banco ante montos altos o capturas dudosas."
                )
                TermSection(
                    title = "4. Disponibilidad del servicio piloto",
                    body = "Al tratarse de una versión piloto/prueba, PagoAlert se ofrece bajo un criterio de mejor esfuerzo. La entrega y voz de las alertas dependen de la señal de internet, ahorro de batería, permisos del sistema y formato de notificaciones de cada banco."
                )
                TermSection(
                    title = "5. Suspensión por uso indebido o falta de plan",
                    body = "Podemos pausar o suspender cuentas o equipos vinculados ante uso indebido o fraudulento, incumplimiento de estos términos, vencimiento de prueba o falta de renovación del plan."
                )
                TermSection(
                    title = "6. Contacto y actualizaciones",
                    body = "Podemos actualizar estos términos al incorporar mejoras. Para soporte piloto o solicitudes sobre tus datos, escribe a soporte@pagoalert.pe o al canal indicado por tu operador."
                )
            }
        },
        confirmButton = {
            Button(onClick = onDismiss) {
                Text("Entendido")
            }
        }
    )
}

@Composable
private fun TermSection(title: String, body: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
        Text(body, style = MaterialTheme.typography.bodySmall, color = PagoAlertColors.TextSecondary)
    }
}
