#!/usr/bin/env python3
"""Check that a tool loses nothing when it saves an IFCX file (docs/ifcx.md).

    python scripts/check_ifcx_lossless.py before.ifcx after.ifcx
    python scripts/check_ifcx_lossless.py opened.ifcx meanwhile.ifcx after.ifcx

`before` is the file the tool opened, `after` the file it saved without a change by the user. Everything in `before` has
to be in `after`, with the same value and every digit of a number. What the tool adds is fine. Layout and the order of
keys do not count, and only the time in the header may differ.

With three files someone else saved `meanwhile` after the tool had opened `opened`. Then all they changed has to be in
`after`: what they added or changed is there, and what they took away is not. What the user of the tool changed may
differ, and so may the author in the header.

Uses nothing outside the standard library, so any tool
can copy it. `--self-test` checks the check.
"""
import json
import sys
from decimal import Decimal

SECTIONS = ("children", "inherits", "attributes")


def load(path):
    with open(path, encoding="utf-8-sig") as file:
        return parse(file.read())


def parse(text):
    return json.loads(text, parse_float=Decimal, parse_constant=Decimal)


def same(a, b):
    """Equal, where true is not 1 as it is in Python."""
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(map(same, a, b))
    return isinstance(a, bool) == isinstance(b, bool) and a == b


def compose(nodes):
    """The nodes by path. IFCX puts nodes with the same path together: the last value of a key counts."""
    out = {}
    for node in nodes:
        into = out.setdefault(node.get("path"), {})
        for key, value in node.items():
            if key in SECTIONS and isinstance(value, dict):
                into.setdefault(key, {}).update(value)
            else:
                into[key] = value
    return out


def missing(before, after, place=""):
    """The places in `before` that are not in `after`, or have another value there."""
    if isinstance(before, dict) and isinstance(after, dict):
        return [lost for key, value in before.items() for lost in (missing(value, after[key], f"{place}/{key}") if key in after else [f"{place}/{key}: gone"])]
    return [] if same(before, after) else [f"{place}: {short(before)} became {short(after)}"]


def short(value):
    text = json.dumps(value, ensure_ascii=False, default=str)
    return text if len(text) < 80 else text[:77] + "..."


def lost(before, after):
    rest = lambda file, *keys: {k: v for k, v in file.items() if k not in keys}
    out = missing(rest(before, "data", "imports", "header"), rest(after, "data", "imports", "header"))
    out += missing(rest(before.get("header", {}), "timestamp"), after.get("header", {}), "/header")
    left = list(after.get("imports", []))
    for item in before.get("imports", []):
        found = next((i for i, other in enumerate(left) if same(item, other)), None)
        if found is None:
            out.append(f"/imports: {short(item)} gone")
        else:
            left.pop(found)
    return out + missing(compose(before.get("data", [])), compose(after.get("data", [])), "/data")


def overwritten(opened, meanwhile, after):
    """What someone else changed between open and save, and is not in the file any more."""
    at = lambda found: {line.split(": ")[0] for line in found}
    under = lambda place, places: any(place == p or place.startswith(p + "/") for p in places)
    changed = at(lost(meanwhile, opened)) - {"/header/author"}
    out = [line for line in lost(meanwhile, after) if under(line.split(": ")[0], changed)]
    gone = lambda before, now: {line for line in lost(before, now) if line.endswith((": gone", " gone"))}
    back = gone(opened, meanwhile) - gone(opened, after)
    return out + [f"{line.removesuffix(' gone').removesuffix(':')}: came back" for line in sorted(back)]


def self_test():
    before = '{"header":{"id":"a","timestamp":"1","x":1},"imports":[{"uri":"a"}],"schemas":{"s":{}},"acme":1,"data":[{"path":"w","attributes":{"n":9007199254740993,"f":0.12345678901234567890,"l":[1,2],"b":true}},{"path":"w","attributes":{"m":null}}]}'
    fine = [
        before,
        before.replace('"timestamp":"1"', '"timestamp":"2"'),
        before.replace('"m":null', '"m":null,"new":1').replace('[{"uri":"a"}]', '[{"uri":"b"},{"uri":"a"}]'),
        before.replace('}},{"path":"w","attributes":{"m":null', ',"m":null'),
    ]
    wrong = [
        (",\"x\":1", ""), ('{"uri":"a"}', ""), ('"s":{}', ""), ('"acme":1,', ""), ("9007199254740993", "9007199254740992"),
        ("0.12345678901234567890", "0.12345678901234568"), ("[1,2]", "[2,1]"), ("true", "1"), ('"m":null', ""), ('"path":"w"', '"path":"v"'),
    ]
    for text in fine:
        assert lost(parse(before), parse(text)) == [], text
    for old, new in wrong:
        assert old in before and lost(parse(before), parse(before.replace(old, new))), old
    meanwhile = before.replace('"x":1', '"x":2').replace("[1,2]", "[1,2,3]").replace('"acme":1,', "").replace('{"uri":"a"}', '{"uri":"a"},{"uri":"b"}')
    ours = lambda text: parse(text.replace('"m":null', '"m":"ours"'))
    assert overwritten(parse(before), parse(meanwhile), ours(meanwhile)) == []
    kinds = [('"x":2', '"x":1'), ("[1,2,3]", "[1,2]"), ('"schemas"', '"acme":1,"schemas"'), (',{"uri":"b"}', "")]
    for old, new in kinds:
        assert old in meanwhile and len(overwritten(parse(before), parse(meanwhile), ours(meanwhile.replace(old, new)))) == 1, old
    print(f"self-test: {len(kinds)} ways to write over the work of someone else recognised")
    print(f"self-test: {len(fine)} files without loss and {len(wrong)} with loss recognised")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif len(sys.argv) in (3, 4):
        found = (lost if len(sys.argv) == 3 else overwritten)(*map(load, sys.argv[1:]))
        print("\n".join(found[:50]) or "nothing lost")
        sys.exit(1 if found else 0)
    else:
        sys.exit(__doc__)
