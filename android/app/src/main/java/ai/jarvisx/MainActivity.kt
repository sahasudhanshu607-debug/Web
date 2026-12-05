package ai.jarvisx

import android.provider.AlarmClock
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.jarvisx.data.Entry
import ai.jarvisx.data.MemoryDatabase
import ai.jarvisx.device.DeviceMonitor
import ai.jarvisx.device.DeviceSnapshot
import ai.jarvisx.scam.NumberFormatHeuristic
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Ink = Color(0xFF070B12)
private val Panel = Color(0xFF101925)
private val Line = Color(0xFF1D3041)
private val Cyan = Color(0xFF73E6F5)
private val Mint = Color(0xFF8CF2C8)
private val Muted = Color(0xFF8A9AAA)
private val NavItems = listOf("Home", "AI Chat", "Voice", "Phone", "Scam Guard", "Models", "Device", "Memory", "Settings")

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { JarvisXApp() }
    }
}

@Composable
private fun JarvisXApp() {
    val context = LocalContext.current
    val db = remember { MemoryDatabase.get(context) }
    var page by remember { mutableStateOf("Home") }
    var device by remember { mutableStateOf<DeviceSnapshot?>(null) }
    var baseline by remember { mutableStateOf(DeviceMonitor.cpuBaseline()) }
    var entries by remember { mutableStateOf<List<Entry>>(emptyList()) }
    var entryText by remember { mutableStateOf("") }
    var chatText by remember { mutableStateOf("") }
    var chatNotice by remember { mutableStateOf("") }
    var transcript by remember { mutableStateOf("") }
    var voiceLanguage by remember { mutableStateOf("en-IN") }
    var number by remember { mutableStateOf("") }
    var draftRecipient by remember { mutableStateOf("") }
    var draftMessage by remember { mutableStateOf("") }
    var risk by remember { mutableIntStateOf(-1) }
    var ttsReady by remember { mutableStateOf(false) }
    var tts by remember { mutableStateOf<TextToSpeech?>(null) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    DisposableEffect(context) {
        val engine = TextToSpeech(context) { status -> ttsReady = status == TextToSpeech.SUCCESS }
        tts = engine
        onDispose { engine.stop(); engine.shutdown(); tts = null }
    }

    LaunchedEffect(Unit) {
        while (true) {
            device = DeviceMonitor.read(context, baseline.first, baseline.second)
            baseline = DeviceMonitor.cpuBaseline()
            delay(1500)
        }
    }
    LaunchedEffect(page) { if (page == "Memory") entries = db.entries().all() }

    val speechLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val spoken = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
        if (result.resultCode == android.app.Activity.RESULT_OK && spoken != null) {
            transcript = spoken
            chatText = spoken
            page = "AI Chat"
            chatNotice = "Voice captured. No AI model is installed yet, so this has not been interpreted or sent anywhere."
        }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch { snackbar.showSnackbar("Selected file access was granted by you. File indexing is not implemented yet.") }
    }

    MaterialTheme(colorScheme = darkColorScheme(
        primary = Cyan, secondary = Mint, background = Ink, surface = Panel,
        onPrimary = Ink, onBackground = Color(0xFFE8F2F8), onSurface = Color(0xFFE8F2F8),
        surfaceVariant = Color(0xFF172431), onSurfaceVariant = Muted
    )) {
        Scaffold(
            containerColor = Ink,
            snackbarHost = { SnackbarHost(snackbar) },
            topBar = {
                Column(Modifier.background(Ink)) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(38.dp).background(Brush.linearGradient(listOf(Cyan, Color(0xFF4777FF))), CircleShape), contentAlignment = Alignment.Center) {
                            Icon(Icons.Default.AutoAwesome, null, tint = Ink, modifier = Modifier.size(21.dp))
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text("JARVIS X", fontSize = 17.sp, fontWeight = FontWeight.Bold, letterSpacing = 2.sp)
                            Text("PERSONAL DEVICE ASSISTANT", fontSize = 9.sp, color = Muted, letterSpacing = 1.2.sp)
                        }
                        StatusPill("LOCAL FIRST", Mint)
                    }
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        NavItems.forEach { item ->
                            FilterChip(selected = page == item, onClick = { page = item }, label = { Text(item, fontSize = 11.sp) },
                                leadingIcon = if (page == item) ({ Icon(Icons.Default.Circle, null, Modifier.size(7.dp)) }) else null)
                        }
                    }
                    HorizontalDivider(color = Line)
                }
            }
        ) { padding ->
            LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 20.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                item { when (page) {
                    "Home" -> HomePage(device, onVoice = {
                        launchSpeech(context, speechLauncher, voiceLanguage) { error -> scope.launch { snackbar.showSnackbar(error) } }
                    })
                    "AI Chat" -> ChatPage(chatText, { chatText = it }, chatNotice, onSend = {
                        if (chatText.isNotBlank()) chatNotice = "No local inference runtime is installed. Your message stayed on this screen; nothing was sent to a cloud service. Add a compatible local runtime and model to enable answers."
                    }, onVoice = { launchSpeech(context, speechLauncher, voiceLanguage) { error -> scope.launch { snackbar.showSnackbar(error) } } })
                    "Voice" -> VoicePage(transcript, voiceLanguage, { voiceLanguage = it }, ttsReady, onListen = {
                        launchSpeech(context, speechLauncher, voiceLanguage) { error -> scope.launch { snackbar.showSnackbar(error) } }
                    }, onSpeak = {
                        if (ttsReady) tts?.speak(if (transcript.isBlank()) "JARVIS X speech output is ready." else transcript, TextToSpeech.QUEUE_FLUSH, null, "jarvisx-tts")
                        else scope.launch { snackbar.showSnackbar("No compatible Android text-to-speech engine is currently available.") }
                    })
                    "Phone" -> PhonePage(
                        onOpenApps = { launchSafely(context, Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).let { Intent.createChooser(it, "Choose an installed app") }, snackbar, scope) },
                        onSettings = { action -> launchSafely(context, Intent(action), snackbar, scope) },
                        onAlarm = { label -> launchSafely(context, Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_MESSAGE, label), snackbar, scope) },
                        recipient = draftRecipient,
                        onRecipient = { draftRecipient = it },
                        message = draftMessage,
                        onMessage = { draftMessage = it },
                        onDraft = { recipient, message -> launchSafely(context, Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:${Uri.encode(recipient)}")).putExtra("sms_body", message), snackbar, scope) },
                        onFile = { filePicker.launch(arrayOf("*/*")) },
                        notificationsEnabled = notificationAccessEnabled(context),
                        onNotificationSettings = { launchSafely(context, Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS), snackbar, scope) }
                    )
                    "Scam Guard" -> ScamPage(number, { number = it }, risk, { risk = NumberFormatHeuristic.score(number) })
                    "Models" -> ModelsPage()
                    "Device" -> DevicePage(device)
                    "Memory" -> MemoryPage(entries, entryText, { entryText = it }, onSave = { kind ->
                        if (entryText.isNotBlank()) scope.launch {
                            db.entries().insert(Entry(text = entryText.trim(), kind = kind))
                            entryText = ""
                            entries = db.entries().all()
                        }
                    }, onDelete = { id -> scope.launch { db.entries().delete(id); entries = db.entries().all() } }, onDeleteAll = {
                        scope.launch { db.entries().deleteAll(); entries = emptyList() }
                    })
                    else -> SettingsPage(context, onOpen = { intent -> launchSafely(context, intent, snackbar, scope) }, onClear = {
                        scope.launch { db.entries().deleteAll(); entries = emptyList(); snackbar.showSnackbar("Encrypted memory deleted.") }
                    })
                } }
                item { Text("JARVIS X · Android APIs only · cloud features disabled", Modifier.fillMaxWidth().padding(top = 8.dp), color = Muted, fontSize = 10.sp) }
            }
        }
    }
}

