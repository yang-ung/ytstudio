"""배경음악 만들기(ACE-Step 1.5, Apache 2.0 — 만든 음악은 상업 이용 가능). 가사 없는 연주곡만 만든다.
  사용: python music_gen.py <저장 폴더> <JSON 목록 파일>
  목록: [{"name":"tense-1","caption":"...","bpm":90,"duration":60}]
  ACE-Step 저장소 폴더(ACESTEP_ROOT)에서 모델을 읽는다. 처음 실행 때 모델을 내려받는다."""
import json
import os
import shutil
import sys
import time

ROOT = os.environ.get("ACESTEP_ROOT") or os.path.expanduser("~/.local/share/ytstudio/acestep")
sys.path.insert(0, ROOT)
from acestep.handler import AceStepHandler  # noqa: E402
from acestep.llm_inference import LLMHandler  # noqa: E402
from acestep.inference import GenerationParams, GenerationConfig, generate_music  # noqa: E402

out_dir, list_file = sys.argv[1], sys.argv[2]
os.makedirs(out_dir, exist_ok=True)
jobs = json.load(open(list_file, encoding="utf-8"))

dit = AceStepHandler()
msg, ok = dit.initialize_service(project_root=ROOT, config_path="acestep-v15-turbo", device="auto", offload_to_cpu=False)
if not ok:
    raise SystemExit(f"DiT 초기화 실패: {msg}")
llm = LLMHandler()
msg, ok = llm.initialize(checkpoint_dir=os.path.join(ROOT, "checkpoints"), lm_model_path="acestep-5Hz-lm-1.7B", backend="mlx", device="auto", offload_to_cpu=False, dtype=None)
if not ok:
    raise SystemExit(f"LM 초기화 실패: {msg}")

tmp = os.path.join(out_dir, "_tmp")
for job in jobs:
    t = time.time()
    params = GenerationParams(task_type="text2music", caption=job["caption"], lyrics="[Instrumental]", instrumental=True,
                              bpm=job.get("bpm"), duration=float(job.get("duration", 60)))
    result = generate_music(dit, llm, params, GenerationConfig(batch_size=1, audio_format="wav"), save_dir=tmp)
    if not result.success or not result.audios:
        print(json.dumps({"name": job["name"], "ok": False, "error": str(result.error)[:300]}, ensure_ascii=False), flush=True)
        continue
    dest = os.path.join(out_dir, f"{job['name']}.wav")
    shutil.move(result.audios[0]["path"], dest)
    print(json.dumps({"name": job["name"], "ok": True, "path": dest, "sec": round(time.time() - t, 1)}, ensure_ascii=False), flush=True)
shutil.rmtree(tmp, ignore_errors=True)
