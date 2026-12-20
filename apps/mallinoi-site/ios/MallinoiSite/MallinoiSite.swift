import AuthenticationServices
import AVFAudio
import Combine
import MediaPlayer
import SwiftUI
import UIKit
import UserNotifications
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = SitePushNotifications.shared
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        SitePushNotifications.shared.didRegister(deviceToken)
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let scene = scene as? UIWindowScene else { return }
        let controller = SiteViewController()
        if connectionOptions.urlContexts.contains(where: { SiteURLs.isProfileLink($0.url) }) {
            controller.openProfile()
        }
        SitePushNotifications.shared.attach(
            open: { [weak controller] url in controller?.openPushDestination(url) },
            changed: { [weak controller] in controller?.announcePushStateChange() },
            launchResponse: connectionOptions.notificationResponse
        )
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        self.window = window
        window.makeKeyAndVisible()
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        guard contexts.contains(where: { SiteURLs.isProfileLink($0.url) }) else { return }
        (window?.rootViewController as? SiteViewController)?.openProfile()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        guard let controller = window?.rootViewController as? SiteViewController else { return }
        controller.siteDidBecomeActive()
        controller.checkForAppUpdate()
        Task { await SitePushNotifications.shared.refreshAuthorization() }
    }

    func sceneWillResignActive(_ scene: UIScene) {
        (window?.rootViewController as? SiteViewController)?.siteWillResignActive()
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        (window?.rootViewController as? SiteViewController)?.siteDidEnterBackground()
    }
}

final class SiteViewController: UIViewController {
    private static let initialThemeColor = UIColor(red: 182 / 255, green: 216 / 255, blue: 106 / 255, alpha: 1)
    private static let themeWorld = WKContentWorld.world(name: "MallinoiSiteTheme")
    private static let themeMessage = "mallinoiTheme"
    private static let resumeHomeAfter = Duration.seconds(300)
    private static let homeLaunchTimeout = Duration.milliseconds(2500)
    private static let homeLaunchBackground = UIColor(red: 245 / 255, green: 251 / 255, blue: 221 / 255, alpha: 1)

    private let library = OfflineLibrary()
    private var offlineLibraryObservation: AnyCancellable?
    private let loading = UIActivityIndicatorView(style: .medium)
    private let homeLaunchCover = UIView()
    private let homeLaunchProgress = UIProgressView(progressViewStyle: .default)
    private var homeLaunchDeadline: Task<Void, Never>?
    private var homeLaunchCommitted = false
    private let connectionNotice = UIStackView()
    private let connectionNoticeTitle = UILabel()
    private let topTheme = UIView()
    private var scrollObservation: NSKeyValueObservation?
    private var retryRequest = URLRequest(url: SiteURLs.home)
    private var backgroundEnteredAt: ContinuousClock.Instant?
    private var siteMediaSuspended = false
    private var activeNavigation: WKNavigation?
    private var needsHomeRecovery = false
    private var queuedPushDestination: URL?
    private var isLoadingPushDestination = false
    private var didRetryTerminatedProcess = false
    private var authentication: (request: String, session: ASWebAuthenticationSession)?
    private var isPresentingPostShare = false
    private var isCheckingForAppUpdate = false
    private var nextAppUpdateCheck: ContinuousClock.Instant = .now
    private var pendingAppUpdate: String?
    private var appUpdatePresentationRetry: Task<Void, Never>?
    private var pageStatusBarStyle: UIStatusBarStyle = .darkContent
    private var pageHeaderTop: CGFloat = 0
    private var pageHeaderBottom: CGFloat = 0
    private var themeStatusBarStyle: UIStatusBarStyle = .darkContent

    override var preferredStatusBarStyle: UIStatusBarStyle {
        homeLaunchDeadline == nil ? themeStatusBarStyle : .darkContent
    }