@Composable
private fun HomePage(device: DeviceSnapshot?, onVoice: () -> Unit) {
    Text("Your device, at a glance.", fontSize = 23.sp, fontWeight = FontWeight.SemiBold)
    Text("Private by default. No model or cloud connection is configured.", color = Muted, fontSize = 13.sp)
    Box(Modifier.fillMaxWidth().height(210.dp).padding(vertical = 12.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.size(164.dp).shadow(32.dp, CircleShape, ambientColor = Cyan.copy(alpha = .22f), spotColor = Cyan.copy(alpha = .5f)).background(Brush.radialGradient(listOf(Color(0xFF254257), Color(0xFF142737), Ink)), CircleShape), contentAlignment = Alignment.Center) {
            Box(Modifier.size(104.dp).background(Brush.radialGradient(listOf(Color(0xFF9EF6FF), Color(0xFF43A6CC), Color(0xFF285078))), CircleShape), contentAlignment = Alignment.Center) {
                Icon(Icons.Default.AutoAwesome, null, tint = Color.White, modifier = Modifier.size(35.dp))
            }
        }
        Column(Modifier.align(Alignment.BottomCenter), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("JARVIS IS READY", color = Cyan, fontSize = 10.sp, letterSpacing = 2.sp, fontWeight = FontWeight.Bold)
            Text("AI answers unavailable · model not installed", color = Muted, fontSize = 11.sp)
        }
    }
    Button(onClick = onVoice, modifier = Modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(14.dp)) {
        Icon(Icons.Default.Mic, null); Spacer(Modifier.width(9.dp)); Text("Speak a command")
    }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Metric("APP CPU", device?.let { "${it.cpuAppPercent}%" } ?: "…", "process estimate", Modifier.weight(1f))
        Metric("BATTERY", device?.let { if (it.batteryPercent >= 0) "${it.batteryPercent}%" else "N/A" } ?: "…", device?.let { if (it.batteryTempC.isFinite()) "${"%.1f".format(it.batteryTempC)}°C" else "temperature N/A" } ?: "", Modifier.weight(1f))
    }
    device?.let {
        Metric("RAM", "${DeviceMonitor.formatBytes(it.ramUsed)} / ${DeviceMonitor.formatBytes(it.ramTotal)}", "system memory", Modifier.fillMaxWidth())
        Metric("STORAGE", "${DeviceMonitor.formatBytes(it.storageUsed)} / ${DeviceMonitor.formatBytes(it.storageTotal)}", "internal data partition", Modifier.fillMaxWidth())
        Metric("AI MODEL", "Not installed", "offline inference unavailable", Modifier.fillMaxWidth())
        Metric("NETWORK", "Not used", "no cloud fallback configured", Modifier.fillMaxWidth())
    }
}

