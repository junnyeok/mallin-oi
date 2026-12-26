import AVFAudio
import Capacitor

@objc(CompletionAudioSessionPlugin)
public class CompletionAudioSessionPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate {
    public let identifier = "CompletionAudioSessionPlugin"
    public let jsName = "CompletionAudioSession"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isExternalAudioPlaying", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playCompletionSound", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "beginInterruption", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endInterruption", returnType: CAPPluginReturnPromise)
    ]

    private var isActive = false
    private var completionPlayer: AVAudioPlayer?

    @objc func isExternalAudioPlaying(_ call: CAPPluginCall) {
        let session = AVAudioSession.sharedInstance()
        call.resolve(["playing": session.isOtherAudioPlaying])
    }

    @objc func beginInterruption(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            do {
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(
                    .playback,
                    mode: .default,
                    options: [.mixWithOthers, .duckOthers]
                )
                try session.setActive(true)
                isActive = true
                call.resolve(["active": true])
            } catch {
                isActive = false
                call.resolve([
                    "active": false,
                    "message": error.localizedDescription
                ])
            }
        }
    }

    @objc func playCompletionSound(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            stopCompletionSound()
            let session = AVAudioSession.sharedInstance()
            guard !session.isOtherAudioPlaying else {
                call.resolve(["played": false])
                return
            }
            guard let url = Bundle.main.url(
                forResource: "mallinoi-reward",
                withExtension: "mp3",
                subdirectory: "public/assets/mp3"
            ) else {
                call.reject("Completion audio is missing from the app bundle.")
                return
            }

            do {
                let player = try AVAudioPlayer(contentsOf: url)
                player.delegate = self
                try session.setCategory(.playback, mode: .default, options: .mixWithOthers)
                try session.setActive(true)
                isActive = true
                completionPlayer = player
                guard player.play() else {
                    stopCompletionSound()
                    call.reject("Completion audio could not start.")
                    return
                }
                call.resolve(["played": true, "durationMs": player.duration * 1000])
            } catch {
                stopCompletionSound()
                call.reject("Completion audio could not start.", nil, error)
            }
        }
    }

    @objc func endInterruption(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            stopCompletionSound()
            call.resolve()
        }
    }

    public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard completionPlayer === player else { return }
        stopCompletionSound()
    }

    public func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        guard completionPlayer === player else { return }
        stopCompletionSound()
    }

    private func stopCompletionSound() {
        completionPlayer?.stop()
        completionPlayer = nil
        deactivateAndNotifyOtherAudio()
    }

    private func deactivateAndNotifyOtherAudio() {
        guard isActive else { return }
        isActive = false

        do {
            try AVAudioSession.sharedInstance().setActive(
                false,
                options: .notifyOthersOnDeactivation
            )
        } catch {
            // 페이지 종료 중에도 외부 오디오 복원 시도 때문에 앱 종료를 막지 않는다.
        }
    }

    deinit {
        stopCompletionSound()
    }
}
