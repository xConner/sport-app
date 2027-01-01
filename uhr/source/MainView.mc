import Toybox.Attention;
import Toybox.Background;
import Toybox.Communications;
import Toybox.Cryptography;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.Timer;
import Toybox.WatchUi;

const CENTER = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

function exName(ex as Number) as String {
    return (["Klimmzüge", "Liegestütze", "Klimmzüge", "Liegestütze", "Muscle-ups", "Laufen"] as Array<String>)[ex];
}

// Kleiner Zusatz zur Übung: Zusatzgewicht oder „ohne“.
function exTag(ex as Number, sum as Dictionary?) as String {
    if (ex == EX_PULL0 || ex == EX_PUSH0) {
        return "ohne";
    }
    var kg = sum == null ? "0" : sum["kg"] as String;
    return (ex == EX_PULL || ex == EX_PUSH) && !kg.equals("0") ? kg + " kg" : "";
}

function drawSub(dc as Dc, draw as Method(dc as Dc, x as Number, y as Number, r as Number) as Void) as Void {
    var box = WatchUi.getSubscreen();
    if (box != null) {
        draw.invoke(dc, box.x + box.width / 2, box.y + box.height / 2, box.width / 2);
    }
}

function buzz(ms as Number) as Void {
    if (Attention has :vibrate) {
        Attention.vibrate([new Attention.VibeProfile(75, ms)]);
    }
}

class MainView extends WatchUi.View {
    // Reihenfolge beim Blättern
    private const FOOD = 100;
    private const PAGES = [EX_PULL, EX_PUSH, EX_RUN, FOOD, EX_PULL0, EX_PUSH0, EX_MUSCLE] as Array<Number>;
    private var _page as Number = 0;
    private var _nutrients as Boolean = false; // Essen-Seite: Nährwerte statt Kalorien
    private var _timer as Timer.Timer = new Timer.Timer();
    private var _cloud as Cloud;
    private var _busy as Boolean = false;
    private var _again as Boolean = false;
    private var _ticks as Number = 0;
    private var _notice as String?;
    private var _noticeUntil as Number = 0;
    private var _status as Array<Number> = [0, 0, 0, 0] as Array<Number>;

    function initialize() {
        View.initialize();
        _cloud = new Cloud(method(:onSynced));
    }

    function onShow() as Void {
        _timer.start(method(:onTick), 1000, true);
        sync();
    }

    function onHide() as Void {
        _timer.stop();
        plan();
    }

    function onTick() as Void {
        _ticks++;
        // Beim Verbinden oft nachsehen, sonst jede Minute
        if (_ticks % (linked() ? 60 : 5) == 0) {
            sync();
        }
        WatchUi.requestUpdate();
    }

    // Hintergrundabgleich: alle 5 Minuten, solange etwas offen ist, sonst alle 30.
    private function plan() as Void {
        if (Data.get("key", null) != null) {
            Background.registerForTemporalEvent(new Time.Duration(Data.unsent().size() > 0 ? 300 : 1800));
        }
    }

    function linked() as Boolean {
        return Data.get("linked", false) as Boolean;
    }

    function exercise() as Number {
        return PAGES[_page];
    }

    function turn(by as Number) as Void {
        _page = (_page + by + PAGES.size()) % PAGES.size();
        _nutrients = false;
        if (onFood() && Data.food(Data.sum()) == null) {
            _page += by; // ohne Yazio gibt es die Seite nicht
        }
        WatchUi.requestUpdate();
    }

    function onFood() as Boolean {
        return exercise() == FOOD;
    }

    function toggleNutrients() as Void {
        _nutrients = !_nutrients;
        WatchUi.requestUpdate();
    }

    function sync() as Void {
        if (_busy) {
            _again = true;
            return;
        }
        _busy = true;
        _cloud.run();
    }

    function onSynced(ok as Boolean) as Void {
        _busy = false;
        Sets.prune();
        if (_again) {
            _again = false;
            if (ok) {
                sync();
            }
        }
        WatchUi.requestUpdate();
    }

    function notice(text as String) as Void {
        _notice = text;
        _noticeUntil = System.getTimer() + 4000;
        WatchUi.requestUpdate();
    }

    // Öffnet die Sport-App am Handy mit dem Code dieser Uhr.
    function pair() as Void {
        if (Data.get("key", null) == null) {
            newKey();
        }
        Communications.openWebPage("https://xconner.github.io/sport-app/", {"uhr" => Data.get("key", "")}, null);
        notice("Schau aufs Handy");
        plan();
    }

