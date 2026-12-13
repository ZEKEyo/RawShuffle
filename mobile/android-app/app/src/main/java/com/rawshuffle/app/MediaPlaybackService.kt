package com.rawshuffle.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle

class MediaPlaybackService : Service() {

    companion object {
        const val CHANNEL_ID = "rawshuffle_playback_channel"
        const val NOTIFICATION_ID = 1042

        const val ACTION_UPDATE = "com.rawshuffle.app.ACTION_UPDATE"
        const val ACTION_PREV = "com.rawshuffle.app.ACTION_PREV"
        const val ACTION_PLAY_PAUSE = "com.rawshuffle.app.ACTION_PLAY_PAUSE"
        const val ACTION_NEXT = "com.rawshuffle.app.ACTION_NEXT"
        const val ACTION_STOP = "com.rawshuffle.app.ACTION_STOP"

        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_ARTIST = "extra_artist"
        const val EXTRA_PLAYING = "extra_playing"
        const val EXTRA_DURATION_MS = "extra_duration_ms"
        const val EXTRA_POSITION_MS = "extra_position_ms"

        @Volatile
        var mediaActionListener: ((String) -> Unit)? = null
    }

    private lateinit var mediaSession: MediaSessionCompat
    private var currentTitle: String = "RawShuffle"
    private var currentArtist: String = "YouTube"
    private var isPlaying: Boolean = false
    private var durationMs: Long = 0L
    private var positionMs: Long = 0L
    private var startedForeground: Boolean = false

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()

        mediaSession = MediaSessionCompat(this, "RawShuffleMediaSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    mediaActionListener?.invoke("play")
                }

                override fun onPause() {
                    mediaActionListener?.invoke("pause")
                }

                override fun onSkipToNext() {
                    mediaActionListener?.invoke("next")
                }

                override fun onSkipToPrevious() {
                    mediaActionListener?.invoke("prev")
                }
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PREV -> mediaActionListener?.invoke("prev")
            ACTION_PLAY_PAUSE -> mediaActionListener?.invoke("togglePlayPause")
            ACTION_NEXT -> mediaActionListener?.invoke("next")
            ACTION_STOP -> {
                stopForeground(STOP_FOREGROUND_REMOVE)
                startedForeground = false
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_UPDATE, null -> {
                if (intent != null) {
                    currentTitle = intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: currentTitle
                    currentArtist = intent.getStringExtra(EXTRA_ARTIST)?.takeIf { it.isNotBlank() } ?: currentArtist
                    isPlaying = intent.getBooleanExtra(EXTRA_PLAYING, isPlaying)
                    durationMs = intent.getLongExtra(EXTRA_DURATION_MS, durationMs)
                    positionMs = intent.getLongExtra(EXTRA_POSITION_MS, positionMs)
                }
                updateSessionAndNotification()
            }
        }
        return START_STICKY
    }

    private fun updateSessionAndNotification() {
        val state = if (isPlaying) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS

        mediaSession.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(state, positionMs, if (isPlaying) 1.0f else 0.0f)
                .build()
        )

        mediaSession.setMetadata(
            MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs)
                .build()
        )

        val notification = buildNotification()
        if (!startedForeground) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            startedForeground = true
        } else {
            val nm = getSystemService(NotificationManager::class.java)
            nm?.notify(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(): Notification {
        val piFlags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

        val contentIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            piFlags
        )

        val prevIntent = PendingIntent.getService(
            this, 1, Intent(this, MediaPlaybackService::class.java).setAction(ACTION_PREV), piFlags
        )
        val playPauseIntent = PendingIntent.getService(
            this, 2, Intent(this, MediaPlaybackService::class.java).setAction(ACTION_PLAY_PAUSE), piFlags
        )
        val nextIntent = PendingIntent.getService(
            this, 3, Intent(this, MediaPlaybackService::class.java).setAction(ACTION_NEXT), piFlags
        )

        val playPauseIcon = if (isPlaying) R.drawable.ic_notif_pause else R.drawable.ic_notif_play
        val playPauseLabel = if (isPlaying) "Pause" else "Play"

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notif_shuffle)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setContentIntent(contentIntent)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(R.drawable.ic_notif_prev, "Previous", prevIntent)
            .addAction(playPauseIcon, playPauseLabel, playPauseIntent)
            .addAction(R.drawable.ic_notif_next, "Next", nextIntent)
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )
            .build()
    }

    private fun createNotificationChannel() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "RawShuffle Playback",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Background playback and media controls for RawShuffle"
            setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
    }

    override fun onDestroy() {
        mediaSession.isActive = false
        mediaSession.release()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
