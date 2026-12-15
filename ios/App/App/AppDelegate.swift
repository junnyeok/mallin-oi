import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        storePendingCalendarRoute(from: url)
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

    private func storePendingCalendarRoute(from url: URL) {
        guard url.scheme == "mallinoi", url.host == "calendar" else {
            return
        }

        let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let calendarType = components?.queryItems?.first(where: { $0.name == "type" })?.value ?? ""

        guard ["study", "work", "event"].contains(calendarType) else {
            return
        }

        let defaults = UserDefaults(suiteName: "group.com.mallinoi.calendar") ?? .standard
        let group = components?.queryItems?.first(where: { $0.name == "group" })?.value
        defaults.set(group.flatMap(UUID.init(uuidString:))?.uuidString.lowercased(), forKey: "pending_group_id")
        defaults.set(calendarType, forKey: "pending_calendar_type")
        defaults.synchronize()
    }
}

final class CalendarSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        self.scene(scene, openURLContexts: options.urlContexts)
        for activity in options.userActivities {
            self.scene(scene, continue: activity)
        }
    }

    func scene(_ scene: UIScene, openURLContexts urlContexts: Set<UIOpenURLContext>) {
        let application = UIApplication.shared
        guard let delegate = application.delegate as? AppDelegate else { return }

        for context in urlContexts {
            var options: [UIApplication.OpenURLOptionsKey: Any] = [
                .openInPlace: context.options.openInPlace
            ]
            options[.sourceApplication] = context.options.sourceApplication
            options[.annotation] = context.options.annotation
            // The app delegate stores the widget route before the bridge notifies JavaScript.
            _ = delegate.application(application, open: context.url, options: options)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        let application = UIApplication.shared
        _ = ApplicationDelegateProxy.shared.application(application, continue: userActivity) { _ in }
    }
}
