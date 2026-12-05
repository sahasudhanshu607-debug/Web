package ai.jarvisx

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import org.junit.Rule
import org.junit.Test

class MainActivityTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun homeMakesMissingAiRuntimeExplicit() {
        compose.onNodeWithText("JARVIS X").assertIsDisplayed()
        compose.onNodeWithText("AI answers unavailable · model not installed").assertIsDisplayed()
        compose.onNodeWithText("LOCAL FIRST").assertIsDisplayed()
    }
}