    function newKey() as Void {
        var abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        var raw = Cryptography.randomBytes(16);
        var key = "";
        for (var i = 0; i < 16; i++) {
            var at = raw[i] & 31;
            key += abc.substring(at, at + 1);
        }
        Data.set("key", key);
        Data.set("linked", false);
    }

    function onUpdate(dc as Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        var w = dc.getWidth();
        var h = dc.getHeight();
        var note = _notice != null && System.getTimer() < _noticeUntil ? _notice : null;
        if (!linked()) {
            drawPairing(dc, w, h, note);
            return;
        }
        var ex = exercise();
        var sum = Data.sum();
        if (onFood()) {
            drawFood(dc, w, h, Data.food(sum));
            return;
        }
        _status = Data.status(ex, sum, Data.ops(), Data.today());
        var open = Data.unsent().size();
        var clock = System.getClockTime();
        var top = open > 0 ? open + " offen" : clock.hour.format("%02d") + ":" + clock.min.format("%02d");
        dc.drawText(w * 34 / 100, h * 12 / 100, Graphics.FONT_XTINY, top, CENTER);
        dc.drawText(w * 34 / 100, h * 26 / 100, Graphics.FONT_TINY, exName(ex), CENTER);
        drawSub(dc, method(:drawRing));
        dc.drawText(w / 2, h * 50 / 100, Graphics.FONT_NUMBER_HOT, Data.amount(ex, _status[0]), CENTER);

        var mid = "heute";
        if (_status[3] > 0) {
            mid = "von " + Data.amount(ex, _status[3]) + (ex == EX_RUN ? " km" : "") + " heute";
        } else if (sum != null && Data.today() > (sum["end"] as Number)) {
            mid = "Challenge vorbei";
        }
        dc.drawText(w / 2, h * 73 / 100, Graphics.FONT_TINY, note != null ? note : mid, CENTER);
        var low = Data.amount(ex, _status[1]) + (_status[2] > 0 ? " / " + Data.num(ex == EX_RUN ? _status[2] / 1000 : _status[2]) : " gesamt");
        dc.drawText(w / 2, h * 88 / 100, Graphics.FONT_XTINY, _cloud.error >= 400 && _cloud.error != 404 ? "Fehler " + _cloud.error : low, CENTER);
    }

    private function drawFood(dc as Dc, w as Number, h as Number, food as Array<Number>?) as Void {
        var fresh = food != null && food[F_DAY] == Data.today();
        _status = fresh ? [food[F_KCAL], 0, 0, food[F_KCAL_GOAL]] as Array<Number> : [0, 0, 0, 0] as Array<Number>;
        // Die Werte sind so alt wie das letzte Öffnen der Sport-App, darum steht die Uhrzeit dabei.
        var at = fresh ? "um " + (food[F_HM] / 100).format("%02d") + ":" + (food[F_HM] % 100).format("%02d") : "heute";
        dc.drawText(w * 34 / 100, h * 12 / 100, Graphics.FONT_XTINY, at, CENTER);
        dc.drawText(w * 34 / 100, h * 26 / 100, Graphics.FONT_TINY, _nutrients ? "Nährwerte" : "Kalorien", CENTER);
        drawSub(dc, method(:drawRing));
        if (!fresh) {
            dc.drawText(w / 2, h * 62 / 100, Graphics.FONT_TINY, "Öffne am Handy\ndie Sport-App", CENTER);
            return;
        }
        if (_nutrients) {
            dc.drawText(w / 2, h * 48 / 100, Graphics.FONT_TINY, "Eiweiß " + food[F_PROTEIN] + " / " + food[F_PROTEIN_GOAL] + " g", CENTER);
            dc.drawText(w / 2, h * 65 / 100, Graphics.FONT_TINY, "Carbs " + food[F_CARB] + " / " + food[F_CARB_GOAL] + " g", CENTER);
            dc.drawText(w / 2, h * 82 / 100, Graphics.FONT_TINY, "Fett " + food[F_FAT] + " / " + food[F_FAT_GOAL] + " g", CENTER);
            return;
        }
        var left = food[F_KCAL_GOAL] - food[F_KCAL];
        dc.drawText(w / 2, h * 50 / 100, Graphics.FONT_NUMBER_HOT, Data.num(food[F_KCAL]), CENTER);
        dc.drawText(w / 2, h * 73 / 100, Graphics.FONT_TINY, left >= 0 ? "noch " + Data.num(left) : Data.num(-left) + " drüber", CENTER);
        dc.drawText(w / 2, h * 88 / 100, Graphics.FONT_XTINY, "Eiweiß " + food[F_PROTEIN] + " g", CENTER);
    }

