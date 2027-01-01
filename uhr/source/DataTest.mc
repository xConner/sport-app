import Toybox.Application;
import Toybox.Lang;
import Toybox.Test;

(:debug)
function testSum(seq as Number) as Dictionary {
    return {"seq" => seq, "day" => 20270111, "start" => 20270101, "end" => 20270131, "kg" => "10",
        "g" => [4500, 15000, 0, 0, 0, 300000], "t" => [1000, 2000, 0, 0, 0, 50500], "d" => [100, 0, 0, 0, 0, 3200]};
}

(:debug)
function testOp(seq as Number, ref as Number, n as Number, day as Number, del as Boolean) as Array {
    return [seq, ref, EX_PULL, n, day, 905, 1798800000, del] as Array;
}

// Fehlend ab heute früh: 4500 - 900 = 3600 auf 21 Tage = 171,4 -> 172
(:test)
function targetLikeSportApp(logger as Test.Logger) as Boolean {
    var s = Data.status(EX_PULL, testSum(0), [], 20270111);
    return s[0] == 100 && s[1] == 1000 && s[3] == 172;
}

(:test)
function countsOnlyUnseenSets(logger as Test.Logger) as Boolean {
    var ops = [testOp(4, 4, 10, 20270111, false), testOp(5, 5, 12, 20270111, false)] as Array;
    var s = Data.status(EX_PULL, testSum(4), ops, 20270111);
    return s[0] == 112 && s[1] == 1012 && s[3] == 172;
}

(:test)
function undoCancelsSet(logger as Test.Logger) as Boolean {
    var ops = [testOp(5, 5, 12, 20270111, false), testOp(6, 5, 12, 20270111, true)] as Array;
    var both = Data.status(EX_PULL, testSum(4), ops, 20270111);
    var seen = Data.status(EX_PULL, testSum(5), ops, 20270111); // Satz steckt schon im Stand
    return both[0] == 100 && seen[0] == 88;
}

(:test)
function newDayStartsAtZero(logger as Test.Logger) as Boolean {
    var s = Data.status(EX_PULL, testSum(0), [testOp(1, 1, 10, 20270111, false)] as Array, 20270112);
    return s[0] == 0 && s[1] == 1010 && s[3] == 175;
}

(:test)
function afterEndNoTarget(logger as Test.Logger) as Boolean {
    var s = Data.status(EX_PULL, testSum(0), [testOp(1, 1, 10, 20270201, false)] as Array, 20270201);
    return s[0] == 10 && s[1] == 1000 && s[3] == 0;
}

(:test)
function numbers(logger as Test.Logger) as Boolean {
    return Data.num(15000).equals("15.000") && Data.num(7).equals("7") && Data.km(50500).equals("50,5")
        && Data.dayDiff(20270131, 20270301) == 29;
}

(:test)
function unsentSurvivesPrune(logger as Test.Logger) as Boolean {
    Application.Storage.clearValues();
    Sets.add(EX_PULL, 10);
    Sets.add(EX_PUSH, 25);
    Data.ack(1);
    Data.set("sum", testSum(1));
    Sets.prune();
    var ok = Data.ops().size() == 1 && Data.unsent().size() == 1 && Sets.suggestion(EX_PUSH) == 25;
    Sets.undo();
    ok = ok && Data.ops().size() == 2 && Sets.last() == null && !Sets.undo();
    Application.Storage.clearValues();
    return ok;
}

(:debug)
class TestCloud extends Cloud {
    function initialize() {
        Cloud.initialize(method(:done));
    }

    function done(ok as Boolean) as Void {
    }
}

(:test)
function batchSplitsSameSet(logger as Test.Logger) as Boolean {
    var c = new TestCloud();
    var two = [testOp(1, 1, 5, 20270111, false), testOp(2, 1, 5, 20270111, true)] as Array;
    var many = [] as Array;
    for (var i = 1; i < 9; i++) {
        many.add(testOp(i, i, 5, 20270111, false));
    }
    return c.nextBatch(two).size() == 1 && c.nextBatch(many).size() == 5;
}

(:test)
function requestBody(logger as Test.Logger) as Boolean {
    Data.set("uid", "me");
    var b = new TestCloud().body([testOp(1003, 1003, 12, 20270105, false)] as Array, "ABCDEFGH23456789");
    logger.debug("BODY " + b);
    var u = (((b["writes"] as Array)[0] as Dictionary)["update"]) as Dictionary;
    var f = u["fields"] as Dictionary;
    return (u["name"] as String).equals("projects/sport-app-25389/databases/(default)/documents/users/me/entries/uhr-ABCDEF-1003")
        && (f["date"] as Dictionary)["stringValue"].equals("2027-01-05") && (f["time"] as Dictionary)["stringValue"].equals("09:05")
        && (f["pullups"] as Dictionary)["integerValue"].equals("12") && (f["updatedAt"] as Dictionary)["integerValue"].equals("1798800000003");
}

(:test)
function parsesSum(logger as Test.Logger) as Boolean {
    var s = new TestCloud().parse({"uid" => {"stringValue" => "me"}, "seq" => {"integerValue" => "7"}, "day" => {"integerValue" => "20270111"},
        "start" => {"integerValue" => "20270101"}, "end" => {"integerValue" => "20270131"}, "kg" => {"stringValue" => "10"},
        "g" => {"stringValue" => "4500,15000,0,0,0,300000"}, "t" => {"stringValue" => "1,2,3,4,5,6"}, "d" => {"stringValue" => "0,0,0,0,0,3200"}});
    return s != null && s["seq"] == 7 && (s["g"] as Array)[5] == 300000 && (s["t"] as Array)[0] == 1 && (s["d"] as Array)[5] == 3200;
}

// Handy ohne Internet: Die Uhr muss benutzbar bleiben und nichts verlieren.
(:test)
function staysLinkedWithoutInternet(logger as Test.Logger) as Boolean {
    Application.Storage.clearValues();
    Data.set("linked", true);
    Sets.add(EX_PULL, 5);
    var c = new TestCloud();
    c.onSum(404, null);
    c.onSent(404, null);
    var ok = Data.get("linked", false) && Data.unsent().size() == 1 && c.error == 404;
    Application.Storage.clearValues();
    return ok;
}

(:test)
function parsesFood(logger as Test.Logger) as Boolean {
    var f = {"uid" => {"stringValue" => "me"}, "t" => {"stringValue" => "1,2,3,4,5,6"}} as Dictionary;
    var none = Data.food(new TestCloud().parse(f));
    f["food"] = {"stringValue" => "20270111,1405,1850,2900,90,150,210,350,55,80"};
    var food = Data.food(new TestCloud().parse(f));
    return none == null && food != null && food[F_HM] == 1405 && food[F_KCAL_GOAL] == 2900 && food[F_FAT_GOAL] == 80;
}
