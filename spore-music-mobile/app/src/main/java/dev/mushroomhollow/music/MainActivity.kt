package dev.mushroomhollow.music

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import dev.mushroomhollow.music.ui.CustomThemeStore
import dev.mushroomhollow.music.ui.ThemeManager
import dev.mushroomhollow.music.ui.navigation.SporeMusicShell
import dev.mushroomhollow.music.ui.theme.SporeMusicTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ThemeManager.init(this)
        CustomThemeStore.init(this)
        enableEdgeToEdge()
        setContent {
            SporeMusicTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    SporeMusicShell()
                }
            }
        }
    }
}