    private lazy var webView: WKWebView = {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        configuration.allowsPictureInPictureMediaPlayback = false
        configuration.limitsNavigationsToAppBoundDomains = true
        let content = configuration.userContentController
        let handler = SiteMessageHandler(controller: self)
        content.addScriptMessageHandler(handler, contentWorld: .page, name: "mallinoiSite")
        content.addScriptMessageHandler(handler, contentWorld: Self.themeWorld, name: Self.themeMessage)
        content.addUserScript(WKUserScript(
            source: Self.themeScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: Self.themeWorld
        ))
        content.addUserScript(WKUserScript(
            source: "window.__MALLINOI_HOME_LAUNCH__ = true; window.__MALLINOI_SITE_NATIVE_SHARE__ = true;",
            injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.contentInsetAdjustmentBehavior = .always
        return webView
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        offlineLibraryObservation = library.$articles.dropFirst().sink { [weak self] _ in
            guard let self, let url = webView.url, OfflineArticle.postID(from: url) != nil else { return }
            webView.evaluateJavaScript(
                "document.dispatchEvent(new Event('mallin:saved-articles-changed'))",
                completionHandler: nil
            )
        }
        view.backgroundColor = .systemBackground
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor),
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        topTheme.backgroundColor = Self.initialThemeColor
        topTheme.translatesAutoresizingMaskIntoConstraints = false
        topTheme.isUserInteractionEnabled = false
        view.addSubview(topTheme)
        NSLayoutConstraint.activate([
            topTheme.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            topTheme.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            topTheme.topAnchor.constraint(equalTo: view.topAnchor),
            topTheme.bottomAnchor.constraint(equalTo: safeArea.topAnchor),
        ])
        scrollObservation = webView.scrollView.observe(\.contentOffset, options: [.initial, .new]) { [weak self] _, _ in
            self?.updateTopChrome()
        }

        loading.accessibilityLabel = "말린오이닷컴을 불러오고 있어요"
        loading.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(loading)
        NSLayoutConstraint.activate([
            loading.centerXAnchor.constraint(equalTo: safeArea.centerXAnchor),
            loading.centerYAnchor.constraint(equalTo: safeArea.centerYAnchor),
        ])

        configureConnectionNotice()
        configureHomeLaunch()
        if let url = retryRequest.url, SiteURLs.isHome(url) { beginHomeLaunch() }
        loadSite()
    }

    private func announceBackgroundState(_ backgrounded: Bool) {
        guard isViewLoaded else { return }
        let suspensionChanged = siteMediaSuspended != backgrounded
        siteMediaSuspended = backgrounded
        if backgrounded, !suspensionChanged {
            releaseSystemMediaSession()
            return
        }
        if let url = webView.url, SiteURLs.isSitePage(url) {
            let event = backgrounded ? "mallin:app-backgrounded" : "mallin:app-foregrounded"
            webView.evaluateJavaScript(
                "window.__MALLINOI_SITE_BACKGROUND__ = \(backgrounded); window.dispatchEvent(new Event('\(event)'));",
                completionHandler: nil
            )
        }
        if backgrounded {
            // Pause before suspending so returning to the app doesn't resume the old media.
            webView.pauseAllMediaPlayback { [weak self] in self?.releaseSystemMediaSession() }
            webView.setAllMediaPlaybackSuspended(true) { [weak self] in self?.releaseSystemMediaSession() }
            webView.closeAllMediaPresentations(completionHandler: nil)
            releaseSystemMediaSession()
        } else if suspensionChanged {
            webView.setAllMediaPlaybackSuspended(false, completionHandler: nil)
        }
    }

    private func releaseSystemMediaSession() {
        guard siteMediaSuspended else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        // WebKit may still be stopping audio; the pause/suspension completions retry.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func siteWillResignActive() {
        announceBackgroundState(true)
    }

    func siteDidEnterBackground(at time: ContinuousClock.Instant = .now) {
        announceBackgroundState(true)
        backgroundEnteredAt = time
        appUpdatePresentationRetry?.cancel()
        appUpdatePresentationRetry = nil
    }

    func siteDidBecomeActive(at time: ContinuousClock.Instant = .now) {
        announceBackgroundState(false)
        let shouldStartAtHome = backgroundEnteredAt.map {
            $0.duration(to: time) >= Self.resumeHomeAfter
        } ?? false
        backgroundEnteredAt = nil

        guard authentication == nil else { return }
        if shouldStartAtHome || needsHomeRecovery {
            if isLoadingPushDestination {
                loadSite()
            } else {
                loadHome()
            }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        checkForAppUpdate()
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        updateTopChrome()
    }

    func checkForAppUpdate() {
        guard viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive else { return }
        if pendingAppUpdate != nil {
            presentPendingAppUpdate()
            return
        }
        guard !isCheckingForAppUpdate, .now >= nextAppUpdateCheck else { return }

        isCheckingForAppUpdate = true
        Task { [weak self] in
            let version = try? await SiteAppUpdate.availableVersion()
            guard let self else { return }
            isCheckingForAppUpdate = false
            nextAppUpdateCheck = .now.advanced(by: SiteAppUpdate.lookupInterval)
            pendingAppUpdate = version
            presentPendingAppUpdate()
        }
    }

    private func presentPendingAppUpdate() {
        guard let version = pendingAppUpdate,
              viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive else { return }
        guard !SiteAppUpdate.isPostponed(version) else {
            pendingAppUpdate = nil
            return
        }
        guard presentedViewController == nil, transitionCoordinator == nil,
              authentication == nil, !isPresentingPostShare,
              homeLaunchDeadline == nil else {
            retryAppUpdatePresentation()
            return
        }
        appUpdatePresentationRetry?.cancel()
        appUpdatePresentationRetry = nil
        pendingAppUpdate = nil

        let alert = UIAlertController(
            title: "말린오이닷컴 업데이트",
            message: "새 버전 \(version)이 나왔어요. App Store에서 업데이트할 수 있어요.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "나중에", style: .cancel) { _ in
            SiteAppUpdate.postpone(version)
        })
        let update = UIAlertAction(title: "업데이트하기", style: .default) { [weak self] _ in
            self?.nextAppUpdateCheck = .now.advanced(by: SiteAppUpdate.lookupInterval)
            UIApplication.shared.open(SiteAppUpdate.appStoreURL)
        }
        alert.addAction(update)
        alert.preferredAction = update
        present(alert, animated: true)
    }

    private func retryAppUpdatePresentation() {
        guard appUpdatePresentationRetry == nil else { return }
        appUpdatePresentationRetry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled, let self else { return }
            appUpdatePresentationRetry = nil
            presentPendingAppUpdate()
        }
    }

