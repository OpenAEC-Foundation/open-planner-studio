import hashlib
import json
import re
from pathlib import Path

fixtures = Path("fixtures")
model = fixtures / "planned.ifc"
original = model.read_bytes()
legacy, count = re.subn(rb"/\*OPS-PLANNING-PROOF [^\r\n]*\*/\r?\n(?=END-ISO-10303-21;)", b"", original)
assert count == 1
manifest_path = fixtures / "manifest.json"
manifest = json.loads(manifest_path.read_text())
assert len(original) == manifest["model"]["bytes"]
ordinary_size = (fixtures / "ordinary.ifc").stat().st_size
assert abs(ordinary_size / len(legacy) - 1) <= 0.005
manifest["legacyInput"] = {"bytes": len(legacy), "sha256": hashlib.sha256(legacy).hexdigest(),
                           "ordinaryBytes": ordinary_size}
manifest_path.write_text(json.dumps(manifest))
model.write_bytes(legacy)
print(json.dumps(manifest["legacyInput"]))
