package dev.mushroomhollow.music.ui.navigation

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LibraryMusic
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.mushroomhollow.music.data.api.AuthManager
import dev.mushroomhollow.music.data.api.ServerConfig
import dev.mushroomhollow.music.data.api.SporeMusicApi
import dev.mushroomhollow.music.data.repository.MusicRepository
import dev.mushroomhollow.music.data.model.SearchResponse
import dev.mushroomhollow.music.download.DownloadDatabase
import dev.mushroomhollow.music.download.OfflineDownloader
import dev.mushroomhollow.music.player.MusicPlayer
import dev.mushroomhollow.music.ui.CustomThemeStore
import dev.mushroomhollow.music.ui.screens.*
import kotlinx.coroutines.launch

private data class NavTab(val route: String, val label: String, val icon: ImageVector)

private val TABS = listOf(
    NavTab(Routes.LOCAL, "Local", Icons.Default.LibraryMusic),
    NavTab(Routes.SETTINGS, "Settings", Icons.Default.Settings),
    NavTab(Routes.HOME, "Home", Icons.Default.Home),
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SporeMusicShell() {
    val navController = rememberNavController()
    val context = LocalContext.current
    val api = remember { SporeMusicApi() }
    val authManager = remember { AuthManager(api) }
    // On 401: try silent device-token re-auth once; only bounce to the login
    // screen if that fails too.
    val authScope = rememberCoroutineScope()
    api.onUnauthorized = {
        authScope.launch {
            if (!authManager.reauth()) authManager.logout()
        }
    }
    val repository = remember { MusicRepository(api) }
    val player = remember { MusicPlayer.getInstance(context) }
    val downloader = remember { OfflineDownloader(context, DownloadDatabase.getInstance(context).downloadDao()) }

    // Auto-login check on start: verifies the saved session cookie, and if it
    // expired, silently re-authenticates via the long-lived device token
    // (X-Device-Token). Offline (Unknown) leaves the current state alone.
    LaunchedEffect(Unit) { authManager.reauth() }

    // Theme sync only when a valid session exists — Settings stays fully
    // local (and accessible without login) otherwise.
    val isLoggedIn by authManager.isLoggedIn.collectAsState()
    LaunchedEffect(isLoggedIn) { CustomThemeStore.serverSyncEnabled = isLoggedIn }
    var showPlayerSheet by remember { mutableStateOf(false) }
    var selectedTab by remember { mutableStateOf(Routes.LOCAL) }

    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStackEntry?.destination?.route

    // Back on a dashboard's own root (Local / Settings / Home) does nothing —
    // it must never pop across dashboards. Registered here, before the NavHost,
    // so it is the LOWEST priority handler: the player sheet and each tab's
    // drill-down get first crack at the event.
    BackHandler(enabled = currentRoute in Routes.TABS) { /* already at the dashboard root */ }

    Scaffold(
        bottomBar = {
            Column {
                // Mini player bar — hidden when full player sheet is open
                if (player.currentTrackTitle != null && !showPlayerSheet) {
                    PlayerBar(
                        player = player,
                        onClick = { showPlayerSheet = true }
                    )
                }
                NavigationBar {
                    TABS.forEach { tab ->
                        val selected = if (currentRoute in Routes.TABS) {
                            currentRoute == tab.route
                        } else {
                            selectedTab == tab.route
                        }
                        NavigationBarItem(
                            icon = { Icon(tab.icon, contentDescription = tab.label) },
                            label = { Text(tab.label) },
                            selected = selected,
                            onClick = {
                                // Dismiss player sheet first, then navigate
                                showPlayerSheet = false
                                selectedTab = tab.route
                                navController.navigate(tab.route) {
                                    popUpTo(navController.graph.findStartDestination().id) {
                                        saveState = true
                                    }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            }
                        )
                    }
                }
            }
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            NavHost(
                navController = navController,
                startDestination = Routes.LOCAL,
            ) {
                // ── Tab: Local ─────────────────────────────────
                composable(Routes.LOCAL) {
                    LocalScreen()
                }

                // ── Tab: Settings ──────────────────────────────
                composable(Routes.SETTINGS) {
                    SettingsScreen(
                        authManager = authManager,
                        onSignOut = {
                            authManager.logout()
                            // Pop everything back to the start destination, then
                            // open Home (which renders the login screen when
                            // logged out). Avoids popUpTo on a route not in the
                            // back stack, which leaves stale state that can
                            // resurface the login screen on other tabs.
                            navController.navigate(Routes.HOME) {
                                popUpTo(navController.graph.findStartDestination().id)
                                launchSingleTop = true
                            }
                        },
                        onNavigateToTheme = { navController.navigate(Routes.THEME) },
                        onNavigateToDownloadQueue = { navController.navigate(Routes.DOWNLOAD_QUEUE) },
                        onNavigateToDownloadDebug = { navController.navigate(Routes.DOWNLOAD_DEBUG) },
                        onNavigateToServerSettings = { navController.navigate(Routes.SERVER_SETTINGS) }
                    )
                }

                composable(Routes.HOME) {
                    val isLoggedIn by authManager.isLoggedIn.collectAsState()
                    if (isLoggedIn) {
                        var searchQuery by remember { mutableStateOf("") }
                        var drilldown by remember { mutableStateOf<Drilldown?>(null) }
                        Column(modifier = Modifier.fillMaxSize()) {
                            OutlinedTextField(
                                    value = searchQuery,
                                    onValueChange = { searchQuery = it; drilldown = null },
                                    placeholder = { Text("Search artists, albums, tracks...") },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)
                                )
                                if (searchQuery.isNotBlank()) {
                                    SearchResultsView(
                                        query = searchQuery,
                                        repository = repository,
                                        player = player,
                                        onNavigateToArtist = { id -> searchQuery = ""; drilldown = Drilldown.Artist(id) },
                                        onNavigateToAlbum = { id -> searchQuery = ""; drilldown = Drilldown.Album(id) },
                                        onNavigateToPlaylist = { id -> searchQuery = ""; drilldown = Drilldown.Playlist(id) }
                                    )
                                } else {
                                    DashboardScreen(
                                        repository = repository,
                                        player = player,
                                        downloader = downloader,
                                        drilldown = drilldown,
                                        onDrilldownHandled = { drilldown = null }
                                    )
                                }
                            }
                    } else {
                        LoginScreen(
                            authManager = authManager,
                            onLoginSuccess = {
                                // Same clean navigation as Sign Out: pop back to
                                // the start destination, then open a fresh Home.
                                navController.navigate(Routes.HOME) {
                                    popUpTo(navController.graph.findStartDestination().id)
                                    launchSingleTop = true
                                }
                            }
                        )
                    }
                }

            composable(Routes.THEME) {
                ThemeSelectionScreen(
                    api = api,
                    onNavigateBack = { navController.popBackStack() },
                    onNavigateToCreateTheme = { navController.navigate(Routes.CREATE_THEME) },
                    onNavigateToEditTheme = { index -> navController.navigate(Routes.editTheme(index)) }
                )
            }

            composable(Routes.DOWNLOAD_QUEUE) {
                DownloadQueueScreen(
                    onNavigateBack = { navController.popBackStack() }
                )
            }

            composable(Routes.DOWNLOAD_DEBUG) {
                DownloadDebugScreen(
                    onBack = { navController.popBackStack() }
                )
            }

            composable(Routes.SERVER_SETTINGS) {
                ServerSettingsScreen(
                    currentUrl = ServerConfig.currentUrl(),
                    history = ServerConfig.history(),
                    onServerUrlChange = { url ->
                        api.baseUrl = url
                        ServerConfig.setServer(url)
                        // Clear the old server's session/device credential so
                        // they are never sent to the new host, then run the
                        // new server's auth ladder (access code / login).
                        authManager.logout()
                        authScope.launch { authManager.reauth() }
                        navController.navigate(Routes.HOME) {
                            popUpTo(navController.graph.findStartDestination().id)
                            launchSingleTop = true
                        }
                    },
                    onNavigateBack = { navController.popBackStack() }
                )
            }

            composable(Routes.CREATE_THEME) {
                CreateThemeScreen(
                    api = api,
                    onNavigateBack = { navController.popBackStack() }
                )
            }

            composable(
                route = Routes.EDIT_THEME,
                arguments = listOf(navArgument("index") { type = NavType.IntType })
            ) { backStackEntry ->
                val index = backStackEntry.arguments?.getInt("index") ?: return@composable
                CreateThemeScreen(
                    api = api,
                    editThemeIndex = index,
                    onNavigateBack = { navController.popBackStack() }
                )
            }
        }

            // Back from Now Playing minimizes the sheet instead of leaving the
            // screen under it. Registered after the NavHost, so it wins while
            // the sheet is open.
            BackHandler(enabled = showPlayerSheet) { showPlayerSheet = false }

        // ── Full player sheet overlay ────────────────────
            AnimatedVisibility(
                visible = showPlayerSheet,
                enter = slideInVertically { it },
                exit = slideOutVertically { it }
            ) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.surface
                ) {
                    PlayerScreen(
                        player = player,
                        repository = repository,
                        downloader = downloader,
                        onDismiss = { showPlayerSheet = false }
                    )
                }
            }
        }
    }
}
