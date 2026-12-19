package pe.yapealert.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import dagger.hilt.android.AndroidEntryPoint
import pe.yapealert.core.domain.model.DeviceRole
import pe.yapealert.core.security.SecureCredentialStore
import pe.yapealert.core.ui.PagoAlertTheme
import pe.yapealert.feature.onboarding.OemHealthChecker
import pe.yapealert.feature.onboarding.OemPermissionsWizardScreen
import pe.yapealert.feature.onboarding.OwnerAuthScreen
import pe.yapealert.feature.onboarding.RoleSelectorScreen
import pe.yapealert.feature.onboarding.WorkerPairScreen
import pe.yapealert.feature.owner.OwnerDashboardScreen
import pe.yapealert.feature.worker.WorkerDashboardScreen
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : ComponentActivity() {

    @Inject lateinit var credentialStore: SecureCredentialStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val initialRoute = resolveStartDestination()
        setContent {
            PagoAlertTheme {
                PagoAlertNavHost(startDestination = initialRoute)
            }
        }
    }

    private fun resolveStartDestination(): String {
        val session = credentialStore.getStoreContext() ?: return Routes.ROLE_SELECTOR
        return when (session.role) {
            DeviceRole.OWNER_LISTENER -> {
                if (OemHealthChecker.getSnapshot(this).allCriticalReady) Routes.OWNER_DASHBOARD
                else Routes.OWNER_PERMISSIONS
            }
            DeviceRole.WORKER_SPEAKER -> Routes.WORKER_DASHBOARD
        }
    }
}

private object Routes {
    const val ROLE_SELECTOR = "role_selector"
    const val OWNER_AUTH = "owner_auth"
    const val OWNER_PERMISSIONS = "owner_permissions"
    const val OWNER_DASHBOARD = "owner_dashboard"
    const val WORKER_PAIR = "worker_pair"
    const val WORKER_DASHBOARD = "worker_dashboard"
}

@Composable
private fun PagoAlertNavHost(startDestination: String) {
    val navController = rememberNavController()
    val context = androidx.compose.ui.platform.LocalContext.current

    NavHost(navController = navController, startDestination = startDestination) {
        composable(Routes.ROLE_SELECTOR) {
            RoleSelectorScreen(
                onSelectOwner = { navController.navigate(Routes.OWNER_AUTH) },
                onSelectWorker = { navController.navigate(Routes.WORKER_PAIR) }
            )
        }
        composable(Routes.OWNER_AUTH) {
            OwnerAuthScreen(
                onBack = { navController.popBackStack() },
                onAuthenticated = {
                    val dest = if (OemHealthChecker.getSnapshot(context).allCriticalReady) {
                        Routes.OWNER_DASHBOARD
                    } else {
                        Routes.OWNER_PERMISSIONS
                    }
                    navController.navigate(dest) {
                        popUpTo(Routes.ROLE_SELECTOR) { inclusive = true }
                    }
                }
            )
        }
        composable(Routes.OWNER_PERMISSIONS) {
            OemPermissionsWizardScreen(
                onFinished = {
                    navController.navigate(Routes.OWNER_DASHBOARD) {
                        popUpTo(Routes.OWNER_PERMISSIONS) { inclusive = true }
                    }
                }
            )
        }
        composable(Routes.OWNER_DASHBOARD) {
            OwnerDashboardScreen(
                onOpenPermissionsWizard = { navController.navigate(Routes.OWNER_PERMISSIONS) },
                onLoggedOut = {
                    navController.navigate(Routes.ROLE_SELECTOR) {
                        popUpTo(0) { inclusive = true }
                    }
                }
            )
        }
        composable(Routes.WORKER_PAIR) {
            WorkerPairScreen(
                onBack = { navController.popBackStack() },
                onPaired = {
                    navController.navigate(Routes.WORKER_DASHBOARD) {
                        popUpTo(Routes.ROLE_SELECTOR) { inclusive = true }
                    }
                }
            )
        }
        composable(Routes.WORKER_DASHBOARD) {
            WorkerDashboardScreen(
                onRevokedOrLoggedOut = {
                    navController.navigate(Routes.ROLE_SELECTOR) {
                        popUpTo(0) { inclusive = true }
                    }
                }
            )
        }
    }
}
