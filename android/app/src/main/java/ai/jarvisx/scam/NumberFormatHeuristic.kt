package ai.jarvisx.scam

/** Format-only educational signal. This is not caller identification or a fraud classifier. */
object NumberFormatHeuristic {
    fun score(raw: String): Int {
        val digits = raw.filter(Char::isDigit)
        var score = 0
        if (digits.length < 8 || digits.length > 15) score += 35
        if (digits.length >= 5 && digits.toSet().size <= 2) score += 35
        if (Regex("(\\d)\\1{3,}").containsMatchIn(digits)) score += 25
        if (raw.trim().startsWith("+")) score += 5
        return score.coerceIn(0, 100)
    }
}
