package com.ekspertizacamera.poc

import android.app.Application
import com.ekspertizacamera.poc.data.PhotoRepository
import com.ekspertizacamera.poc.discovery.MdnsDiscovery
import com.ekspertizacamera.poc.security.PairingStore
import com.ekspertizacamera.poc.upload.UploadScheduler
import com.ekspertizacamera.poc.upload.UploadWorker

class AppContainer(app: Application) {
    val pairingStore = PairingStore(app)
    val photos = PhotoRepository(app)
    val discovery = MdnsDiscovery(app)
}

class App : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        UploadWorker.createChannel(this)
        if (container.pairingStore.load() != null) {
            // Survives process death and reboot; the worker itself is idempotent and resumable.
            UploadScheduler.enqueue(this)
        }
    }
}
