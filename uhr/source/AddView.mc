import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Timer;
import Toybox.WatchUi;

// Anzahl einstellen und speichern. Vorbelegt mit dem letzten Satz dieser Übung.
class AddView extends WatchUi.View {
    var ex as Number;
    var count as Number;
    private var _repeat as Timer.Timer = new Timer.Timer();
    private var _dir as Number = 0;

    function initialize(exercise as Number) {
        View.initialize();
        ex = exercise;
        count = Sets.suggestion(exercise);
    }

    function onHide() as Void {
        release();
    }

    function change(by as Number) as Void {
        count += by;
        if (count < 1) {
            count = 1;
        } else if (count > 999) {
            count = 999;
        }
        WatchUi.requestUpdate();
    }

    // Kurz drücken = 1, gedrückt halten = Fünferschritte
    function press(dir as Number) as Void {
        change(dir);
        _dir = dir;
        _repeat.start(method(:onRepeat), 350, true);
    }

    function release() as Void {
        _dir = 0;
        _repeat.stop();
    }

    function onRepeat() as Void {
        if (_dir != 0) {
            change(_dir * 5);
        }
    }

    function onUpdate(dc as Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var w = dc.getWidth();
        var h = dc.getHeight();
        dc.drawText(w * 34 / 100, h * 12 / 100, Graphics.FONT_XTINY, "Neuer Satz", CENTER);
        dc.drawText(w * 34 / 100, h * 26 / 100, Graphics.FONT_TINY, exName(ex), CENTER);
        drawSub(dc, method(:drawTag));
        dc.drawText(w / 2, h * 54 / 100, Graphics.FONT_NUMBER_THAI_HOT, count.toString(), CENTER);
        // Pfeile neben den Tasten UP und DOWN
        dc.fillPolygon([[10, h / 2 - 6], [22, h / 2 - 6], [16, h / 2 - 16]]);
        dc.fillPolygon([[10, h / 2 + 6], [22, h / 2 + 6], [16, h / 2 + 16]]);
        dc.drawText(w / 2, h * 84 / 100, Graphics.FONT_XTINY, "START speichert", CENTER);
    }

    function drawTag(dc as Dc, x as Number, y as Number, r as Number) as Void {
        dc.drawText(x, y, Graphics.FONT_XTINY, exTag(ex, Data.sum()), CENTER);
    }
}

class AddDelegate extends WatchUi.InputDelegate {
    private var _add as AddView;
    private var _main as MainView;

    function initialize(add as AddView, main as MainView) {
        InputDelegate.initialize();
        _add = add;
        _main = main;
    }

    function onKeyPressed(evt as WatchUi.KeyEvent) as Boolean {
        var k = evt.getKey();
        if (k == WatchUi.KEY_UP) {
            _add.press(1);
        } else if (k == WatchUi.KEY_DOWN) {
            _add.press(-1);
        } else {
            return false;
        }
        return true;
    }

    function onKeyReleased(evt as WatchUi.KeyEvent) as Boolean {
        _add.release();
        return false;
    }

    function onKey(evt as WatchUi.KeyEvent) as Boolean {
        var k = evt.getKey();
        if (k == WatchUi.KEY_ENTER) {
            Sets.add(_add.ex, _add.count);
            _main.notice("+" + _add.count + " gespeichert");
            buzz(150);
            WatchUi.popView(WatchUi.SLIDE_IMMEDIATE); // onShow der Hauptansicht sendet den Satz
            return true;
        }
        return k == WatchUi.KEY_UP || k == WatchUi.KEY_DOWN || k == WatchUi.KEY_MENU;
    }
}
