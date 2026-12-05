package ai.jarvisx.scam

import org.junit.Assert.assertEquals
import org.junit.Test

class NumberFormatHeuristicTest {
    @Test fun ordinaryLookingNumberGetsOnlyInternationalPrefixSignal() {
        assertEquals(5, NumberFormatHeuristic.score("+91 98765 43210"))
    }

    @Test fun repeatedDigitsAreReportedAsFormatOnlySignal() {
        assertEquals(95, NumberFormatHeuristic.score("11111"))
    }

    @Test fun scoreIsBounded() {
        assertEquals(0, NumberFormatHeuristic.score("1234567890"))
        assertEquals(100, NumberFormatHeuristic.score("+111111111111111111"))
    }
}
