import Toybox.Application;
import Toybox.Background;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.WatchUi;

(:background, :glance)
class ChallengeApp extends Application.AppBase {
    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() {
        var view = new MainView();
        return [view, new MainDelegate(view)];
    }

    (:glance)
    function getGlanceView() {
        return [new ChallengeGlance()];
    }

    function getServiceDelegate() {
        return [new SyncService()];
    }

    // Der Hintergrunddienst hat etwas gesendet oder geholt.
    function onBackgroundData(data) as Void {
        WatchUi.requestUpdate();
    }
}

// Sendet, was ohne Handy eingetragen wurde, und holt den Stand für die Vorschau.
(:background)
class SyncService extends System.ServiceDelegate {
    private var _cloud as Cloud?;

    function initialize() {
        ServiceDelegate.initialize();
    }

    function onTemporalEvent() as Void {
        _cloud = new Cloud(method(:onDone));
        (_cloud as Cloud).run();
    }

    function onDone(ok as Boolean) as Void {
        Background.exit(ok);
    }
}
