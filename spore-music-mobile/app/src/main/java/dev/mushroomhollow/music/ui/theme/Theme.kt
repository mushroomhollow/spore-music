package dev.mushroomhollow.music.ui.theme

import android.app.Activity
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import dev.mushroomhollow.music.ui.CustomThemeStore
import dev.mushroomhollow.music.ui.ThemeManager

private val LightColorScheme = lightColorScheme(
    primary = RetroTeal,
    onPrimary = RetroWhite,
    primaryContainer = RetroMint,
    onPrimaryContainer = RetroNavy,
    secondary = RetroNavy,
    onSecondary = RetroWhite,
    tertiary = RetroOrange,
    onTertiary = Color.White,
    background = RetroWhite,
    onBackground = RetroNavy,
    surface = RetroWhite,
    onSurface = RetroNavy,
    surfaceVariant = RetroCream,
    onSurfaceVariant = RetroNavy,
    error = RetroRed,
    onError = Color.White,
    outline = RetroMint
)

private val DarkColorScheme = darkColorScheme(
    primary = DarkTeal,
    onPrimary = DarkBackground,
    primaryContainer = DarkNavy,
    onPrimaryContainer = DarkMint,
    secondary = DarkMint,
    onSecondary = DarkBackground,
    tertiary = RetroOrange,
    onTertiary = Color.Black,
    background = DarkBackground,
    onBackground = DarkText,
    surface = DarkSurface,
    onSurface = DarkText,
    surfaceVariant = DarkNavy,
    onSurfaceVariant = DarkMint,
    error = RetroRed,
    onError = Color.Black,
    outline = DarkTeal
)

@Composable
fun SporeMusicTheme(
    content: @Composable () -> Unit
) {
    val darkTheme = ThemeManager.isDarkMode
    val customColors = CustomThemeStore.getSelectedColors()
    val colorScheme = if (customColors != null) {
        // Custom theme overrides
        if (darkTheme) darkColorScheme(
            primary = customColors.primary,
            background = customColors.background,
            surface = customColors.surface,
            onSurface = customColors.onSurface,
            surfaceVariant = customColors.surfaceVariant,
            error = customColors.error,
            secondary = customColors.accent,
            onPrimary = customColors.background,
            onBackground = customColors.onSurface,
            onSurfaceVariant = customColors.onSurface,
            onSecondary = customColors.background,
            tertiary = customColors.accent,
            onError = customColors.background,
        ) else lightColorScheme(
            primary = customColors.primary,
            background = customColors.background,
            surface = customColors.surface,
            onSurface = customColors.onSurface,
            surfaceVariant = customColors.surfaceVariant,
            error = customColors.error,
            secondary = customColors.accent,
            onPrimary = customColors.background,
            onBackground = customColors.onSurface,
            onSurfaceVariant = customColors.onSurface,
            onSecondary = customColors.background,
            tertiary = customColors.accent,
            onError = customColors.background,
        )
    } else if (darkTheme) DarkColorScheme else LightColorScheme

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as Activity).window
            @Suppress("DEPRECATION")
            window.statusBarColor = colorScheme.background.toArgb()
            WindowCompat.getInsetsController(window, view).isAppearanceLightStatusBars = !darkTheme
        }
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = SporeMusicTypography,
        content = content
    )
}
