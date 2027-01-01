import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;

// Spricht direkt mit Firestore (REST). Die Uhr hat kein Konto: Ihr zufälliger Code ist der Zugang und
// erlaubt laut firestore.rules nur, den Stand zu lesen und eigene Sätze anzulegen oder zu ändern.
(:background)
class Cloud {
    private const ROOT = "projects/sport-app-25389/databases/(default)/documents";
    private const BATCH = 5;
    private var _done as Method(ok as Boolean) as Void;
    private var _sending as Number = 0;
    var error as Number = 0; // letzter HTTP- oder Garmin-Fehler, 0 = keiner

    function initialize(done as Method(ok as Boolean) as Void) {
        _done = done;
    }

    // Erst offene Sätze senden, dann den Stand holen.
    function run() as Void {
        error = 0;
        if (Data.get("key", null) == null || !System.getDeviceSettings().phoneConnected) {
            _done.invoke(false);
            return;
        }
        next();
    }

    private function next() as Void {
        var batch = Data.get("linked", false) ? nextBatch(Data.unsent()) : [] as Array;
        if (batch.size() == 0) {
            Communications.makeWebRequest(url("/watch/" + Data.get("key", "")), null, {
                :method => Communications.HTTP_REQUEST_METHOD_GET,
                :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
            }, method(:onSum));
            return;
        }
        _sending = (batch[batch.size() - 1] as Array)[OP_SEQ] as Number;
        Communications.makeWebRequest(url(":commit"), body(batch, Data.get("key", "") as String), {
            :method => Communications.HTTP_REQUEST_METHOD_POST,
            :headers => {"Content-Type" => Communications.REQUEST_CONTENT_TYPE_JSON},
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        }, method(:onSent));
    }

    private function url(path as String) as String {
        return "https://firestore.googleapis.com/v1/" + ROOT + path;
    }

    // Höchstens BATCH Vorgänge und jeden Satz nur einmal pro Anfrage.
    function nextBatch(open as Array) as Array {
        var out = [] as Array;
        for (var i = 0; i < open.size() && i < BATCH; i++) {
            for (var j = 0; j < out.size(); j++) {
                if ((out[j] as Array)[OP_REF] == (open[i] as Array)[OP_REF]) {
                    return out;
                }
            }
            out.add(open[i]);
        }
        return out;
    }

    function body(batch as Array, key as String) as Dictionary {
        var writes = [] as Array;
        for (var i = 0; i < batch.size(); i++) {
            writes.add({"update" => entry(batch[i] as Array, key)});
        }
        return {"writes" => writes};
    }

    // Gleiches Format wie ein Eintrag der Sport-App. Mehrfaches Senden überschreibt nur denselben Eintrag.
    private function entry(op as Array, key as String) as Dictionary {
        var id = "uhr-" + key.substring(0, 6) + "-" + op[OP_REF];
        var day = op[OP_DAY] as Number;
        var hm = op[OP_HM] as Number;
        var f = {
            "id" => {"stringValue" => id},
            "date" => {"stringValue" => (day / 10000) + "-" + (day / 100 % 100).format("%02d") + "-" + (day % 100).format("%02d")},
            "time" => {"stringValue" => (hm / 100).format("%02d") + ":" + (hm % 100).format("%02d")},
            "pullups" => int(0), "pushups" => int(0), "km" => int(0),
            "note" => {"stringValue" => "Uhr"},
            "updatedAt" => int((op[OP_TS] as Number).toLong() * 1000l + (op[OP_SEQ] as Number) % 1000),
            "deleted" => {"booleanValue" => op[OP_DEL]},
            "watch" => {"stringValue" => key},
            "wseq" => int(op[OP_SEQ])
        } as Dictionary;
        f[(["pullups", "pushups", "pullups0", "pushups0", "muscleups"] as Array<String>)[op[OP_EX] as Number]] = int(op[OP_N]);
        return {"name" => ROOT + "/users/" + Data.get("uid", "") + "/entries/" + id, "fields" => f};
    }

    private function int(n) as Dictionary {
        return {"integerValue" => n.toString()};
    }

    function onSent(code as Number, data as Dictionary or String or Null) as Void {
        if (code != 200) {
            finish(code);
            return;
        }
        Data.ack(_sending);
        next();
    }

    function onSum(code as Number, data as Dictionary or String or Null) as Void {
        // 404 kommt auch, wenn das Handy kein Internet hat. Darum bleibt eine verbundene Uhr verbunden,
        // sonst ließe sich unterwegs nichts eintragen.
        var sum = code == 200 && data instanceof Dictionary ? parse(data["fields"] as Dictionary?) : null;
        if (sum == null) {
            finish(code == 200 ? -1 : code);
            return;
        }
        var first = !Data.get("linked", false);
        Data.set("sum", sum);
        Data.set("linked", true);
        if (first && Data.unsent().size() > 0) {
            next(); // vor dem Verbinden eingetragene Sätze
            return;
        }
        finish(0);
    }

    private function finish(code as Number) as Void {
        error = code;
        _done.invoke(code == 0);
    }

    function parse(f as Dictionary?) as Dictionary? {
        if (f == null || f["uid"] == null || f["t"] == null) {
            return null;
        }
        Data.set("uid", text(f, "uid"));
        return {
            "seq" => text(f, "seq").toNumber(), "day" => text(f, "day").toNumber(),
            "start" => text(f, "start").toNumber(), "end" => text(f, "end").toNumber(),
            "kg" => text(f, "kg"),
            "g" => list(text(f, "g"), EX_COUNT), "t" => list(text(f, "t"), EX_COUNT), "d" => list(text(f, "d"), EX_COUNT),
            "f" => f["food"] == null ? null : list(text(f, "food"), F_COUNT)
        };
    }

    private function text(f as Dictionary, name as String) as String {
        var v = f[name] as Dictionary?;
        return v == null ? "0" : v.values()[0].toString();
    }

    // "1,2,3" -> [1, 2, 3, 0, ...]
    private function list(s as String, size as Number) as Array<Number> {
        var out = new Array<Number>[size];
        for (var i = 0; i < size; i++) {
            var at = s.find(",");
            var n = (at == null ? s : s.substring(0, at) as String).toNumber();
            out[i] = n == null ? 0 : n;
            s = at == null ? "" : s.substring(at + 1, s.length()) as String;
        }
        return out;
    }
}