    private func configureHomeLaunch() {
        let mark = UIImageView(image: UIImage(named: "SiteMark"))
        mark.contentMode = .scaleAspectFit
        mark.isAccessibilityElement = true
        mark.accessibilityLabel = "말린오이닷컴"
        homeLaunchProgress.accessibilityLabel = "홈 화면 불러오는 중"
        homeLaunchProgress.progressTintColor = UIColor(red: 93 / 255, green: 134 / 255, blue: 42 / 255, alpha: 1)
        homeLaunchProgress.trackTintColor = UIColor(red: 223 / 255, green: 234 / 255, blue: 191 / 255, alpha: 1)

        homeLaunchCover.backgroundColor = Self.homeLaunchBackground
        homeLaunchCover.accessibilityViewIsModal = true
        homeLaunchCover.isHidden = true
        [homeLaunchCover, mark, homeLaunchProgress].forEach { $0.translatesAutoresizingMaskIntoConstraints = false }
        view.addSubview(homeLaunchCover)
        homeLaunchCover.addSubview(mark)
        homeLaunchCover.addSubview(homeLaunchProgress)
        NSLayoutConstraint.activate([
            homeLaunchCover.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            homeLaunchCover.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            homeLaunchCover.topAnchor.constraint(equalTo: view.topAnchor),
            homeLaunchCover.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            mark.centerXAnchor.constraint(equalTo: homeLaunchCover.centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: homeLaunchCover.centerYAnchor, constant: -20),
            mark.widthAnchor.constraint(equalToConstant: 136),
            mark.heightAnchor.constraint(equalTo: mark.widthAnchor),
            homeLaunchProgress.centerXAnchor.constraint(equalTo: mark.centerXAnchor),
            homeLaunchProgress.topAnchor.constraint(equalTo: mark.bottomAnchor, constant: 8),
            homeLaunchProgress.widthAnchor.constraint(equalToConstant: 180),
            homeLaunchProgress.heightAnchor.constraint(equalToConstant: 6),
        ])
    }

