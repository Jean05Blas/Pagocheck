package pe.yapealert.core.security

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import dagger.hilt.android.qualifiers.ApplicationContext
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Reads the primary signing certificate SHA-256 of an installed package
 * so spoofed / cloned payment apps cannot inject fake notifications.
 */
@Singleton
class ApkSignatureVerifier @Inject constructor(
    @ApplicationContext private val context: Context
) {
    fun getCertSha256(packageName: String): String? {
        return runCatching {
            val pm = context.packageManager
            val flags = PackageManager.GET_SIGNING_CERTIFICATES
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, flags)
            }
            val signingInfo = info.signingInfo ?: return null
            val signers = if (signingInfo.hasMultipleSigners()) {
                signingInfo.apkContentsSigners
            } else {
                signingInfo.signingCertificateHistory
            }
            val firstCert = signers.firstOrNull()?.toByteArray() ?: return null
            MessageDigest.getInstance("SHA-256")
                .digest(firstCert)
                .joinToString("") { "%02x".format(it) }
        }.getOrNull()
    }
}
