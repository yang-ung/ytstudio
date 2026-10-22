"""로컬 한국어 음성 작업자(Qwen3-TTS via mlx-audio, Supertonic). melo_worker.py와 같은 규약:
  시작: python tts_worker.py <engine> [모델]   (engine: qwen | mlx | supertonic | voxcpm)
  요청: {"text": "...", "out": "/path/x.wav", "speed": 1.0, "voice": "Sohee", "instruct": "...", "ref_audio": "...", "ref_text": "..."}
  응답: {"ok": true, "out": "..."} 또는 {"ok": false, "error": "..."}
모델은 한 번만 올려 두고 요청을 차례로 처리한다."""
import json
import sys
import warnings

warnings.filterwarnings("ignore")
engine = sys.argv[1]
model_id = sys.argv[2] if len(sys.argv) > 2 else None

if engine == "supertonic":
    import supertonic

    tts = supertonic.TTS(model=model_id or "supertonic-3")
    styles = {}

    def synth(req):
        name = req.get("voice") or "F1"
        if name not in styles:
            styles[name] = tts.get_voice_style(name)
        wav, _ = tts.synthesize(str(req["text"]), voice_style=styles[name], lang="ko", total_steps=int(req.get("steps", 16)), speed=float(req.get("speed", 1.0)))
        tts.save_audio(wav, req["out"])

elif engine in ("qwen", "mlx"):  # mlx-audio 모델(Qwen3-TTS, Fish Audio S2 등)
    import numpy as np
    from mlx_audio.audio_io import write as audio_write
    from mlx_audio.tts.utils import load_model
    from mlx_audio.utils import load_audio

    model = load_model(model_path=model_id)
    refs = {}

    def synth(req):
        kw = dict(text=str(req["text"]), lang_code="korean", speed=float(req.get("speed", 1.0)), verbose=False)
        for k in ("voice", "instruct", "ref_text"):
            if req.get(k):
                kw[k] = req[k]
        if req.get("ref_audio"):  # 기준 녹음은 한 번만 읽어 둔다
            path = req["ref_audio"]
            if path not in refs:
                refs[path] = load_audio(path, sample_rate=model.sample_rate)
            kw["ref_audio"] = refs[path]
        parts = [np.array(r.audio) for r in model.generate(**kw)]
        if not parts:  # 가끔 아무 소리도 만들지 않는다: 한 번 더 시도
            parts = [np.array(r.audio) for r in model.generate(**kw)]
        if not parts:
            raise RuntimeError("음성이 만들어지지 않았습니다(문장이 너무 짧을 수 있음)")
        audio_write(req["out"], np.concatenate(parts), model.sample_rate, format="wav")

elif engine == "voxcpm":  # VoxCPM2(Apache 2.0): 기준 녹음으로 목소리를 고정하고, 괄호 속 말투 지시를 앞에 붙인다
    # 기준 녹음의 대본(prompt_text)까지 주면 이어 말하기 방식이 되어 괄호 지시를 소리 내어 읽는다 → 녹음만 준다.
    # 기준 녹음 분석(prompt cache)은 한 번만 만들어 두고 문장마다 다시 쓴다.
    import soundfile as sf
    from voxcpm import VoxCPM

    model = VoxCPM.from_pretrained(model_id or "openbmb/VoxCPM2", load_denoiser=False)
    caches = {}

    def synth(req):
        text = (f"({req['style']})" if req.get("style") else "") + str(req["text"])
        ref = req.get("ref_audio")
        if ref and ref not in caches:
            caches[ref] = model.tts_model.build_prompt_cache(prompt_text=None, prompt_wav_path=None, reference_wav_path=ref)
        result = model.tts_model._generate_with_prompt_cache(target_text=text, prompt_cache=caches.get(ref), min_len=2, max_len=2000,
                                                            inference_timesteps=10, cfg_value=2.0, retry_badcase=True,
                                                            retry_badcase_max_times=3, retry_badcase_ratio_threshold=6.0, streaming=False)
        wav, _, _ = next(result)
        result.close()
        sf.write(req["out"], wav.squeeze(0).cpu().numpy(), 48000)

else:
    raise SystemExit(f"unknown engine {engine}")

print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    try:
        req = json.loads(line)
        synth(req)
        print(json.dumps({"ok": True, "out": req["out"]}), flush=True)
    except Exception as exc:  # 작업자는 죽지 않고 다음 요청을 받는다
        print(json.dumps({"ok": False, "error": str(exc)[:300]}), flush=True)
