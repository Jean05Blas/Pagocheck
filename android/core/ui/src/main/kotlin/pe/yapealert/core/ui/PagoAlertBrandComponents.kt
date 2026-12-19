package pe.yapealert.core.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun PagoAlertMark(size: Dp = 44.dp) {
    Box(
        modifier = Modifier
            .size(size)
            .clip(RoundedCornerShape(size * 0.28f))
            .background(PagoAlertColors.HeroGradient),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = Icons.Default.NotificationsActive,
            contentDescription = "PagoAlert",
            tint = Color.White,
            modifier = Modifier.size(size * 0.56f)
        )
        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(size * 0.08f)
                .size(size * 0.34f)
                .clip(CircleShape)
                .background(Color.White)
                .padding(1.5.dp)
                .clip(CircleShape)
                .background(PagoAlertColors.Success),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Default.Check,
                contentDescription = null,
                tint = Color.White,
                modifier = Modifier.size(size * 0.2f)
            )
        }
    }
}

@Composable
fun PagoAlertBrandLockup(
    markSize: Dp = 40.dp,
    darkBackground: Boolean = false
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        PagoAlertMark(size = markSize)
        Text(
            text = buildAnnotatedString {
                withStyle(
                    SpanStyle(
                        color = if (darkBackground) Color.White else PagoAlertColors.TextPrimary,
                        fontWeight = FontWeight.ExtraBold
                    )
                ) {
                    append("Pago")
                }
                withStyle(
                    SpanStyle(
                        color = if (darkBackground) Color(0xFFA78BFA) else PagoAlertColors.IndigoPrimary,
                        fontWeight = FontWeight.ExtraBold
                    )
                ) {
                    append("Alert")
                }
            },
            fontSize = 22.sp,
            letterSpacing = (-0.5).sp
        )
    }
}

@Composable
fun LivePulsePill(
    label: String,
    isActive: Boolean,
    dotColor: Color = if (isActive) PagoAlertColors.Success else PagoAlertColors.Warning,
    bgColor: Color = if (isActive) PagoAlertColors.SuccessBg else PagoAlertColors.WarningBg,
    borderColor: Color = if (isActive) PagoAlertColors.SuccessBorder else PagoAlertColors.WarningBorder,
    textColor: Color = if (isActive) PagoAlertColors.SuccessText else PagoAlertColors.WarningText
) {
    val transition = rememberInfiniteTransition(label = "live_pulse")
    val pulseScale by transition.animateFloat(
        initialValue = 1f,
        targetValue = 2.0f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, easing = EaseInOut),
            repeatMode = RepeatMode.Restart
        ),
        label = "pulse_scale"
    )
    val pulseAlpha by transition.animateFloat(
        initialValue = 0.55f,
        targetValue = 0f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, easing = EaseInOut),
            repeatMode = RepeatMode.Restart
        ),
        label = "pulse_alpha"
    )

    Surface(
        shape = CircleShape,
        color = bgColor,
        border = BorderStroke(1.dp, borderColor)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Box(modifier = Modifier.size(12.dp), contentAlignment = Alignment.Center) {
                if (isActive) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .scale(pulseScale)
                            .clip(CircleShape)
                            .background(dotColor.copy(alpha = pulseAlpha))
                    )
                }
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(dotColor)
                )
            }
            Text(
                text = label,
                color = textColor,
                style = MaterialTheme.typography.labelMedium
            )
        }
    }
}

@Composable
fun PagoAlertOutlinedCard(
    modifier: Modifier = Modifier,
    containerColor: Color = PagoAlertColors.Surface,
    borderColor: Color = PagoAlertColors.Border,
    content: @Composable ColumnScope.() -> Unit
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = containerColor,
        border = BorderStroke(1.dp, borderColor),
        content = { Column(content = content) }
    )
}
