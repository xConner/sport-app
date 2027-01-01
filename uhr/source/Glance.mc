import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

(:glance)
class ChallengeGlance extends WatchUi.GlanceView {
    function initialize() {
        GlanceView.initialize();
    }

    function onUpdate(dc as Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var h = dc.getHeight();
        if (!Data.get("linked", false)) {
            line(dc, h / 2, "Challenge", "");
            return;
        }
        var sum = Data.sum();
        var ops = Data.ops();
        var day = Data.today();
        var food = Data.food(sum);
        var fed = food != null && food[F_DAY] == day;
        line(dc, h * (fed ? 17 : 28) / 100, "KZ", today(Data.status(EX_PULL, sum, ops, day)));
        line(dc, h * (fed ? 50 : 72) / 100, "LS", today(Data.status(EX_PUSH, sum, ops, day)));
        if (fed) {
            line(dc, h * 83 / 100, "kcal", Data.num(food[F_KCAL]));
        }
    }

    private function today(s as Array<Number>) as String {
        return Data.num(s[0]) + (s[3] > 0 ? " / " + Data.num(s[3]) : "");
    }

    private function line(dc as Dc, y as Number, name as String, value as String) as Void {
        dc.drawText(0, y, Graphics.FONT_TINY, name + " " + value, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }
}
