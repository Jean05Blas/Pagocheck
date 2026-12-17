package pe.yapealert.feature.onboarding

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

enum class OemBrand {
    XIAOMI,
    SAMSUNG,
    HONOR_HUAWEI,
    MOTOROLA,
    GENERIC
}

data class OwnerHealthSnapshot(
    val notificationListenerEnabled: Boolean,
    val ignoringBatteryOptimizations: Boolean,
    val postNotificationsGranted: Boolean,
    val networkConnected: Boolean,
    val oemBrand: OemBrand
) {
    val allCriticalReady: Boolean
        get() = notificationListenerEnabled && ignoringBatteryOptimizations && postNotificationsGranted
}

object OemHealthChecker {

    fun detectOemBrand(): OemBrand {
        val m = Build.MANUFACTURER.lowercase()
        val b = Build.BRAND.lowercase()
        return when {
            m.contains("xiaomi") || b.contains("redmi") || b.contains("poco") -> OemBrand.XIAOMI
            m.contains("samsung") -> OemBrand.SAMSUNG
            m.contains("honor") || m.contains("huawei") -> OemBrand.HONOR_HUAWEI
            m.contains("motorola") || b.contains("moto") -> OemBrand.MOTOROLA
            else -> OemBrand.GENERIC
        }
    }

    fun getSnapshot(context: Context): OwnerHealthSnapshot {
        val nls = NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val battery = pm.isIgnoringBatteryOptimizations(context.packageName)
        val postNotif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val netCaps = cm.getNetworkCapabilities(cm.activeNetwork)
        val online = netCaps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true

        return OwnerHealthSnapshot(
            notificationListenerEnabled = nls,
            ignoringBatteryOptimizations = battery,
            postNotificationsGranted = postNotif,
            networkConnected = online,
            oemBrand = detectOemBrand()
        )
    }

    fun openNotificationListenerSettings(context: Context) {
        val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    @SuppressLint("BatteryLife")
    fun openBatteryOptimizationSettings(context: Context) {
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:${context.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val ok = runCatching { context.startActivity(direct) }.isSuccess
        if (!ok) {
            openAppDetailsSettings(context)
        }
    }

    fun openOemAutoStartSettings(context: Context) {
        val candidates = when (detectOemBrand()) {
            OemBrand.XIAOMI -> listOf(
                Intent("miui.intent.action.OP_AUTO_START").addCategory(Intent.CATEGORY_DEFAULT),
                Intent().setComponent(
                    ComponentName(
                        "com.miui.securitycenter",
                        "com.miui.permcenter.autostart.AutoStartManagementActivity"
                    )
                )
            )
            OemBrand.HONOR_HUAWEI -> listOf(
                Intent().setComponent(
                    ComponentName(
                        "com.huawei.systemmanager",
                        "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"
                    )
                ),
                Intent().setComponent(
                    ComponentName(
                        "com.hihonor.systemmanager",
                        "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"
                    )
                )
            )
            OemBrand.SAMSUNG -> listOf(
                Intent().setComponent(
                    ComponentName(
                        "com.samsung.android.lool",
                        "com.samsung.android.sm.battery.ui.BatteryActivity"
                    )
                )
            )
            else -> emptyList()
        }

        for (intent in candidates) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (runCatching { context.startActivity(intent) }.isSuccess) {
                return
            }
        }
        openAppDetailsSettings(context)
    }

    fun openAppDetailsSettings(context: Context) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", context.packageName, null)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun oemInstructions(brand: OemBrand): List<String> = when (brand) {
        OemBrand.XIAOMI -> listOf(
            "1. Activa 'Inicio automático' (Autostart) para YapeAlert.",
            "2. En Batería selecciona 'Sin restricciones' (MIUI/HyperOS).",
            "3. En Multitarea (Recientes), mantén presionada la app y pon el candado.",
            "4. En Info de app desactiva 'Pausar actividad si no se usa'."
        )
        OemBrand.SAMSUNG -> listOf(
            "1. En Batería de la app selecciona 'No restringido'.",
            "2. Agrega YapeAlert a 'Aplicaciones nunca suspendidas automáticamente'.",
            "3. Desactiva 'Quitar permisos si no se usa'."
        )
        OemBrand.HONOR_HUAWEI -> listOf(
            "1. En Inicio de aplicaciones cambia a 'Gestión manual'.",
            "2. Activa Inicio automático, Inicio secundario y Ejecutar en segundo plano.",
            "Nota: Equipos Huawei sin Google Services no son recomendados como Trabajador."
        )
        OemBrand.MOTOROLA -> listOf(
            "1. En Batería selecciona 'Sin restricciones'.",
            "2. Desactiva 'Pausar actividad de la app si no se usa'."
        )
        OemBrand.GENERIC -> listOf(
            "1. Permite acceso a notificaciones solo para leer alertas de Yape/Plin.",
            "2. Configura la batería en 'Sin restricciones'."
        )
    }
}
