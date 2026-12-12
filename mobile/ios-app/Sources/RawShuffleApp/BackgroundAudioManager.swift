import Foundation
import AVFoundation
import MediaPlayer

final class BackgroundAudioManager {
    static let shared = BackgroundAudioManager()

    private var silentPlayer: AVAudioPlayer?
    private var commandsRegistered = false

    var onNextTrack: (() -> Void)?
    var onPreviousTrack: (() -> Void)?
    var onPlay: (() -> Void)?
    var onPause: (() -> Void)?
    var onTogglePlayPause: (() -> Void)?

    private init() {
        configureSession()
        observeInterruptions()
    }

    func configureSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true)
        } catch {
            print("[RawShuffle] AVAudioSession config error:", error.localizedDescription)
        }
    }

    func startSilentKeepAliveIfNeeded() {
        configureSession()
        if silentPlayer == nil {
            if let wavData = makeSilentWavData(durationSeconds: 1.0, sampleRate: 8000) {
                silentPlayer = try? AVAudioPlayer(data: wavData)
                silentPlayer?.numberOfLoops = -1
                silentPlayer?.volume = 0.0
                silentPlayer?.prepareToPlay()
            }
        }
        if silentPlayer?.isPlaying == false {
            silentPlayer?.play()
        }
    }

    func stopSilentKeepAlive() {
        if silentPlayer?.isPlaying == true {
            silentPlayer?.stop()
        }
    }

    func registerRemoteCommands() {
        guard !commandsRegistered else { return }
        commandsRegistered = true

        let center = MPRemoteCommandCenter.shared()

        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.onNextTrack?()
            return .success
        }

        center.previousTrackCommand.isEnabled = true
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.onPreviousTrack?()
            return .success
        }

        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            self?.onPlay?()
            return .success
        }

        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            self?.onPause?()
            return .success
        }

        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.onTogglePlayPause?()
            return .success
        }
    }

    func updateNowPlaying(title: String, artist: String, duration: Double, elapsed: Double, isPlaying: Bool) {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: artist,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0
        ]
        if duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = elapsed
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info

        if isPlaying {
            startSilentKeepAliveIfNeeded()
        } else {
            stopSilentKeepAlive()
        }
    }

    private func observeInterruptions() {
        NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let info = note.userInfo,
                  let typeVal = info[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: typeVal) else { return }
            if type == .ended {
                self?.configureSession()
                if let optVal = info[AVAudioSessionInterruptionOptionKey] as? UInt,
                   AVAudioSession.InterruptionOptions(rawValue: optVal).contains(.shouldResume) {
                    self?.onPlay?()
                }
            }
        }
    }

    private func makeSilentWavData(durationSeconds: Double, sampleRate: Int) -> Data? {
        let numSamples = Int(Double(sampleRate) * durationSeconds)
        let dataSize = numSamples * 2
        let fileSize = 36 + dataSize

        var data = Data(capacity: 44 + dataSize)
        func appendLE<T: FixedWidthInteger>(_ val: T) {
            var le = val.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }

        data.append("RIFF".data(using: .ascii)!)
        appendLE(UInt32(fileSize))
        data.append("WAVE".data(using: .ascii)!)
        data.append("fmt ".data(using: .ascii)!)
        appendLE(UInt32(16))
        appendLE(UInt16(1))                 // PCM
        appendLE(UInt16(1))                 // Mono
        appendLE(UInt32(sampleRate))
        appendLE(UInt32(sampleRate * 2))
        appendLE(UInt16(2))
        appendLE(UInt16(16))
        data.append("data".data(using: .ascii)!)
        appendLE(UInt32(dataSize))
        data.append(Data(count: dataSize))  // Pure silence
        return data
    }
}
