package com.ekspertizacamera.poc

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ekspertizacamera.poc.ui.AppViewModel
import com.ekspertizacamera.poc.ui.CameraScreen
import com.ekspertizacamera.poc.ui.GalleryFilter
import com.ekspertizacamera.poc.ui.GalleryScreen
import com.ekspertizacamera.poc.ui.HomeScreen
import com.ekspertizacamera.poc.ui.PhotoDetailScreen
import com.ekspertizacamera.poc.ui.QrScannerScreen
import com.ekspertizacamera.poc.ui.SettingsScreen
import com.ekspertizacamera.poc.ui.ThemeMode
import com.ekspertizacamera.poc.ui.theme.EkspertizaTheme

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        setContent { EkspertizaCameraApp(vm) }
    }

    override fun onResume() {
        super.onResume()
        vm.refresh()
    }
}

private data class NavState(val route: String, val photoId: String?, val filter: String)

@Composable
private fun EkspertizaCameraApp(vm: AppViewModel) {
    val themeMode by vm.themeMode.collectAsStateWithLifecycle()
    val systemDark = isSystemInDarkTheme()
    val darkTheme = when (themeMode) {
        ThemeMode.SYSTEM -> systemDark
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }

    EkspertizaTheme(darkTheme = darkTheme) {
        val view = LocalView.current
        if (!view.isInEditMode) {
            SideEffect {
                val window = (view.context as Activity).window
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = !darkTheme
                    isAppearanceLightNavigationBars = !darkTheme
                }
            }
        }

        var route by rememberSaveable { mutableStateOf("home") }
        var photoId by rememberSaveable { mutableStateOf<String?>(null) }
        var filterName by rememberSaveable { mutableStateOf(GalleryFilter.ALL.name) }
        var cameraReturn by rememberSaveable { mutableStateOf("home") }
        var pairingReturn by rememberSaveable { mutableStateOf("home") }

        Crossfade(
            targetState = NavState(route, photoId, filterName),
            animationSpec = tween(durationMillis = 210),
            label = "ekspertizaNavigation",
            modifier = Modifier.fillMaxSize(),
        ) { state ->
            when (state.route) {
                "camera" -> CameraScreen(vm = vm, onBack = { route = cameraReturn })
                "pairing" -> QrScannerScreen(
                    vm = vm,
                    onBack = { route = pairingReturn },
                    onPaired = {
                        vm.acknowledgePairingSuccess()
                        route = "home"
                    },
                )
                "gallery" -> GalleryScreen(
                    vm = vm,
                    filter = GalleryFilter.valueOf(state.filter),
                    onFilterChange = { filterName = it.name },
                    onBack = { route = "home" },
                    onOpenPhoto = {
                        photoId = it.id
                        route = "detail"
                    },
                    onOpenCamera = {
                        cameraReturn = "gallery"
                        route = "camera"
                    },
                )
                "detail" -> PhotoDetailScreen(
                    vm = vm,
                    photoId = state.photoId.orEmpty(),
                    onBack = {
                        photoId = null
                        route = "gallery"
                    },
                    onDeleted = {
                        photoId = null
                        route = "gallery"
                    },
                )
                "settings" -> SettingsScreen(
                    vm = vm,
                    onBack = { route = "home" },
                    onOpenPairing = {
                        vm.resetPairingState()
                        pairingReturn = "settings"
                        route = "pairing"
                    },
                )
                else -> HomeScreen(
                    vm = vm,
                    onOpenCamera = {
                        cameraReturn = "home"
                        route = "camera"
                    },
                    onOpenGallery = {
                        filterName = GalleryFilter.ALL.name
                        route = "gallery"
                    },
                    onOpenUnassigned = {
                        filterName = GalleryFilter.UNASSIGNED.name
                        route = "gallery"
                    },
                    onOpenSettings = { route = "settings" },
                    onOpenPairing = {
                        vm.resetPairingState()
                        pairingReturn = "home"
                        route = "pairing"
                    },
                )
            }
        }
    }
}
