package pe.yapealert.core.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object PagoAlertColors {
    val IndigoPrimary = Color(0xFF4F46E5)
    val VioletEnd = Color(0xFF7C3AED)
    val PrimaryDark = Color(0xFF4338CA)

    val Success = Color(0xFF10B981)
    val SuccessBg = Color(0xFFECFDF5)
    val SuccessBorder = Color(0xFFA7F3D0)
    val SuccessText = Color(0xFF065F46)

    val Warning = Color(0xFFF59E0B)
    val WarningBg = Color(0xFFFFFBEB)
    val WarningBorder = Color(0xFFFDE68A)
    val WarningText = Color(0xFF92400E)

    val PausedRose = Color(0xFFE11D48)
    val PausedBg = Color(0xFFFFF1F2)
    val PausedBorder = Color(0xFFFECDD3)
    val PausedText = Color(0xFF9F1239)
    val PausedSlate = Color(0xFF64748B)
    val PausedSlateBg = Color(0xFFF1F5F9)

    val Danger = Color(0xFFEF4444)
    val DangerBg = Color(0xFFFEF2F2)
    val DangerBorder = Color(0xFFFECACA)
    val DangerText = Color(0xFF991B1B)

    val Background = Color(0xFFF8FAFC)
    val Surface = Color(0xFFFFFFFF)
    val Border = Color(0xFFE2E8F0)
    val TextPrimary = Color(0xFF0F172A)
    val TextSecondary = Color(0xFF475569)
    val TextSubtle = Color(0xFF94A3B8)

    val YapeAccent = Color(0xFF7C3AED)
    val YapeBg = Color(0xFFF5F3FF)
    val PlinAccent = Color(0xFF0D9488)
    val PlinBg = Color(0xFFF0FDFA)

    val HeroGradient = Brush.linearGradient(
        colors = listOf(IndigoPrimary, Color(0xFF6366F1), VioletEnd)
    )
}

private val PagoAlertLightScheme = lightColorScheme(
    primary = PagoAlertColors.IndigoPrimary,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFEEF2FF),
    onPrimaryContainer = PagoAlertColors.IndigoPrimary,
    secondary = PagoAlertColors.VioletEnd,
    onSecondary = Color.White,
    secondaryContainer = PagoAlertColors.YapeBg,
    onSecondaryContainer = PagoAlertColors.VioletEnd,
    tertiary = PagoAlertColors.Success,
    onTertiary = Color.White,
    background = PagoAlertColors.Background,
    onBackground = PagoAlertColors.TextPrimary,
    surface = PagoAlertColors.Surface,
    onSurface = PagoAlertColors.TextPrimary,
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = PagoAlertColors.TextSecondary,
    outline = PagoAlertColors.Border,
    error = PagoAlertColors.Danger,
    onError = Color.White,
    errorContainer = PagoAlertColors.DangerBg,
    onErrorContainer = PagoAlertColors.DangerText
)

private val PagoAlertShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(24.dp)
)

private val PagoAlertTypography = Typography(
    headlineLarge = TextStyle(
        fontSize = 28.sp,
        lineHeight = 32.sp,
        fontWeight = FontWeight.ExtraBold,
        letterSpacing = (-0.5).sp
    ),
    headlineMedium = TextStyle(
        fontSize = 24.sp,
        lineHeight = 29.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.3).sp
    ),
    headlineSmall = TextStyle(
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.Bold
    ),
    titleLarge = TextStyle(
        fontSize = 18.sp,
        lineHeight = 24.sp,
        fontWeight = FontWeight.Bold
    ),
    titleMedium = TextStyle(
        fontSize = 16.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.SemiBold
    ),
    bodyLarge = TextStyle(
        fontSize = 15.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.Normal
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Normal
    ),
    bodySmall = TextStyle(
        fontSize = 13.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.Normal
    ),
    labelLarge = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold
    ),
    labelMedium = TextStyle(
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.SemiBold
    ),
    labelSmall = TextStyle(
        fontSize = 11.sp,
        lineHeight = 15.sp,
        fontWeight = FontWeight.Medium
    )
)

@Composable
fun PagoAlertTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = PagoAlertLightScheme,
        shapes = PagoAlertShapes,
        typography = PagoAlertTypography,
        content = content
    )
}
