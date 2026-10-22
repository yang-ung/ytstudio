"""레퍼런스 분석용 받아쓰기: wav 하나를 Whisper(mlx)로 받아 적어 문장 조각과 시간을 JSON으로 출력한다.
  사용: python transcribe.py <16kHz wav>
  출력: {"segments":[{"start":0.0,"end":2.1,"text":"..."}]}"""
import json
import sys
import warnings

warnings.filterwarnings("ignore")
from mlx_audio.stt.utils import load_model  # noqa: E402

model = load_model("mlx-community/whisper-large-v3-turbo-asr-fp16")
result = model.generate(sys.argv[1], language="ko")
segments = [{"start": round(float(s["start"]), 2), "end": round(float(s["end"]), 2), "text": str(s["text"]).strip()} for s in (result.segments or [])]
print(json.dumps({"segments": [s for s in segments if s["text"]]}, ensure_ascii=False))
