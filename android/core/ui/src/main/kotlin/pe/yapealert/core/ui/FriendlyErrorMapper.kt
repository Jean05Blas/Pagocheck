package pe.yapealert.core.ui

object FriendlyErrorMapper {
    fun toSpanish(rawMessage: String?): String {
        val msg = rawMessage.orEmpty()
        val lower = msg.lowercase()
        return when {
            lower.contains("http 401") || lower.contains("unauthorized") ->
                "Tu sesión venció o los datos no coinciden. Vuelve a ingresar."
            lower.contains("http 403") || lower.contains("forbidden") ->
                "No tienes permiso para realizar esta acción."
            lower.contains("http 404") ->
                "No encontramos ese registro o el código ya no está disponible."
            lower.contains("http 409") || lower.contains("conflict") || lower.contains("already") ->
                "Este dato ya está registrado. Intenta iniciar sesión con tu cuenta."
            lower.contains("http 429") || lower.contains("too many") ->
                "Demasiados intentos seguidos. Espera unos minutos e intenta de nuevo."
            lower.contains("http 5") || lower.contains("timeout") || lower.contains("failed to connect") ||
                lower.contains("unable to resolve host") || lower.contains("network") ->
                "No pudimos conectar. Revisa tu internet e intenta otra vez."
            msg.startsWith("HTTP ") ->
                msg.substringAfter(":").trim().ifBlank { "Ocurrió un error al procesar tu solicitud." }
            msg.isBlank() ->
                "No pudimos completar la operación. Intenta de nuevo."
            else -> msg
        }
    }
}
