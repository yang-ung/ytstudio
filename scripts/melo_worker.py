"""MeloTTS 한국어 음성 작업자. 표준입력으로 JSON 한 줄씩 받아 wav를 쓰고, 결과를 JSON 한 줄로 돌려준다.
  요청: {"text": "...", "out": "/path/x.wav", "speed": 1.1}
  응답: {"ok": true, "out": "..."} 또는 {"ok": false, "error": "..."}
macOS는 파일 이름 대소문자를 구분하지 않아 python-mecab-ko(mecab)와 mecab-python3(MeCab)가 충돌한다.
그래서 mecab-python3에 한국어 사전(python-mecab-ko-dic)을 붙인 분석기를 g2pkk에 넣어 쓴다."""
import json
import sys
import warnings

warnings.filterwarnings("ignore")

import MeCab
import mecab_ko_dic
import g2pkk.g2pkk as g2pkk_mod


class KoMecab:
    def __init__(self):
        self.tagger = MeCab.Tagger(f"-d {mecab_ko_dic.dictionary_path}")

    def pos(self, text):
        out = []
        for line in self.tagger.parse(text).splitlines():
            if not line or line == "EOS" or "\t" not in line:
                continue
            surface, feature = line.split("\t", 1)
            out.append((surface, feature.split(",")[0]))
        return out


g2pkk_mod.G2p.check_mecab = lambda self: None  # 자동 pip 설치를 막는다
g2pkk_mod.G2p.get_mecab = lambda self: KoMecab()

from melo.api import TTS  # noqa: E402

model = TTS(language="KR", device="cpu")
speaker = model.hps.data.spk2id["KR"]
print(json.dumps({"ready": True}), flush=True)

for line in sys.stdin:
    try:
        req = json.loads(line)
        model.tts_to_file(str(req["text"]), speaker, str(req["out"]), speed=float(req.get("speed", 1.0)), quiet=True)
        print(json.dumps({"ok": True, "out": req["out"]}), flush=True)
    except Exception as exc:  # 작업자는 죽지 않고 다음 요청을 받는다
        print(json.dumps({"ok": False, "error": str(exc)[:300]}), flush=True)
