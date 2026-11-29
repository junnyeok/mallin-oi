import Foundation
import Security
import UIKit
import UserNotifications

@MainActor
final class SitePushNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = SitePushNotifications()

    private struct Link: Sendable {
        let identifier: String
        let url: URL

        init?(_ response: UNNotificationResponse) {
            let request = response.notification.request
            guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
                  let path = request.content.userInfo["path"] as? String,
                  let url = SiteURLs.pushDestination(path) else { return nil }
            identifier = request.identifier
            self.url = url
        }
    }

    private struct Pairing {
        let code: UUID
        let installationID: UUID
    }

    private var onOpen: ((URL) -> Void)?
    private var onChange: (() -> Void)?
    private var queuedLink: Link?
    private var mostRecentLink: String?
    private var enabled = false
    private var checkingPermission = false
    private var token: String?
    private var pendingPairing: Task<Pairing?, Never>?
    private var deliveryUpdate: Task<Void, Never>?
    private var disabledOnServer = false

    private var environment: String? {
        switch Bundle.main.object(forInfoDictionaryKey: "MallinoiAPSEnvironment") as? String {
        case "development": return "sandbox"
        case "production": return "production"
        default: return nil
        }
    }

    func attach(
        open: @escaping (URL) -> Void,
        changed: @escaping () -> Void,
        launchResponse: UNNotificationResponse?
    ) {
        onOpen = open
        onChange = changed
        if let link = queuedLink {
            queuedLink = nil
            open(link.url)
        }
        if let launchResponse, let link = Link(launchResponse) { route(link) }
    }

    func refreshAuthorization() async {
        guard !checkingPermission, environment != nil else { return }
        checkingPermission = true
        defer { checkingPermission = false }

        let center = UNUserNotificationCenter.current()
        var status = await center.notificationSettings().authorizationStatus
        if status == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            status = await center.notificationSettings().authorizationStatus
        }

        let wasEnabled = enabled
        enabled = status == .authorized || status == .provisional || status == .ephemeral
        if enabled {
            disabledOnServer = false
            UIApplication.shared.registerForRemoteNotifications()
        } else {
            token = nil
            if status == .denied {
                UIApplication.shared.unregisterForRemoteNotifications()
                updateDelivery(token: nil)
            }
        }
        if enabled != wasEnabled { onChange?() }
    }

    func didRegister(_ data: Data) {
        guard enabled else { return }
        let updated = data.map { String(format: "%02x", $0) }.joined()
        guard !updated.isEmpty, updated != token else { return }
        token = updated
        updateDelivery(token: updated)
        onChange?()
    }

    func pairingState() async -> [String: Any] {
        let unavailable = ["pairCode": NSNull()]
        guard enabled, let token, let environment,
              let identity = PushInstallationIdentity.loadOrCreate() else { return unavailable }

        if let pendingPairing { return (await pendingPairing.value).map(pairingPayload) ?? unavailable }

        let task = Task {
            let pairing = Pairing(code: UUID(), installationID: identity.id)
            guard await self.call("begin_mallinoi_push_pairing", identity: identity, values: [
                "p_pair_code": pairing.code.uuidString,
                "p_platform": "ios",
                "p_token": token,
                "p_environment": environment,
            ]),
            self.enabled, self.token == token else { return nil as Pairing? }
            return pairing
        }
        pendingPairing = task
        defer { pendingPairing = nil }
        return (await task.value).map(pairingPayload) ?? unavailable
    }

    private func pairingPayload(_ pairing: Pairing) -> [String: Any] {
        ["pairCode": pairing.code.uuidString, "installationId": pairing.installationID.uuidString]
    }

    private func updateDelivery(token provided: String?) {
        guard let identity = PushInstallationIdentity.load() else { return }
        let priorUpdate = deliveryUpdate
        deliveryUpdate = Task {
            await priorUpdate?.value
            if let provided {
                guard self.enabled, self.token == provided else { return }
                _ = await self.call("refresh_mallinoi_push_token", identity: identity, values: [
                    "p_token": provided,
                ])
            } else {
                guard !self.enabled, !self.disabledOnServer else { return }
                self.disabledOnServer = await self.call("disable_mallinoi_push_installation", identity: identity)
            }
        }
    }

    private func call(
        _ function: String,
        identity: PushInstallationIdentity,
        values: [String: String] = [:]
    ) async -> Bool {
        var parameters = values
        parameters["p_installation_id"] = identity.id.uuidString
        parameters["p_installation_secret"] = identity.secret
        do {
            _ = try await SitePublicRPC.call(function, body: JSONEncoder().encode(parameters))
            return true
        } catch {
            return false
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        // The web notification center handles foreground activity.
        DispatchQueue.main.async { completionHandler([]) }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let link = Link(response)
        // UIKit also resumes the notification's scene transition during completion.
        DispatchQueue.main.async { [weak self] in
            if let link { self?.route(link) }
            completionHandler()
        }
    }

    private func route(_ link: Link) {
        guard link.identifier != mostRecentLink else { return }
        mostRecentLink = link.identifier
        if let onOpen {
            onOpen(link.url)
        } else {
            queuedLink = link
        }
    }
}

private struct PushInstallationIdentity: Codable {
    let id: UUID
    let secret: String

    private static var keychainQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.mallinoi.site.push",
            kSecAttrAccount as String: "installation",
        ]
    }

    static func load() -> Self? {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }

    static func loadOrCreate() -> Self? {
        if let identity = load() { return identity }

        var random = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else { return nil }
        let identity = Self(id: UUID(), secret: random.map { String(format: "%02x", $0) }.joined())
        guard let data = try? JSONEncoder().encode(identity) else { return nil }

        var item = keychainQuery
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        switch SecItemAdd(item as CFDictionary, nil) {
        case errSecSuccess: return identity
        case errSecDuplicateItem: return load()
        default: return nil
        }
    }
}