@Composable
private fun ChatPage(text: String, onText: (String) -> Unit, notice: String, onSend: () -> Unit, onVoice: () -> Unit) {
    PageHeading("AI Chat", "Chat stays on-device. Inference is not available until you add a local runtime and model.")
    Surface(color = Panel, shape = RoundedCornerShape(18.dp), border = androidx.compose.foundation.BorderStroke(1.dp, Line), modifier = Modifier.fillMaxWidth().heightIn(min = 190.dp)) {
        Column(Modifier.padding(17.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            StatusPill("MODEL NOT INSTALLED", Color(0xFFFFC66D))
            Text("I won't invent an answer or send your message to a service. Install a supported local inference integration to enable chat.", fontSize = 14.sp, lineHeight = 21.sp)
            if (notice.isNotBlank()) Text(notice, color = Muted, fontSize = 12.sp, lineHeight = 18.sp)
        }
    }
    OutlinedTextField(text, onText, Modifier.fillMaxWidth(), label = { Text("Write a message") }, shape = RoundedCornerShape(14.dp), minLines = 2)
    Row(horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        OutlinedButton(onClick = onVoice, modifier = Modifier.weight(1f)) { Icon(Icons.Default.Mic, null); Spacer(Modifier.width(6.dp)); Text("Voice input") }
        Button(onClick = onSend, modifier = Modifier.weight(1f)) { Icon(Icons.Default.Send, null); Spacer(Modifier.width(6.dp)); Text("Check runtime") }
    }
}

@Composable
private fun VoicePage(transcript: String, language: String, onLanguage: (String) -> Unit, ttsReady: Boolean, onListen: () -> Unit, onSpeak: () -> Unit) {
    PageHeading("Voice assistant", "Uses Android's speech recognition UI and installed text-to-speech engine. The recognizer may be provided by your device vendor.")
    SectionCard("Recognition language") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("en-IN" to "English", "hi-IN" to "Hindi", "bn-IN" to "বাংলা").forEach { (tag, label) ->
                FilterChip(selected = language == tag, onClick = { onLanguage(tag) }, label = { Text(label) })
            }
        }
    }
    Button(onClick = onListen, modifier = Modifier.fillMaxWidth()) { Icon(Icons.Default.Mic, null); Spacer(Modifier.width(8.dp)); Text("Start speech recognition") }
    OutlinedButton(onClick = onSpeak, modifier = Modifier.fillMaxWidth()) { Icon(Icons.Default.VolumeUp, null); Spacer(Modifier.width(8.dp)); Text(if (ttsReady) "Speak transcript" else "Check text-to-speech") }
    SectionCard("Latest transcript") { Text(transcript.ifBlank { "Nothing captured yet." }, color = if (transcript.isBlank()) Muted else Color.White) }
    InfoCard("Privacy", "Recognition happens through an Android speech service. Its provider may process audio according to its own settings. No always-on listening is used by JARVIS X.")
}

