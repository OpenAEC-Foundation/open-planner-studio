import importlib.util
import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch


root = Path(__file__).resolve().parents[2]
script = root / "scripts/measure-bisect-804.py"
spec = importlib.util.spec_from_file_location("bisect804", script)
bisect = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bisect)


class Tabeltest(unittest.TestCase):
    def meting(self, change, changed_label="kandidaat"):
        def measure(head, label, build, cache, size, rep):
            phases = {
                "open": {"ok": True, "ms": 40}, "save": {"ok": True, "ms": 10},
                "scroll": {"ok": True, "steps": 30, "noPaint": 0, "frameMedianMs": 20},
                "zoom": {"ok": True, "steps": 16, "noPaint": 0, "frameMedianMs": 20},
            }
            if label == changed_label:
                change(phases, rep)
            return {"label": label, "size": size, "repeat": rep, "exit": 0,
                    "result": {"results": [{"runs": [{"phases": phases}]}]}}

        with tempfile.TemporaryDirectory() as work:
            args = [str(script), str(root), work, work, f"basis={root}", f"kandidaat={root}"]
            with patch.object(bisect, "measure", measure), patch.object(sys, "argv", args), redirect_stdout(io.StringIO()):
                code = bisect.main()
            return code, (Path(work) / "tabel.md").read_text()

    def rij(self, table, step):
        section = table.split("## " + step + "\n", 1)[1].split("\n## ", 1)[0]
        return next(line for line in section.splitlines() if line.startswith("| kandidaat | 1000 |"))

    def test_gemiste_tekeningen(self):
        def missed(phases, rep):
            phases["scroll"].update(steps=1, noPaint=29, frameMedianMs=5)
        code, table = self.meting(missed)
        row = self.rij(table, "Scrollen")
        self.assertNotIn("0.250", row)
        self.assertIn("0/3", row)
        self.assertIn("29, 29, 29", row)
        self.assertEqual(code, 1)

    def test_volledige_tekeningen(self):
        def complete(phases, rep):
            phases["scroll"]["frameMedianMs"] = 5
        code, table = self.meting(complete)
        row = self.rij(table, "Scrollen")
        self.assertIn("3/3", row)
        self.assertIn("0.250", row)
        self.assertEqual(code, 0)

    def test_onvolledige_basis_geeft_geen_verhouding(self):
        def missed(phases, rep):
            phases["scroll"].update(steps=1, noPaint=29)
        code, table = self.meting(missed, "basis")
        row = self.rij(table, "Scrollen")
        self.assertIn("3/3", row)
        self.assertEqual(row.split("|")[-3].strip(), "—")
        self.assertEqual(code, 1)

    def test_ontbrekende_meting(self):
        for step in ("open", "scroll", "zoom", "save"):
            with self.subTest(step=step):
                def missing(phases, rep):
                    if rep == 2:
                        del phases[step]
                code, table = self.meting(missing)
                self.assertIn("2/3", self.rij(table, bisect.STEPS[step]))
                self.assertEqual(code, 1)

    def test_onvolledige_telling_zonder_gemelde_misser(self):
        def incomplete(phases, rep):
            if rep == 1:
                phases["zoom"]["steps"] = 1
        code, table = self.meting(incomplete)
        self.assertIn("2/3", self.rij(table, "Zoomen"))
        self.assertEqual(code, 1)


if __name__ == "__main__":
    unittest.main()