    // Ring = Anteil am Tagessoll, innen das Zusatzgewicht.
    function drawRing(dc as Dc, x as Number, y as Number, r as Number) as Void {
        var ex = exercise();
        var tag = exTag(ex, Data.sum());
        if (ex == FOOD) {
            tag = "kcal";
        } else if (ex == EX_RUN) {
            tag = "km";
        }
        dc.drawText(x, y, Graphics.FONT_XTINY, tag, CENTER);
        if (_status[3] <= 0) {
            return;
        }
        dc.drawCircle(x, y, r - 3);
        var deg = _status[0] >= _status[3] ? 360 : _status[0] * 360 / _status[3];
        dc.setPenWidth(5);
        if (deg >= 360) {
            dc.drawCircle(x, y, r - 4);
        } else if (deg > 0) {
            dc.drawArc(x, y, r - 4, Graphics.ARC_CLOCKWISE, 90, (450 - deg) % 360);
        }
        dc.setPenWidth(1);
    }

    private function drawPairing(dc as Dc, w as Number, h as Number, note as String?) as Void {
        var key = Data.get("key", null) as String?;
        dc.drawText(w * 34 / 100, h * 20 / 100, Graphics.FONT_TINY, "Challenge", CENTER);
        if (key == null) {
            dc.drawText(w / 2, h * 57 / 100, Graphics.FONT_TINY, "Mit der Sport-App\nverbinden", CENTER);
        } else {
            dc.drawText(w / 2, h * 50 / 100, Graphics.FONT_SMALL, key.substring(0, 4) + " " + key.substring(4, 8), CENTER);
            dc.drawText(w / 2, h * 66 / 100, Graphics.FONT_SMALL, key.substring(8, 12) + " " + key.substring(12, 16), CENTER);
        }
        var low = note != null ? note : (key == null ? "START drücken" : "START: am Handy");
        dc.drawText(w / 2, h * 85 / 100, Graphics.FONT_XTINY, low, CENTER);
    }
}

class MainDelegate extends WatchUi.BehaviorDelegate {
    private var _view as MainView;

    function initialize(view as MainView) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    function onSelect() as Boolean {
        if (!_view.linked()) {
            _view.pair();
        } else if (_view.onFood()) {
            _view.toggleNutrients();
        } else if (_view.exercise() == EX_RUN) {
            _view.notice("kommt von Garmin");
        } else {
            var add = new AddView(_view.exercise());
            WatchUi.pushView(add, new AddDelegate(add, _view), WatchUi.SLIDE_IMMEDIATE);
        }
        return true;
    }

    function onNextPage() as Boolean {
        _view.turn(1);
        return true;
    }

    function onPreviousPage() as Boolean {
        _view.turn(-1);
        return true;
    }

    function onMenu() as Boolean {
        var menu = new WatchUi.Menu2({:title => "Menü"});
        var last = Sets.last();
        if (last != null) {
            menu.addItem(new WatchUi.MenuItem("Satz löschen", last[OP_N] + " " + exName(last[OP_EX] as Number), :undo, {}));
        }
        menu.addItem(new WatchUi.MenuItem("Abgleichen", Data.unsent().size() + " offen", :sync, {}));
        menu.addItem(new WatchUi.MenuItem("Neu verbinden", "mit der Sport-App", :pair, {}));
        WatchUi.pushView(menu, new MainMenuDelegate(_view), WatchUi.SLIDE_IMMEDIATE);
        return true;
    }
}

class MainMenuDelegate extends WatchUi.Menu2InputDelegate {
    private var _view as MainView;

    function initialize(view as MainView) {
        Menu2InputDelegate.initialize();
        _view = view;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        WatchUi.popView(WatchUi.SLIDE_IMMEDIATE); // onShow der Hauptansicht gleicht danach ab
        if (item.getId() == :undo) {
            _view.notice(Sets.undo() ? "Satz gelöscht" : "Nichts zu löschen");
        } else if (item.getId() == :pair) {
            _view.pair();
        }
    }
}
