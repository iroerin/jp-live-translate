"""Local CPU-only Japanese to Chinese worker. One short, committed line per request."""
import json
import os
from pathlib import Path
import sys

os.environ["OMP_NUM_THREADS"] = "2"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_WAIT_POLICY"] = "PASSIVE"
import ctranslate2
import sentencepiece

root = Path(__file__).resolve().parent / "models" / "opus-ja-zh"
source = sentencepiece.SentencePieceProcessor(model_file=str(root / "source.spm"))
target = sentencepiece.SentencePieceProcessor(model_file=str(root / "target.spm"))
engine = ctranslate2.Translator(str(root), device="cpu", compute_type="int8",
                               inter_threads=1, intra_threads=2)

def send(**fields):
    print(json.dumps(fields, ensure_ascii=True), flush=True)

send(ready=True)
for line in sys.stdin:
    try:
        data = json.loads(line)
        tokens = source.encode(data["source"][:480], out_type=str)[:230]
        size = max(24, min(190, 3 * len(tokens) + 8))
        result = engine.translate_batch([tokens + ["</s>"]], beam_size=2,
                                        max_decoding_length=size, no_repeat_ngram_size=4,
                                        repetition_penalty=1.08, disable_unk=True)
        output = target.decode(result[0].hypotheses[0]).strip()
        send(id=data["id"], text=output)
    except Exception:
        send(failed=True)
