import json
import os
import subprocess
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def run(js):
    code = f'import * as p from "{HERE}/web/pure.js"; const out = await (async () => {{ {js} }})(); console.log(JSON.stringify(out));'
    got = subprocess.run(["node", "--input-type=module", "-e", code], capture_output=True, text=True, check=True)
    return json.loads(got.stdout)


CATALOG = {
    "maps@shop": {"kind": "plugin", "description": "Maps", "risk": []},
    "core:hub-base": {"kind": "plugin", "description": "Base", "risk": []},
    "tiles": {"kind": "mcp", "description": "Tiles server", "risk": ["code"]},
    "notes": {"kind": "mcp", "description": "Notes", "risk": []},
    "draw@shop": {"kind": "plugin", "description": "Draw", "risk": ["code"]},
}
KIT = {
    "kit": {"skills": [{"name": "hub-base:hub", "plugin": "hub-base"}, {"name": "maps:route", "plugin": "maps"}],
            "mcp": [{"name": "tiles"}, {"name": "plugin:maps:geo"}]},
    "used": {"own": {"skill:maps:route": {"tool": 2, "command": 1, "file": 0, "last": 100},
                     "mcp:plugin:maps:geo/find": {"tool": 3, "command": 0, "file": 0, "last": 300},
                     "mcp:tiles/get": {"tool": 0, "command": 0, "file": 0, "last": 50},
                     "skill:hub-base:hub": {"tool": 1, "command": 0, "file": 0, "last": 10}}},
}


class Model(unittest.TestCase):
    def model(self, tools, kit=KIT):
        return run(f"return p.model({json.dumps(tools)}, {json.dumps(CATALOG)}, {json.dumps(kit)})")

    def test_granted_split_by_kind_and_counted_with_the_plugins_own_mcp(self):
        m = self.model(["maps@shop", "tiles"])
        self.assertEqual([(r["id"], r["count"], r["last"]) for r in m["skills"]], [("maps@shop", 6, 300)])
        self.assertEqual([(r["id"], r["count"]) for r in m["mcp"]], [("tiles", 0)])
        self.assertEqual(m["used"], 1)

    def test_calls_by_the_sessions_executors_count_too(self):
        kit = {**KIT, "used": {**KIT["used"], "executors": {
            "skill:maps:route": {"tool": 4, "command": 0, "file": 0, "last": 900},
            "mcp:tiles/get": {"tool": 2, "command": 0, "file": 0, "last": 800}}}}
        m = self.model(["maps@shop", "tiles"], kit)
        self.assertEqual([(r["id"], r["count"], r["ex"], r["last"]) for r in m["skills"]], [("maps@shop", 10, 4, 900)])
        self.assertEqual([(r["id"], r["count"], r["ex"]) for r in m["mcp"]], [("tiles", 2, 2)])
        self.assertEqual(m["used"], 2)

    def test_loaded_but_not_granted_is_everyones_and_the_rest_can_be_added(self):
        m = self.model(["maps@shop"])
        self.assertEqual([r["id"] for r in m["base"]], ["core:hub-base", "tiles"])
        self.assertEqual([(r["id"], r["risky"]) for r in m["add"]], [("draw@shop", True), ("notes", False)])

    def test_without_the_kit_yet_nothing_is_everyones(self):
        m = self.model(["maps@shop"], None)
        self.assertEqual(m["base"], [])
        self.assertEqual(len(m["add"]), 4)

    def test_times_and_search(self):
        self.assertEqual(run('return [1, 2, 5, 11, 22].map(p.timesRu)'), ["1 раз", "2 раза", "5 раз", "11 раз", "22 раза"])
        row = {"id": "draw@shop", "about": "Vector shapes"}
        self.assertEqual(run(f'const r = {json.dumps(row)}; return [p.match(r, ""), p.match(r, "VECTOR"), p.match(r, "maps")]'),
                         [True, True, False])


class NoMessages(unittest.TestCase):
    def test_the_panel_never_writes_to_a_session_in_the_owners_name(self):
        js = open(os.path.join(HERE, "web", "main.js"), encoding="utf-8").read()
        self.assertNotIn("hub.send", js)
        self.assertNotIn("/api/send", js)
        self.assertIn("hub tools revoke ${sess.name} ${row.id}", js)


if __name__ == "__main__":
    unittest.main()