@Composable
private fun PhonePage(onOpenApps: () -> Unit, onSettings: (String) -> Unit, onAlarm: (String) -> Unit, recipient: String, onRecipient: (String) -> Unit, message: String, onMessage: (String) -> Unit, onDraft: (String, String) -> Unit, onFile: () -> Unit, notificationsEnabled: Boolean, onNotificationSettings: () -> Unit) {
    PageHeading("Phone control", "Actions hand off to Android's supported APIs. Sensitive actions open a user-controlled screen or draft; nothing is sent or changed silently.")
    ActionCard("Open an installed app", "Android app chooser", Icons.Default.Apps, onOpenApps)
    ActionCard("Display settings", "Android Settings screen", Icons.Default.Brightness6, { onSettings(Settings.ACTION_DISPLAY_SETTINGS) })
    ActionCard("Sound settings", "Android Settings screen", Icons.Default.VolumeUp, { onSettings(Settings.ACTION_SOUND_SETTINGS) })
    ActionCard("Set an alarm", "Opens the device clock app", Icons.Default.Alarm, { onAlarm("JARVIS X reminder") })
    SectionCard("Draft a text · sending stays in your SMS app") {
        OutlinedTextField(recipient, onRecipient, Modifier.fillMaxWidth(), label = { Text("Recipient number (optional)") }, singleLine = true)
        OutlinedTextField(message, onMessage, Modifier.fillMaxWidth(), label = { Text("Message draft") }, minLines = 2)
        OutlinedButton(onClick = { onDraft(recipient, message) }) { Icon(Icons.Default.Message, null); Spacer(Modifier.width(7.dp)); Text("Review in SMS app") }
    }
    ActionCard("Choose a file", "Android picker; selecting is not file indexing", Icons.Default.FolderOpen, onFile)
    SectionCard("Notification access · ${if (notificationsEnabled) "enabled" else "not enabled"}") {
        Text("The optional listener is currently passive and does not read notification content. Enabling access gives this app a sensitive OS capability.", color = Muted, fontSize = 12.sp, lineHeight = 18.sp)
        OutlinedButton(onClick = onNotificationSettings) { Text("Review Android notification access") }
    }
    InfoCard("Not available in this stage", "No accessibility automation, message sending, file searching, media control, or system setting changes are implemented. No accessibility service is declared.")
}

@Composable
private fun ScamPage(number: String, onNumber: (String) -> Unit, score: Int, onCheck: () -> Unit) {
    PageHeading("Scam protection", "No incoming-call monitoring, caller-ID database, or call screening is implemented. This tool checks only the number format you enter.")
    OutlinedTextField(number, onNumber, Modifier.fillMaxWidth(), label = { Text("Enter a number to inspect") }, placeholder = { Text("+91 …") }, shape = RoundedCornerShape(14.dp), singleLine = true)
    Button(onClick = onCheck, enabled = number.isNotBlank(), modifier = Modifier.fillMaxWidth()) { Text("Check format indicators") }
    if (score >= 0) {
        Surface(color = if (score >= 50) Color(0xFF3E2528) else Panel, shape = RoundedCornerShape(18.dp), border = androidx.compose.foundation.BorderStroke(1.dp, if (score >= 50) Color(0xFFFF887F) else Line)) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("FORMAT-ONLY INDICATOR · $score/100", color = if (score >= 50) Color(0xFFFFA39A) else Mint, fontWeight = FontWeight.Bold)
                Text(if (score >= 50) "Unusual formatting signals found. This does not establish that the caller is a scammer." else "No strong format anomaly detected. This does not establish that a caller is safe.", fontSize = 13.sp)
            }
        }
    }
    InfoCard("Safe use", "Never share an OTP, password, banking detail, or personal information with an unexpected caller. This app does not answer, record, block, identify, or contact callers.")
}

