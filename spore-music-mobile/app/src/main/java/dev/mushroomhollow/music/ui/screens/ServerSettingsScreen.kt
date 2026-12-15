package dev.mushroomhollow.music.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Public
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.mushroomhollow.music.data.api.ServerInfo

/**
 * Settings sub-screen for choosing the Home server URL.
 *
 * The Home tab streams from the server at this address — point it at any
 * self-hosted Spore-Music backend to stream from someone else's machine.
 * The choice is persisted (Settings → Server URL writes server_config.json)
 * and a history of previously used URLs is shown, most recent first.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ServerSettingsScreen(
    currentUrl: String,
    history: List<ServerInfo>,
    onServerUrlChange: (String) -> Unit,
    onNavigateBack: () -> Unit
) {
    var input by remember { mutableStateOf(currentUrl) }
    var switched by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Server URL") },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                }
            )
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            item {
                Text(
                    "The Home tab streams from the server at this address. Enter the URL " +
                        "of any self-hosted Spore-Music backend to stream from a different server.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.6f)
                )
            }
            item {
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it; switched = false },
                    label = { Text("Server URL") },
                    placeholder = { Text("https://music.example.com") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
            item {
                Button(
                    onClick = {
                        if (input.isNotBlank() && input != currentUrl) {
                            onServerUrlChange(input)
                            switched = true
                        }
                    },
                    enabled = input.isNotBlank() && input != currentUrl,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Save & Switch Server")
                }
            }
            if (switched) {
                item {
                    Text(
                        "Server saved. The session was cleared — log in to the new server to start streaming.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                }
            }
            if (history.isNotEmpty()) {
                item {
                    Text(
                        "Previously Used",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.padding(top = 8.dp, bottom = 4.dp)
                    )
                }
                items(history) { server ->
                    val url = server.url
                    val version = server.version
                    val active = url == currentUrl
                    Surface(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(enabled = !active) {
                                onServerUrlChange(url)
                                input = url
                                switched = true
                            },
                        shape = RoundedCornerShape(10.dp),
                        tonalElevation = if (active) 2.dp else 1.dp,
                        color = if (active) MaterialTheme.colorScheme.primaryContainer
                        else MaterialTheme.colorScheme.surface
                    ) {
                        Row(
                            modifier = Modifier.padding(16.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Icon(
                                imageVector = if (active) Icons.Default.CheckCircle else Icons.Default.Public,
                                contentDescription = null,
                                tint = if (active) MaterialTheme.colorScheme.primary
                                else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    url,
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                    maxLines = 1
                                )
                                Text(
                                    text = when {
                                        active && version.isNotBlank() -> "Active server · v$version"
                                        active -> "Active server · version unknown"
                                        version.isNotBlank() -> "v$version"
                                        else -> "version unknown"
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = if (active) MaterialTheme.colorScheme.primary
                                    else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
