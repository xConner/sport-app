import Toybox.Application;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;

// Ein Vorgang auf der Uhr (Satz oder dessen Löschung) als Array, damit wenig Speicher nötig ist.
(:background, :glance)
enum {
    OP_SEQ, // laufende Nummer, steigt mit jedem Vorgang
    OP_REF, // Nummer des Satzes, den der Vorgang betrifft (bei neuen Sätzen = OP_SEQ)
    OP_EX,
    OP_N,
    OP_DAY, // JJJJMMTT
    OP_HM,  // HHMM
    OP_TS,  // Unix-Sekunden
    OP_DEL
}

(:background, :glance)
enum {
    EX_PULL,
    EX_PUSH,
    EX_PULL0,
    EX_PUSH0,
    EX_MUSCLE,
    EX_RUN, // in Metern, kommt nur aus der Sport-App
    EX_COUNT
}

// Essen von heute aus Yazio, sum["f"]: kommt fertig aus der Sport-App, null = Yazio ist dort nicht verbunden.
(:background, :glance)
enum {
    F_DAY,
    F_HM, // Uhrzeit des Standes
    F_KCAL,
    F_KCAL_GOAL,
    F_PROTEIN,
    F_PROTEIN_GOAL,
    F_CARB,
    F_CARB_GOAL,
    F_FAT,
    F_FAT_GOAL,
    F_COUNT
}

// Gespeichert werden:
//   key    Code dieser Uhr, linked = die Sport-App kennt ihn
//   ops    Vorgänge, die noch nicht gesendet oder noch nicht im Stand der Sport-App enthalten sind
//   acked  höchste Nummer, die sicher in der Cloud liegt
//   sum    letzter Stand aus der Sport-App; sum["seq"] = höchste Nummer, die darin mitgezählt ist
// Der Hintergrunddienst ändert nur acked, sum und linked, nie ops.
(:background, :glance)
module Data {
    const MAX_OPS = 150;

    function get(key as String, fallback) {
        var v = Application.Storage.getValue(key);
        return v == null ? fallback : v;
    }

    function set(key as String, value) as Void {
        Application.Storage.setValue(key, value);
    }

    function ops() as Array {
        return get("ops", []) as Array;
    }

    function acked() as Number {
        return get("acked", 0) as Number;
    }

    function sum() as Dictionary? {
        return Application.Storage.getValue("sum") as Dictionary?;
    }

    function food(sum as Dictionary?) as Array<Number>? {
        return sum == null ? null : sum["f"] as Array<Number>?;
    }

    function today() as Number {
        var d = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        return (d.year as Number) * 10000 + (d.month as Number) * 100 + (d.day as Number);
    }

    // b - a in Tagen
    function dayDiff(a as Number, b as Number) as Number {
        return (noon(b) - noon(a)) / 86400;
    }

    function noon(day as Number) as Number {
        return Gregorian.moment({:year => day / 10000, :month => day / 100 % 100, :day => day % 100, :hour => 12}).value();
    }

    function unsent() as Array {
        var out = [] as Array;
        var all = ops();
        var done = acked();
        for (var i = 0; i < all.size(); i++) {
            if ((all[i] as Array)[OP_SEQ] > done) {
                out.add(all[i]);
            }
        }
        return out;
    }

    function ack(seq as Number) as Void {
        if (seq > acked()) {
            set("acked", seq);
        }
    }

    // Stand einer Übung: [heute, gesamt, Ziel, Tagessoll]. Tagessoll 0 = kein Ziel oder Challenge vorbei.
    function status(ex as Number, sum as Dictionary?, all as Array, day as Number) as Array<Number> {
        var total = 0;
        var now = 0;
        var goal = 0;
        var seen = 0;
        var start = 0;
        var end = 99999999;
        if (sum != null) {
            total = (sum["t"] as Array<Number>)[ex];
            goal = (sum["g"] as Array<Number>)[ex];
            now = sum["day"] == day ? (sum["d"] as Array<Number>)[ex] : 0;
            seen = sum["seq"] as Number;
            start = sum["start"] as Number;
            end = sum["end"] as Number;
        }
        for (var i = 0; i < all.size(); i++) {
            var op = all[i] as Array;
            if (op[OP_EX] != ex || (op[OP_SEQ] as Number) <= seen) {
                continue;
            }
            var n = op[OP_DEL] ? -(op[OP_N] as Number) : op[OP_N] as Number;
            if (op[OP_DAY] == day) {
                now += n;
            }
            if ((op[OP_DAY] as Number) >= start && (op[OP_DAY] as Number) <= end) {
                total += n;
            }
        }
        var need = 0;
        if (goal > 0 && day >= start && day <= end) {
            var left = dayDiff(day, end) + 1;
            var missing = goal - (total - now);
            need = missing > 0 ? (missing + left - 1) / left : 0;
        }
        return [now, total, goal, need] as Array<Number>;
    }

    // 15000 -> 15.000
    function num(n as Number) as String {
        if (n < 0) {
            return "-" + num(-n);
        }
        return n < 1000 ? n.toString() : num(n / 1000) + "." + (n % 1000).format("%03d");
    }

    // Meter -> km mit einer Nachkommastelle
    function km(m as Number) as String {
        return num(m / 1000) + "," + (m % 1000 / 100);
    }

    function amount(ex as Number, n as Number) as String {
        return ex == EX_RUN ? km(n) : num(n);
    }
}

// Alles, was nur die geöffnete App braucht.
module Sets {
    function add(ex as Number, n as Number) as Void {
        var now = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        var seq = nextSeq();
        var op = [seq, seq, ex, n, Data.today(), now.hour * 100 + now.min, Time.now().value(), false] as Array;
        Data.set("n" + ex, n);
        Data.set("last", op);
        append(op);
    }

    // Der letzte Satz dieser Uhr, solange er nicht schon gelöscht wurde.
    function last() as Array? {
        return Application.Storage.getValue("last") as Array?;
    }

    function undo() as Boolean {
        var op = last();
        if (op == null) {
            return false;
        }
        append([nextSeq(), op[OP_REF], op[OP_EX], op[OP_N], op[OP_DAY], op[OP_HM], Time.now().value(), true] as Array);
        Application.Storage.deleteValue("last");
        return true;
    }

    function nextSeq() as Number {
        var seq = (Data.get("seq", 0) as Number) + 1;
        Data.set("seq", seq);
        return seq;
    }

    function append(op as Array) as Void {
        var all = Data.ops();
        all.add(op);
        Data.set("ops", all);
        prune();
    }

    // Entfernt, was gesendet und im Stand der Sport-App enthalten ist. Ungesendetes bleibt immer.
    function prune() as Void {
        var all = Data.ops();
        var done = Data.acked();
        var sum = Data.sum();
        var seen = sum == null ? 0 : sum["seq"] as Number;
        var keep = [] as Array;
        var drop = all.size() - Data.MAX_OPS;
        for (var i = 0; i < all.size(); i++) {
            var seq = (all[i] as Array)[OP_SEQ] as Number;
            if (seq > done || (seq > seen && i >= drop)) {
                keep.add(all[i]);
            }
        }
        if (keep.size() != all.size()) {
            Data.set("ops", keep);
        }
    }

    function suggestion(ex as Number) as Number {
        return Data.get("n" + ex, ([10, 20, 10, 20, 4] as Array<Number>)[ex]) as Number;
    }
}
