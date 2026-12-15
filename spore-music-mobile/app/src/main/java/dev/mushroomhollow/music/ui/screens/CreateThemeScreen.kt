package dev.mushroomhollow.music.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.data.api.SporeMusicApi
import dev.mushroomhollow.music.ui.CustomTheme
import dev.mushroomhollow.music.ui.CustomThemeStore
import kotlinx.coroutines.launch

private val PRESET_COLORS = listOf(
    "#93D2BD", "#066176", "#099396", "#F3702A", "#EAD4AB", "#FBFEDF", "#E04237",
    "#FF6B6B", "#51CF66", "#339AF0", "#7950F2", "#F06595", "#FCC419", "#20C997",
    "#868E96", "#343A40", "#FFFFFF", "#000000", "#0F172A", "#1E293B", "#2DD4BF",
    "#5A9E8A", "#E2E8F0", "#CBD5E1"
)

private fun parseHex(hex: String): Color {
    val h = hex.removePrefix("#")
    return Color(h.substring(0,2).toInt(16), h.substring(2,4).toInt(16), h.substring(4,6).toInt(16))
}

private data class ColorField(
    val label: String,
    val key: String,
    val value: String,
    val description: String
)

private val DEFAULT_FIELDS = listOf(
    ColorField("Dark", "dark", "#066176", "Text, headers"),
    ColorField("Light", "light", "#FBFEDF", "Page background"),
    ColorField("Dark Accent 1", "dark_accent1", "#099396", "Buttons, links"),
    ColorField("Light Accent 1", "light_accent1", "#EAD4AB", "Card backgrounds"),
    ColorField("Dark Accent 2", "dark_accent2", "#93D2BD", "Subtle accents"),
    ColorField("Light Accent 2", "light_accent2", "#D4C9A8", "Subtle backgrounds"),
    ColorField("Warn", "warn", "#F3702A", "Warnings"),
    ColorField("Danger", "danger", "#E04237", "Errors, delete"),
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreateThemeScreen(
    api: SporeMusicApi,
    editThemeIndex: Int? = null,
    onNavigateBack: () -> Unit
) {
    val context = LocalContext.current
    val existingTheme = editThemeIndex?.let { CustomThemeStore.customThemes.getOrNull(it) }
    var themeName by remember { mutableStateOf(existingTheme?.name ?: "") }
    var isDark by remember { mutableStateOf(existingTheme?.isDark ?: false) }
    var fields by remember {
        mutableStateOf(if (existingTheme != null) {
            DEFAULT_FIELDS.map { f ->
                val color = when (f.key) {
                    "dark" -> existingTheme.dark
                    "light" -> existingTheme.light
                    "dark_accent1" -> existingTheme.dark_accent1
                    "light_accent1" -> existingTheme.light_accent1
                    "dark_accent2" -> existingTheme.dark_accent2
                    "light_accent2" -> existingTheme.light_accent2
                    "warn" -> existingTheme.warn
                    "danger" -> existingTheme.danger
                    else -> f.value
                }
                f.copy(value = color)
            }
        } else DEFAULT_FIELDS)
    }
    var editingField by remember { mutableStateOf<String?>(null) }
    var showNameError by remember { mutableStateOf(false) }
    var isSaving by remember { mutableStateOf(false) }
    var syncError by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun updateField(key: String, value: String) {
        fields = fields.map { if (it.key == key) it.copy(value = value) else it }
    }

    val currentTheme = remember(fields, isDark, themeName, existingTheme) {
        val map = fields.associate { it.key to it.value }
        CustomTheme(
            name = themeName.ifBlank { "Custom" },
            serverId = existingTheme?.serverId,
            dark = map["dark"] ?: "#066176",
            light = map["light"] ?: "#FBFEDF",
            dark_accent1 = map["dark_accent1"] ?: "#099396",
            light_accent1 = map["light_accent1"] ?: "#EAD4AB",
            dark_accent2 = map["dark_accent2"] ?: "#93D2BD",
            light_accent2 = map["light_accent2"] ?: "#D4C9A8",
            warn = map["warn"] ?: "#F3702A",
            danger = map["danger"] ?: "#E04237",
            isDark = isDark
        )
    }

    Scaffold(
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surface)
                    .padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onNavigateBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back")
                }
                Text(
                    if (editThemeIndex != null) "Edit Theme" else "Create Theme",
                    fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleMedium
                )
            }
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            // Theme name
            item {
                OutlinedTextField(
                    value = themeName,
                    onValueChange = { themeName = it; showNameError = false },
                    label = { Text("Theme Name") },
                    placeholder = { Text("e.g. My Custom Theme") },
                    singleLine = true,
                    isError = showNameError,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            // Dark mode toggle
            item {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("Dark Mode", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                        Text(
                            if (isDark) "Light colors become text, dark become backgrounds"
                            else "Dark colors become text, light become backgrounds",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                        )
                    }
                    Switch(checked = isDark, onCheckedChange = { isDark = it })
                }
            }

            // Sync error
            syncError?.let { err ->
                item {
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = MaterialTheme.colorScheme.errorContainer,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(err, style = MaterialTheme.typography.bodySmall,
                                 color = MaterialTheme.colorScheme.onErrorContainer,
                                 modifier = Modifier.weight(1f))
                            TextButton(onClick = { syncError = null }) {
                                Text("Dismiss", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }

            // Color pickers
            item { Text("Colors", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
            items(fields) { field ->
                val currentColor = parseHex(field.value)
                val isEditing = editingField == field.key
                Surface(shape = RoundedCornerShape(10.dp), tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            // Color swatch
                            Box(
                                modifier = Modifier.size(36.dp).clip(RoundedCornerShape(8.dp))
                                    .background(currentColor)
                                    .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f), RoundedCornerShape(8.dp))
                                    .clickable { editingField = if (isEditing) null else field.key }
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(field.label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                Text(field.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
                            }
                            Text(field.value, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.4f))
                        }

                        // Expanded color swatch grid
                        if (isEditing) {
                            Spacer(modifier = Modifier.height(8.dp))
                            OutlinedTextField(
                                value = field.value,
                                onValueChange = { v -> if (v.length <= 7 && v.matches(Regex("^#[0-9A-Fa-f]{0,6}$"))) updateField(field.key, v) },
                                label = { Text("Hex color") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            val rows = PRESET_COLORS.chunked(6)
                            rows.forEach { row ->
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                                    row.forEach { hex ->
                                        val color = parseHex(hex)
                                        Box(
                                            modifier = Modifier.size(32.dp).clip(CircleShape)
                                                .background(color)
                                                .border(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.3f), CircleShape)
                                                .clickable { updateField(field.key, hex) },
                                            contentAlignment = Alignment.Center
                                        ) {
                                            if (hex.equals(field.value, ignoreCase = true)) {
                                                Icon(Icons.Default.Check, contentDescription = null, tint = if (color == Color.White || color == Color(0xFFFBFEDF)) Color.Black else Color.White, modifier = Modifier.size(16.dp))
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Preview
            item { Text("Preview", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
            item {
                val tc = currentTheme.toColorScheme()
                Surface(shape = RoundedCornerShape(12.dp), color = tc.background, modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Surface(shape = RoundedCornerShape(8.dp), color = tc.surface, tonalElevation = 2.dp) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text("Album Title", color = tc.onSurface, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                Text("Artist Name", color = tc.onSurface.copy(alpha = 0.6f), style = MaterialTheme.typography.bodySmall)
                                Spacer(modifier = Modifier.height(4.dp))
                                Surface(shape = RoundedCornerShape(6.dp), color = tc.primary) {
                                    Text(" Play All ", color = Color.White, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = MaterialTheme.typography.bodyMedium)
                                }
                            }
                        }
                    }
                }
            }

            // Save button
            item {
                Spacer(modifier = Modifier.height(8.dp))
                Button(
                    onClick = {
                        if (themeName.isBlank()) { showNameError = true; return@Button }
                        syncError = null
                        isSaving = true
                        scope.launch {
                            try {
                                if (editThemeIndex != null) {
                                    CustomThemeStore.update(editThemeIndex, currentTheme, context)
                                    CustomThemeStore.syncUpdateToServer(api, currentTheme)
                                } else {
                                    CustomThemeStore.add(currentTheme, context)
                                    CustomThemeStore.syncCreateToServer(api, currentTheme, context)
                                }
                                isSaving = false
                                onNavigateBack()
                            } catch (e: Exception) {
                                syncError = e.message ?: "Failed to sync with server"
                                isSaving = false
                            }
                        }
                    },
                    enabled = !isSaving,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    if (isSaving) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(modifier = Modifier.width(8.dp))
                    }
                    Text("Save Theme")
                }
                Spacer(modifier = Modifier.height(24.dp))
            }
        }
    }
}