    private func beginHomeLaunch() {
        homeLaunchProgress.setProgress(0.12, animated: false)
        homeLaunchCommitted = false
        homeLaunchCover.isHidden = false
        webView.accessibilityElementsHidden = true
        homeLaunchDeadline = Task { [weak self] in
            try? await Task.sleep(for: Self.homeLaunchTimeout)
            guard !Task.isCancelled, let self else { return }
            finishHomeLaunch()
            if !homeLaunchCommitted {
                connectionNoticeTitle.text = "연결이 지연되고 있어요."
                connectionNotice.isHidden = false
            }
        }
        setNeedsStatusBarAppearanceUpdate()
    }

    private func finishHomeLaunch() {
        guard let deadline = homeLaunchDeadline else { return }
        deadline.cancel()
        homeLaunchDeadline = nil
        homeLaunchCover.isHidden = true
        webView.accessibilityElementsHidden = false
        setNeedsStatusBarAppearanceUpdate()
        presentPendingAppUpdate()
    }

    private func configureConnectionNotice() {
        connectionNoticeTitle.font = .preferredFont(forTextStyle: .subheadline)
        connectionNoticeTitle.adjustsFontForContentSizeCategory = true
        connectionNoticeTitle.textAlignment = .center
        connectionNoticeTitle.numberOfLines = 0

        let retry = UIButton(type: .system)
        retry.setTitle("다시 시도", for: .normal)
        retry.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            if let url = retryRequest.url, SiteURLs.isHome(url), webView.url == nil { beginHomeLaunch() }
            loadSite()
        }, for: .touchUpInside)

        let saved = UIButton(type: .system)
        saved.setTitle("저장된 글", for: .normal)
        saved.addAction(UIAction { [weak self] _ in _ = self?.showReader() }, for: .touchUpInside)

        let actions = UIStackView(arrangedSubviews: [retry, saved])
        actions.distribution = .fillEqually
        [connectionNoticeTitle, actions].forEach(connectionNotice.addArrangedSubview)
        connectionNotice.axis = .vertical
        connectionNotice.spacing = 4
        connectionNotice.isLayoutMarginsRelativeArrangement = true
        connectionNotice.directionalLayoutMargins = .init(top: 10, leading: 12, bottom: 6, trailing: 12)
        connectionNotice.backgroundColor = .secondarySystemBackground
        connectionNotice.layer.cornerRadius = 12
        connectionNotice.translatesAutoresizingMaskIntoConstraints = false
        connectionNotice.isHidden = true
        view.addSubview(connectionNotice)
        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            connectionNotice.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor, constant: 12),
            connectionNotice.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor, constant: -12),
            connectionNotice.bottomAnchor.constraint(equalTo: safeArea.bottomAnchor, constant: -8),
        ])
    }

    func openProfile() {
        backgroundEnteredAt = nil
        retryRequest = URLRequest(url: SiteURLs.profile)
        if isViewLoaded { loadSite() }
    }

    func openPushDestination(_ url: URL) {
        backgroundEnteredAt = nil
        queuedPushDestination = url
        openQueuedPushDestination()
    }

    private func openQueuedPushDestination() {
        guard authentication == nil, let destination = queuedPushDestination else { return }
        queuedPushDestination = nil
        isLoadingPushDestination = true
        retryRequest = URLRequest(url: destination)
        if isViewLoaded { loadSite() }
    }

    func announcePushStateChange() {
        guard isViewLoaded, let url = webView.url, SiteURLs.isSitePage(url) else { return }
        webView.evaluateJavaScript(
            "document.dispatchEvent(new Event('mallin:push-state-changed'))",
            completionHandler: nil
        )
    }

    private func loadHome() {
        retryRequest = URLRequest(url: SiteURLs.home)
        pageHeaderTop = 0
        pageHeaderBottom = 0
        applyPageTheme(Self.initialThemeColor, statusBarStyle: .darkContent)
        loadSite()
    }

    private func loadSite() {
        if let url = retryRequest.url, !SiteURLs.isHome(url) { finishHomeLaunch() }
        connectionNotice.isHidden = true
        needsHomeRecovery = false
        loading.startAnimating()
        activeNavigation = webView.load(retryRequest)
    }

    private func showConnectionNotice() {
        finishHomeLaunch()
        loading.stopAnimating()
        needsHomeRecovery = true
        connectionNoticeTitle.text = "인터넷 연결을 확인해 주세요."
        connectionNotice.isHidden = false
    }

    private func showReader() -> Bool {
        showSheet(OfflineReader(library: library) { [weak self] url in
            self?.dismiss(animated: true) { [weak self] in
                guard let self else { return }
                retryRequest = URLRequest(url: url)
                loadSite()
            }
        })
    }

    private func showSheet<Content: View>(_ content: Content) -> Bool {
        guard view.window != nil, presentedViewController == nil else { return false }
        let controller = UIHostingController(rootView: content)
        controller.modalPresentationStyle = .formSheet
        present(controller, animated: true)
        return true
    }

    private func showPostShare(url: URL, title: String, reply: @escaping (Any?, String?) -> Void) {
        guard let window = viewIfLoaded?.window,
              window.windowScene?.activationState == .foregroundActive,
              authentication == nil, !isPresentingPostShare else {
            reply(false, nil)
            return
        }

        var presenter: UIViewController = self
        while let presented = presenter.presentedViewController {
            presenter = presented
        }
        guard let sourceView = presenter.viewIfLoaded, sourceView.window === window,
              !presenter.isBeingPresented, !presenter.isBeingDismissed,
              presenter.transitionCoordinator == nil,
              !(presenter is UIAlertController), !(presenter is UIActivityViewController) else {
            reply(false, nil)
            return
        }

        let shareTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let controller = UIActivityViewController(
            activityItems: shareTitle.isEmpty ? [url] : [shareTitle, url], applicationActivities: nil
        )
        if let popover = controller.popoverPresentationController {
            popover.sourceView = sourceView
            popover.sourceRect = CGRect(x: sourceView.bounds.midX, y: sourceView.bounds.midY, width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        isPresentingPostShare = true
        presenter.present(controller, animated: true) { [weak self] in
            self?.isPresentingPostShare = false
            reply(true, nil)
        }
    }

    private func confirmTrustedOrigin(_ frame: WKFrameInfo) -> Bool {
        let origin = frame.securityOrigin
        return frame.isMainFrame && origin.protocol == "https" &&
            origin.host == SiteURLs.host && (origin.port == 0 || origin.port == 443)
    }

    fileprivate func handle(_ message: WKScriptMessage, reply: @escaping (Any?, String?) -> Void) {
        guard message.webView === webView, confirmTrustedOrigin(message.frameInfo),
              let url = webView.url, SiteURLs.isSitePage(url),
              let body = message.body as? [String: Any] else {
            reply(nil, "UNAVAILABLE")
            return
        }
        if message.name == Self.themeMessage {
            guard let path = body["path"] as? String,
                  path == URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
                  let rgb = body["rgb"] as? [Int], rgb.count == 3,
                  rgb.allSatisfy((0...255).contains),
                  let headerTop = body["headerTop"] as? Double,
                  let headerBottom = body["headerBottom"] as? Double,
                  headerTop.isFinite, headerTop >= 0,
                  headerBottom.isFinite, headerBottom >= headerTop else {
                reply(nil, "UNAVAILABLE")
                return
            }
            pageHeaderTop = CGFloat(headerTop)
            pageHeaderBottom = CGFloat(headerBottom)
            updatePageTheme(rgb)
            reply(Double(view.safeAreaInsets.bottom), nil)
            return
        }
        guard let action = body["action"] as? String else {
            reply(nil, "UNAVAILABLE")
            return
        }

        switch action {
        case "homeLaunchProgress":
            guard SiteURLs.isHome(url), homeLaunchDeadline != nil,
                  let progress = body["progress"] as? Int, (50...100).contains(progress) else {
                reply(nil, "UNAVAILABLE")
                return
            }
            homeLaunchProgress.setProgress(
                max(homeLaunchProgress.progress, Float(progress) / 100),
                animated: !UIAccessibility.isReduceMotionEnabled
            )
            if progress == 100 { finishHomeLaunch() }
            reply(true, nil)
        case "pushState":
            if queuedPushDestination != nil, authentication == nil {
                reply(["pairCode": NSNull()], nil)
                openQueuedPushDestination()
            } else {
                Task { reply(await SitePushNotifications.shared.pairingState(), nil) }
            }
        case "authenticate":
            guard let destination = body["url"] as? String, let url = URL(string: destination),
                  SiteURLs.isAuthenticationURL(url),
                  let request = body["request"] as? String, UUID(uuidString: request) != nil else {
                reply(nil, "PROVIDER_FAILED")
                return
            }
            authenticate(at: url, request: request, reply: reply)
        case "openGoogleAuthenticator":
            guard url.path == "/mypage.html" || url.path == "/account/mfa.html" else {
                reply(nil, "UNAVAILABLE")
                return
            }
            let authenticator = URL(string: "googleauthenticator://")!
            let store = URL(string: "itms-apps://apps.apple.com/kr/app/id388497605")!
            UIApplication.shared.open(authenticator) { opened in
                if opened {
                    reply(true, nil)
                } else {
                    UIApplication.shared.open(store) { reply($0, nil) }
                }
            }
        case "openOfflineLibrary":
            reply(showReader(), nil)
        case "isOfflineArticleSaved":
            guard let id = OfflineArticle.postID(from: url) else {
                reply(nil, "UNAVAILABLE")
                return
            }
            reply(library.articles.contains { $0.id == id }, nil)
        case "saveOfflineArticle":
            guard let id = OfflineArticle.postID(from: url) else {
                reply(nil, "UNAVAILABLE")
                return
            }
            reply(showSheet(OfflineSaveSheet(id: id, library: library)), nil)
        case "sharePost":
            guard let id = OfflineArticle.postID(from: url),
                  let destination = body["url"] as? String,
                  let title = body["title"] as? String else {
                reply(false, nil)
                return
            }
            let shareURL = SiteURLs.post(id: id)
            guard destination == shareURL.absoluteString else {
                reply(false, nil)
                return
            }
            showPostShare(url: shareURL, title: title, reply: reply)
        default:
            reply(nil, "UNAVAILABLE")
        }
    }

    private func applyPageTheme(_ color: UIColor, statusBarStyle: UIStatusBarStyle) {
        topTheme.backgroundColor = color
        pageStatusBarStyle = statusBarStyle
        updateTopChrome()
    }

    private func updateTopChrome() {
        let scrollView = webView.scrollView
        let isAtTop = scrollView.contentOffset.y + scrollView.adjustedContentInset.top <= 1
        topTheme.isHidden = !isAtTop
        let iconMidpoint = scrollView.contentOffset.y + view.safeAreaInsets.top / 2
        let headerStillBehindIcons = pageHeaderTop * scrollView.zoomScale <= iconMidpoint &&
            iconMidpoint < pageHeaderBottom * scrollView.zoomScale
        let style = (isAtTop || headerStillBehindIcons) ? pageStatusBarStyle : .default
        guard themeStatusBarStyle != style else { return }
        themeStatusBarStyle = style
        setNeedsStatusBarAppearanceUpdate()
    }

    private func updatePageTheme(_ rgb: [Int]) {
        let components = rgb.map { Double($0) / 255 }
        let linear = components.map { value in
            value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        let luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        let color = UIColor(red: components[0], green: components[1], blue: components[2], alpha: 1)
        applyPageTheme(color, statusBarStyle: luminance > 0.179 ? .darkContent : .lightContent)
    }

    // Observe the live theme in an isolated world. The site swaps pages and post themes in place.
    private static let themeScript = #"""
        (() => {
          const body = document.body;
          const root = document.documentElement;
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const pixel = canvas.getContext('2d', { willReadFrequently: true });
          if (!body || !pixel) return;

          const controlInsets = document.createElement('style');
          controlInsets.textContent = `
            .scroll-fab { margin-bottom: var(--mallinoi-bottom-safe-area, 0px); }
            @media (max-width: 700px) {
              .notification-menu, .bgm-menu, .pickle-menu {
                margin-bottom: var(--mallinoi-bottom-safe-area, 0px);
              }
            }
          `;
          document.head.append(controlInsets);

          function opaqueRGB(color) {
            if (!color) return null;
            pixel.clearRect(0, 0, 1, 1);
            pixel.fillStyle = 'transparent';
            pixel.fillStyle = color.trim();
            pixel.fillRect(0, 0, 1, 1);
            const [red, green, blue, alpha] = pixel.getImageData(0, 0, 1, 1).data;
            return alpha === 255 ? [red, green, blue] : null;
          }

          let lastTheme = '';
          let frame = 0;
          function publish() {
            frame = 0;
            const header = document.querySelector('.site-header');
            const style = getComputedStyle(body);
            const themed = [...body.classList].some(name => name.startsWith('theme-'));
            const rgb = (header && opaqueRGB(getComputedStyle(header).backgroundColor)) ||
              (themed && opaqueRGB(style.getPropertyValue('--color-primary'))) ||
              opaqueRGB(style.backgroundColor) || opaqueRGB(getComputedStyle(root).backgroundColor);
            if (!rgb) return;
            const path = location.pathname;
            const headerRect = header?.getBoundingClientRect();
            const headerTop = headerRect ? Math.max(0, Math.round(headerRect.top + scrollY)) : 0;
            const headerBottom = headerRect ? Math.max(headerTop, Math.round(headerRect.bottom + scrollY)) : 0;
            const theme = `${path}:${rgb.join(',')}:${headerTop}:${headerBottom}:${innerWidth}:${innerHeight}`;
            if (theme === lastTheme) return;
            lastTheme = theme;
            window.webkit.messageHandlers.mallinoiTheme.postMessage({ path, rgb, headerTop, headerBottom })
              .then(bottom => {
                if (lastTheme === theme) root.style.setProperty('--mallinoi-bottom-safe-area', `${bottom}px`);
              })
              .catch(() => {
                if (lastTheme === theme) lastTheme = '';
              });
          }

          function schedule() {
            if (!frame) frame = requestAnimationFrame(publish);
          }

          const observer = new MutationObserver(schedule);
          const attributes = { attributes: true, attributeFilter: ['class', 'style', 'data-calendar-appearance'] };
          observer.observe(root, attributes);
          observer.observe(body, attributes);
          const headerHost = document.querySelector('[data-include="header"]');
          if (headerHost) observer.observe(headerHost, { childList: true });
          document.addEventListener('load', event => {
            if (event.target instanceof HTMLLinkElement && event.target.rel === 'stylesheet') schedule();
          }, true);
          window.addEventListener('pageshow', schedule);
          window.addEventListener('popstate', schedule);
          window.addEventListener('resize', schedule);
          schedule();
        })();
        """#

    private func authenticate(at url: URL, request: String, reply: @escaping (Any?, String?) -> Void) {
        guard view.window != nil, presentedViewController == nil, authentication == nil else {
            reply(nil, "PROVIDER_FAILED")
            return
        }

        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: SiteURLs.authenticationCallbackScheme) {
            [weak self] callback, error in
            DispatchQueue.main.async {
                guard let self, self.authentication?.request == request else { return }
                self.authentication = nil
                guard error == nil, let callback, SiteURLs.completedRequest(from: callback) == request else {
                    reply(nil, "PROVIDER_FAILED")
                    self.openQueuedPushDestination()
                    return
                }
                reply(request, nil)
            }
        }
        session.presentationContextProvider = self
        authentication = (request, session)
        if !session.start() {
            authentication = nil
            reply(nil, "PROVIDER_FAILED")
        }
    }
}

@MainActor
private final class SiteMessageHandler: NSObject, WKScriptMessageHandlerWithReply {
    private weak var controller: SiteViewController?

    init(controller: SiteViewController) {
        self.controller = controller
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard let controller else { replyHandler(nil, "UNAVAILABLE"); return }
        controller.handle(message, reply: replyHandler)
    }
}

extension SiteViewController: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        view.window ?? ASPresentationAnchor()
    }
}

extension SiteViewController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if action.targetFrame?.isMainFrame == false {
            decisionHandler(.allow)
            return
        }

        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if SiteURLs.isSitePage(url) {
            // Retry never re-submits a form.
            retryRequest = URLRequest(url: url)
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                webView.load(action.request)
            } else {
                decisionHandler(.allow)
            }
            return
        }

        decisionHandler(.cancel)
        guard confirmTrustedOrigin(action.sourceFrame) else { return }
        if SiteURLs.provider(for: url) != nil {
            // Cached site code may still try to send the main web view to the provider.
            let alert = UIAlertController(
                title: "소셜 로그인",
                message: "화면을 새로고침한 뒤 다시 시도해 주세요.",
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "확인", style: .default))
            if presentedViewController == nil { present(alert, animated: true) }
            return
        }

        if action.navigationType == .linkActivated,
           let scheme = url.scheme, ["https", "http", "mailto", "tel", "sms", "itms-apps"].contains(scheme) {
            UIApplication.shared.open(url)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        activeNavigation = navigation
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard let navigation, navigation === activeNavigation else { return }
        loading.stopAnimating()
        connectionNotice.isHidden = true
        needsHomeRecovery = false
        if homeLaunchDeadline != nil {
            if let url = webView.url, SiteURLs.isHome(url) {
                homeLaunchCommitted = true
                homeLaunchProgress.setProgress(max(homeLaunchProgress.progress, 0.25), animated: !UIAccessibility.isReduceMotionEnabled)
            } else {
                finishHomeLaunch()
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let navigation, navigation === activeNavigation else { return }
        didRetryTerminatedProcess = false
        isLoadingPushDestination = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleNavigationError(error, navigation: navigation)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleNavigationError(error, navigation: navigation)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        activeNavigation = nil
        finishHomeLaunch()
        loading.stopAnimating()
        needsHomeRecovery = true
        guard view.window?.windowScene?.activationState == .foregroundActive,
              authentication == nil else { return }
        if didRetryTerminatedProcess {
            showConnectionNotice()
        } else {
            didRetryTerminatedProcess = true
            if isLoadingPushDestination {
                loadSite()
            } else {
                loadHome()
            }
        }
    }

    private func handleNavigationError(_ error: Error, navigation: WKNavigation?) {
        guard let navigation, navigation === activeNavigation else { return }
        let error = error as NSError
        if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
        showConnectionNotice()
    }
}

extension SiteViewController: WKUIDelegate {
    private func siteDialog(message: String, frame: WKFrameInfo) -> UIAlertController? {
        guard confirmTrustedOrigin(frame), view.window != nil, presentedViewController == nil else { return nil }
        return UIAlertController(title: "말린오이닷컴", message: message, preferredStyle: .alert)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        guard let dialog = siteDialog(message: message, frame: frame) else { completionHandler(); return }
        dialog.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() })
        present(dialog, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        guard let dialog = siteDialog(message: message, frame: frame) else { completionHandler(false); return }
        dialog.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
        dialog.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) })
        present(dialog, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        guard let dialog = siteDialog(message: prompt, frame: frame) else { completionHandler(nil); return }
        dialog.addTextField { $0.text = defaultText }
        dialog.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(nil) })
        dialog.addAction(UIAlertAction(title: "확인", style: .default) { [weak dialog] _ in
            completionHandler(dialog?.textFields?.first?.text)
        })
        present(dialog, animated: true)
    }
}