@Composable
private fun ModelsPage() {
    PageHeading("Local AI models", "GGUF / llama.cpp support requires a separately integrated Android inference runtime. It is not bundled in this build.")
    SectionCard("Runtime status") {
        StatusPill("UNAVAILABLE", Color(0xFFFFC66D))
        Spacer(Modifier.height(10.dp))
        Text("No model files, runtime, downloader, accelerator, or cloud fallback are configured.", fontSize = 13.sp, lineHeight = 20.sp)
    }
    listOf("Model downloads" to "Not implemented", "GGUF inference" to "Runtime not integrated", "CPU / GPU acceleration" to "No inference backend", "Model deletion" to "No models stored").forEach { (title, value) ->
        Row(Modifier.fillMaxWidth().background(Panel, RoundedCornerShape(13.dp)).padding(15.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), fontSize = 13.sp); Text(value, color = Muted, fontSize = 11.sp)
        }
    }
    InfoCard("Offline status", "Device monitoring and locally stored notes work offline. AI question answering is unavailable, not simulated.")
}

@Composable
private fun DevicePage(device: DeviceSnapshot?) {
    PageHeading("Device monitor", "Live Android system APIs · refreshes every 1.5 seconds while this screen is open.")
    if (device == null) Text("Reading device data…", color = Muted)
    else {
        Metric("PROCESSOR / BOARD", device.processor, "Build.HARDWARE", Modifier.fillMaxWidth())
        Metric("CPU ARCHITECTURE", device.architecture, "supported app ABIs", Modifier.fillMaxWidth())
        Metric("SYSTEM RAM", "${DeviceMonitor.formatBytes(device.ramUsed)} used", "of ${DeviceMonitor.formatBytes(device.ramTotal)} total", Modifier.fillMaxWidth())
        Metric("APP MEMORY", DeviceMonitor.formatBytes(device.appPss), "process PSS", Modifier.fillMaxWidth())
        Metric("PROCESS CPU", "${device.cpuAppPercent}%", "process CPU time estimate; capped at one core", Modifier.fillMaxWidth())
        Metric("INTERNAL STORAGE", "${DeviceMonitor.formatBytes(device.storageUsed)} used", "of ${DeviceMonitor.formatBytes(device.storageTotal)} data partition", Modifier.fillMaxWidth())
        Metric("BATTERY", if (device.batteryPercent >= 0) "${device.batteryPercent}%" else "Unavailable", if (device.batteryTempC.isFinite()) "${"%.1f".format(device.batteryTempC)} °C" else "temperature unavailable", Modifier.fillMaxWidth())
        Metric("GPU", "Unavailable", device.gpu, Modifier.fillMaxWidth())
    }
}

@Composable
private fun MemoryPage(entries: List<Entry>, text: String, onText: (String) -> Unit, onSave: (String) -> Unit, onDelete: (Long) -> Unit, onDeleteAll: () -> Unit) {
    PageHeading("Memory & lists", "You choose what to save. Notes and tasks are stored in a SQLCipher-encrypted Room database on this device.")
    OutlinedTextField(text, onText, Modifier.fillMaxWidth(), label = { Text("Note or to-do") }, minLines = 2, shape = RoundedCornerShape(14.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = { onSave("NOTE") }, enabled = text.isNotBlank(), modifier = Modifier.weight(1f)) { Text("Save note") }
        OutlinedButton(onClick = { onSave("TODO") }, enabled = text.isNotBlank(), modifier = Modifier.weight(1f)) { Text("Add to-do") }
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("${entries.size} saved items", Modifier.weight(1f), color = Muted, fontSize = 12.sp)
        TextButton(onClick = onDeleteAll, enabled = entries.isNotEmpty()) { Text("Delete all", color = Color(0xFFFF9D96)) }
    }
    if (entries.isEmpty()) InfoCard("Nothing saved", "Saved items remain local and encrypted. Add a note or to-do above; tap the trash icon to remove one.")
    entries.forEach { entry ->
        Row(Modifier.fillMaxWidth().background(Panel, RoundedCornerShape(14.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(entry.kind, color = Cyan, fontSize = 9.sp, letterSpacing = 1.4.sp, fontWeight = FontWeight.Bold)
                Text(entry.text, fontSize = 14.sp, lineHeight = 20.sp)
            }
            IconButton(onClick = { onDelete(entry.id) }) { Icon(Icons.Default.DeleteOutline, "Delete item", tint = Muted) }
        }
    }
}

@Composable
private fun SettingsPage(context: Context, onOpen: (Intent) -> Unit, onClear: () -> Unit) {
    PageHeading("Settings & privacy", "Permissions are requested only when a feature needs them. Cloud AI and background recording are off.")
    SectionCard("Granted access") {
        Text("• No microphone permission held by this app\n• No contacts, call log, SMS, or broad file access\n• No background location or recording\n• Notification listener only after user opt-in", color = Muted, lineHeight = 21.sp, fontSize = 12.sp)
    }
    ActionCard("Review app permissions", "Android system settings", Icons.Default.Security, { onOpen(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))) })
    ActionCard("Privacy dashboard", "Android privacy controls", Icons.Default.PrivacyTip, { onOpen(Intent(Settings.ACTION_PRIVACY_SETTINGS)) })
    SectionCard("Encrypted user memory") {
        Text("Delete all saved notes and to-dos from the encrypted local database.", color = Muted, fontSize = 12.sp)
        TextButton(onClick = onClear) { Text("Delete all saved memory", color = Color(0xFFFF9D96)) }
    }
    InfoCard("Not configurable yet", "AI language model, cloud fallback, model size, reminder schedule, accessibility controls, and scam call screening are not integrated in this build.")
}

