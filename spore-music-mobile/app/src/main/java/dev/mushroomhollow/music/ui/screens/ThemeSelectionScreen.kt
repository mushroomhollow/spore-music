package dev.mushroomhollow.music.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.data.api.SporeMusicApi
import dev.mushroomhollow.music.ui.CustomThemeStore
import dev.mushroomhollow.music.ui.ThemeManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

private fun parseHex(hex: String): Color {
    val h = hex.removePrefix("#")
    return Color(h.substring(0,2).toInt(16), h.substring(2,4).toInt(16), h.substring(4,6).toInt(16))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThemeSelectionScreen(
    api: SporeMusicApi,
    onNavigateBack: () -> Unit,
    onNavigateToCreateTheme: () -> Unit = {},
    onNavigateToEditTheme: (Int) -> Unit = {}
) {
    val context = LocalContext.current
    val isDark = ThemeManager.isDarkMode
    val themes = CustomThemeStore.customThemes
    val isSyncing = CustomThemeStore.isSyncing
    val selectedCustom = CustomThemeStore.selectedIndex
    var deleteConfirm by remember { mutableStateOf<Int?>(null) }

    // Auto-fetch themes from server every time the screen becomes visible
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                CustomThemeStore.fetchFromServer(api, context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // Delete confirmation
    deleteConfirm?.let { idx ->
        AlertDialog(
            onDismissRequest = { deleteConfirm = null },
            title = { Text("Delete Theme") },
            text = { Text("Delete \"${themes.getOrNull(idx)?.name ?: ""}\"?") },
            confirmButton = {
                TextButton(onClick = {
                    CustomThemeStore.delete(idx, context, api)
                    deleteConfirm = null
                }) {
                    Text("Delete", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { TextButton(onClick = { deleteConfirm = null }) { Text("Cancel") } }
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
                Text("Theme", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                if (isSyncing) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp).padding(start = 8.dp),
                        strokeWidth = 2.dp
                    )
                }
            }
        }
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("Choose your preferred appearance", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f))

            Spacer(modifier = Modifier.height(4.dp))

            // Built-in themes
            Text("Built-in", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 8.dp))

            ThemeCard(
                label = "Retro 70s",
                description = "Warm mint, cream, and teal tones",
                colors = listOf(Color(0xFF066176), Color(0xFF099396), Color(0xFF93D2BD)),
                isSelected = !isDark && selectedCustom < 0,
                onClick = { ThemeManager.setDarkMode(false, context); CustomThemeStore.selectBuiltIn(context) }
            )

            ThemeCard(
                label = "Dark Mode",
                description = "Deep slate with bright teal accents",
                colors = listOf(Color(0xFF0f172a), Color(0xFF1e293b), Color(0xFF2dd4bf)),
                isSelected = isDark && selectedCustom < 0,
                onClick = { ThemeManager.setDarkMode(true, context); CustomThemeStore.selectBuiltIn(context) }
            )

            // Custom themes
            if (themes.isNotEmpty()) {
                Text("Custom Themes", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 8.dp))
                themes.forEachIndexed { index, theme ->
                    val isSel = selectedCustom == index
                    Surface(
                        modifier = Modifier.fillMaxWidth().clickable {
                            CustomThemeStore.select(index, context)
                            ThemeManager.setDarkMode(theme.isDark, context)
                        },
                        shape = RoundedCornerShape(12.dp),
                        tonalElevation = if (isSel) 4.dp else 1.dp,
                        color = if (isSel) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f) else MaterialTheme.colorScheme.surface
                    ) {
                        Row(modifier = Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                listOf(theme.dark_accent1, theme.dark, theme.dark_accent2, theme.light_accent2, theme.light_accent1, theme.light).forEach { hex ->
                                    Surface(modifier = Modifier.size(24.dp), shape = RoundedCornerShape(6.dp), color = parseHex(hex)) {}
                                }
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                Text(theme.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium)
                            }
                            if (isSel) {
                                Icon(Icons.Default.Check, contentDescription = "Selected", tint = MaterialTheme.colorScheme.primary)
                            }
                            IconButton(onClick = { onNavigateToEditTheme(index) }, modifier = Modifier.size(32.dp)) {
                                Icon(Icons.Default.Edit, contentDescription = "Edit", tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                            }
                            IconButton(onClick = { deleteConfirm = index }, modifier = Modifier.size(32.dp)) {
                                Icon(Icons.Default.Delete, contentDescription = "Delete", tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }
            }

            // Create theme button
            Spacer(modifier = Modifier.height(8.dp))
            OutlinedButton(
                onClick = onNavigateToCreateTheme,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(Icons.Default.Add, contentDescription = null)
                Spacer(modifier = Modifier.width(8.dp))
                Text("Create Theme")
            }
        }
    }
}

@Composable
private fun ThemeCard(
    label: String,
    description: String,
    colors: List<Color>,
    isSelected: Boolean,
    onClick: () -> Unit
) {
    Surface(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        tonalElevation = if (isSelected) 4.dp else 1.dp,
        color = if (isSelected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f) else MaterialTheme.colorScheme.surface
    ) {
        Row(modifier = Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                colors.forEach { color ->
                    Surface(modifier = Modifier.size(28.dp), shape = RoundedCornerShape(6.dp), color = color) {}
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium)
                Text(description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f))
            }
            if (isSelected) {
                Icon(Icons.Default.Check, contentDescription = "Selected", tint = MaterialTheme.colorScheme.primary)
            }
        }
    }
}
