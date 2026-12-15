package dev.mushroomhollow.music

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import dev.mushroomhollow.music.data.api.CookieStore
import dev.mushroomhollow.music.data.api.ServerConfig
import dev.mushroomhollow.music.data.api.SessionStore
import okhttp3.OkHttpClient

class SporeMusicApp : Application(), ImageLoaderFactory {

    override fun onCreate() {
        super.onCreate()
        SessionStore.init(this)
        ServerConfig.init(this)
    }

    override fun newImageLoader(): ImageLoader {
        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                val request = chain.request().newBuilder()
                val cookie = CookieStore.cookieHeader
                if (cookie != null) {
                    request.header("Cookie", cookie)
                }
                chain.proceed(request.build())
            }
            .build()

        return ImageLoader.Builder(this)
            .okHttpClient { client }
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(0.20)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("image_cache"))
                    .maxSizeBytes(50L * 1024 * 1024) // 50 MB
                    .build()
            }
            .crossfade(true)
            .build()
    }
}