@Composable
private fun PageHeading(title: String, subtitle: String) {
    Text(title, fontSize = 23.sp, fontWeight = FontWeight.SemiBold)
    Text(subtitle, color = Muted, fontSize = 12.sp, lineHeight = 18.sp)
}

@Composable
private fun Metric(label: String, value: String, note: String, modifier: Modifier = Modifier) {
    Column(modifier.background(Panel, RoundedCornerShape(16.dp)).padding(15.dp)) {
        Text(label, color = Muted, fontSize = 9.sp, letterSpacing = 1.1.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(5.dp))
        Text(value, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (note.isNotBlank()) Text(note, color = Muted, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().background(Panel, RoundedCornerShape(17.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        content()
    }
}

@Composable
private fun InfoCard(title: String, text: String) {
    Column(Modifier.fillMaxWidth().background(Color(0xFF0D151E), RoundedCornerShape(15.dp)).padding(15.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(title, color = Cyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        Text(text, color = Muted, fontSize = 12.sp, lineHeight = 18.sp)
    }
}

@Composable
private fun ActionCard(title: String, subtitle: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    OutlinedCard(onClick = onClick, modifier = Modifier.fillMaxWidth(), colors = CardDefaults.outlinedCardColors(containerColor = Panel), border = androidx.compose.foundation.BorderStroke(1.dp, Line), shape = RoundedCornerShape(15.dp)) {
        Row(Modifier.padding(horizontal = 15.dp, vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = Cyan, modifier = Modifier.size(21.dp))
            Spacer(Modifier.width(13.dp))
            Column(Modifier.weight(1f)) { Text(title, fontSize = 13.sp, fontWeight = FontWeight.Medium); Text(subtitle, fontSize = 10.sp, color = Muted) }
            Icon(Icons.Default.ChevronRight, null, tint = Muted)
        }
    }
}

@Composable
private fun StatusPill(text: String, color: Color) {
    Row(Modifier.background(color.copy(alpha = .11f), RoundedCornerShape(20.dp)).padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(6.dp).background(color, CircleShape))
        Text(text, color = color, fontSize = 9.sp, letterSpacing = .8.sp, fontWeight = FontWeight.Bold)
    }
}

private fun launchSpeech(context: Context, launcher: androidx.activity.result.ActivityResultLauncher<Intent>, language: String, onError: (String) -> Unit) {
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
        putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to JARVIS X")
    }
    try {
        if (intent.resolveActivity(context.packageManager) == null) onError("No compatible Android speech recognition service is installed.")
        else launcher.launch(intent)
    } catch (_: ActivityNotFoundException) { onError("Speech recognition is unavailable on this device.") }
}

private fun launchSafely(context: Context, intent: Intent, snackbar: SnackbarHostState, scope: kotlinx.coroutines.CoroutineScope) {
    try { context.startActivity(intent) }
    catch (_: ActivityNotFoundException) { scope.launch { snackbar.showSnackbar("No compatible Android app is available for this action.") } }
    catch (_: SecurityException) { scope.launch { snackbar.showSnackbar("Android did not allow this action. Check system permissions.") } }
}

private fun notificationAccessEnabled(context: Context): Boolean {
    val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: return false
    return enabled.split(':').any { it.startsWith(context.packageName) }
}

