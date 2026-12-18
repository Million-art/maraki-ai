"""Point an exported Addis Scribe encoder's 'auto' prompt at one language, so sherpa-onnx uses it by default.

    python fix_prompt.py encoder.int8.onnx 59     # Afaan Oromo (om-ET)
    python fix_prompt.py encoder.int8.onnx 49     # Amharic and Tigrinya (am-ET slot)

Needed only for encoders exported without scripts/speech-eval/export_onnx.py. Rewrites the file in place
(works for encoders that keep their weights inside the .onnx file, such as the int8 ones)."""
import json, sys, onnx
path, pid = sys.argv[1], int(sys.argv[2])
m = onnx.load(path)
for p in m.metadata_props:
    if p.key == "prompt_dictionary":
        d = json.loads(p.value); print("auto was", d.get("auto")); d["auto"] = pid; p.value = json.dumps(d, sort_keys=True)
    if p.key == "auto_prompt_id": p.value = str(pid)
onnx.save(m, path); print("auto now", pid)
