"""Fixed local research recipes. JSON input/output; no model-supplied code or paths."""
import contextlib
import hashlib
import importlib.metadata
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import time

PACKAGES = {'yt_dlp':'yt-dlp','youtube_transcript_api':'youtube-transcript-api',
            'pyscenedetect':'scenedetect','google_api_python_client':'google-api-python-client',
            'whisperx':'whisperx','qwen3_vl':'mlx-vlm'}
MODEL = 'mlx-community/Qwen3-VL-4B-Instruct-4bit'
MODEL_REVISION = '2fd8dacbdb8f1e54b8c005f081ec5bf79c56376b'


def version(name):
    try:return importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:return None


def clean(value):
    if isinstance(value,str):
        key=os.environ.get('YTS_YOUTUBE_API_KEY')
        if key:value=value.replace(key,'[redacted]')
        value=re.sub(r'(?i)(key|token|authorization|cookie|password)=([^&\s]+)',r'\1=[redacted]',value)
        return re.sub(r'/(?:Users|home|private|tmp|var)/[^\s\"\']+','[local path]',value)[:20000]
    if isinstance(value,list):return [clean(v)for v in value]
    if isinstance(value,dict):return {k:clean(v)for k,v in value.items()}
    return value


def process(command,timeout=180):
    result=subprocess.run(command,capture_output=True,text=True,timeout=timeout,check=False)
    if result.returncode:raise RuntimeError(result.stderr[-3000:])
    return result.stdout


def download(r):
    import yt_dlp
    directory=Path(r['directory']);target=directory/'source.mp4'
    settings=dict(outtmpl=str(directory/'source.%(ext)s'),format='bv*[height<=480][ext=mp4]+ba[ext=m4a]/b[height<=480]/b',
                  merge_output_format='mp4',noplaylist=True,quiet=True,no_warnings=True,
                  socket_timeout=20,retries=1,extractor_retries=1,max_filesize=200*1024*1024,ffmpeg_location=r['ffmpeg'],
                  js_runtimes={'node':{'path':r['node']}},overwrites=False)
    with yt_dlp.YoutubeDL(settings)as downloader:
        metadata=downloader.extract_info('https://www.youtube.com/shorts/'+r['video_id'],download=False)
        duration=float(metadata.get('duration')or 0)
        if not 0<duration<=180:raise ValueError('Source is not a supported <=180 second public short')
        downloader.download(['https://www.youtube.com/shorts/'+r['video_id']])
    if not target.is_file():
        candidates=[p for p in directory.glob('source.*')if p.suffix in('.mp4','.webm','.mkv')]
        if len(candidates)!=1:raise ValueError('Exact downloaded media was not found')
        target=candidates[0]
    digest=hashlib.sha256(target.read_bytes()).hexdigest()
    return dict(source_file=target.name,source_sha256=digest,duration_seconds=duration,
                title=metadata.get('title'),channel=metadata.get('channel'),published_at=metadata.get('upload_date'),
                views=metadata.get('view_count'),url='https://www.youtube.com/shorts/'+r['video_id'],
                acquisition='Public yt-dlp request; no browser cookies or credentials',scope='This observation is not a popularity rank or causal explanation')


def captions(r):
    from youtube_transcript_api import YouTubeTranscriptApi
    import requests
    class TimedSession(requests.Session):
        def request(self,*args,**kwargs):
            kwargs.setdefault('timeout',20)
            return super().request(*args,**kwargs)
    with TimedSession()as client:transcript=YouTubeTranscriptApi(http_client=client).fetch(r['video_id'],languages=['ko','en'])
    start,end=r['start_seconds'],r['start_seconds']+r['duration_seconds']
    segments=[s for s in transcript.to_raw_data()if s['start']<end and s['start']+s['duration']>start]
    return dict(language=transcript.language_code,is_generated=transcript.is_generated,segments=segments,
                scope='Existing captions are a source to compare, not independent listening or verified ground truth')


def scenes(r):
    from scenedetect import detect,ContentDetector
    boundaries=detect(r['clip'],ContentDetector(threshold=27.0))
    shots=[dict(start=round(a.get_seconds()+r['start_seconds'],3),end=round(b.get_seconds()+r['start_seconds'],3))for a,b in boundaries]
    return dict(detector='ContentDetector',threshold=27.0,shots=shots,
                scope='Image-change boundaries; camera motion/text changes can cause false cuts. No measured precision/recall without annotations.')


def google(r):
    from googleapiclient.discovery import build
    from googleapiclient.errors import HttpError
    import httplib2
    key=os.environ.get('YTS_YOUTUBE_API_KEY')or None
    # An explicit unauthenticated HTTP transport prevents default credential discovery.
    service=build('youtube','v3',developerKey=key,http=httplib2.Http(timeout=20),cache_discovery=False,static_discovery=True)
    request=service.videos().list(part='snippet,statistics,contentDetails',chart='mostPopular',regionCode='KR',maxResults=5)
    try:data=request.execute(num_retries=0)
    except HttpError as error:
        if not key and error.resp.status in(400,401,403):
            return dict(status='unavailable',reason='authentication_required',http_status=error.resp.status,
                        attempted='Official Python client built and executed videos.list; no existing API key configured',
                        scope='No chart/API success, quota, Korean-only viewing or Shorts ranking is claimed')
        raise
    return dict(request=dict(part='snippet,statistics,contentDetails',chart='mostPopular',regionCode='KR',maxResults=5),response=data,
                scope='Regional general-video popularity, not an official all-Shorts top100; no growth from one observation')


def whisper(r):
    import whisperx
    model=whisperx.load_model('small',device='cpu',compute_type='int8',vad_method='silero')
    audio=whisperx.load_audio(r['audio']);result=model.transcribe(audio,batch_size=4)
    segments=result.get('segments',[])
    out=dict(model='small',device='cpu',compute_type='int8',vad_method='silero',language=result.get('language'),segments=segments)
    try:
        alignment,metadata=whisperx.load_align_model(language_code=result.get('language','ko'),device='cpu')
        aligned=whisperx.align(segments,alignment,metadata,audio,'cpu',return_char_alignments=False)
        out.update(word_segments=aligned.get('word_segments',[]),segments=aligned.get('segments',segments),alignment_status='completed')
    except Exception as error:out.update(alignment_status='unavailable',alignment_error=clean(str(error)))
    out.update(time_origin='clip',source_offset_seconds=r['start_seconds'])
    out['scope']='Actual audio inference; transcription/alignment correctness needs source listening or independent annotations. No diarization or identity inference.'
    return out


def qwen(r):
    from huggingface_hub import snapshot_download
    from mlx_vlm import load,generate
    model_path=snapshot_download(MODEL,revision=MODEL_REVISION,token=False,allow_patterns=['*.json','*.safetensors','*.model','*.txt','*.jinja'])
    model,processor=load(model_path)
    prompt=('이 실제 영상 구간에서 보이는 것만 한국어로 관측하세요. 시간 순서로 피사체·동작·화면정보·컷 연결을 구분하고 읽을 수 있는 자막을 기록하세요. '
            '인물 신원·규칙 위반·인기 원인·촬영 전후 사정은 추정하지 마세요. 음성을 입력받지 않았으므로 대사나 소리를 들었다고 하지 마세요. '
            '샘플링으로 동작을 놓칠 수 있음을 표시하고 모르는 것은 미확인으로 남기세요.')
    messages=[dict(role='user',content=[dict(type='video',video=r['clip']),dict(type='text',text=prompt)])]
    formatted=processor.apply_chat_template(messages,tokenize=False,add_generation_prompt=True)
    result=generate(model,processor,formatted,video=r['clip'],fps=1.0,max_frames=16,max_tokens=700,temperature=0.0,verbose=False)
    return dict(model=MODEL,revision=Path(model_path).name,input_kind='actual_clip_video',fps=1.0,max_frames=16,
                max_tokens=700,temperature=0.0,text=getattr(result,'text',str(result)),
                scope='Locally inferred sampled visual sequence, no audio. Not independent fact or full-frame motion/causal verification.')


def sheet(r):
    import cv2
    from PIL import Image,ImageDraw
    cap=cv2.VideoCapture(r['clip']);fps=cap.get(cv2.CAP_PROP_FPS);count=cap.get(cv2.CAP_PROP_FRAME_COUNT)
    if not math.isfinite(fps)or fps<=0 or count<=0:raise ValueError('Cannot decode input clip')
    length=count/fps;frames=[];timestamps=[]
    for index in range(12):
        at=min(max(0,length-.05),length*index/11)
        cap.set(cv2.CAP_PROP_POS_MSEC,at*1000);ok,frame=cap.read()
        if not ok:continue
        image=Image.fromarray(cv2.cvtColor(frame,cv2.COLOR_BGR2RGB));image.thumbnail((240,430))
        frames.append(image);timestamps.append(round(at+r['start_seconds'],3))
    cap.release()
    if not frames:raise ValueError('No decoded source frames')
    grid=Image.new('RGB',(720,4*454),'white');draw=ImageDraw.Draw(grid)
    for i,(image,at)in enumerate(zip(frames,timestamps)):
        x,y=(i%3)*240,(i//3)*454;grid.paste(image,(x,y+24));draw.text((x+4,y+5),f'{at:.2f}s',fill='black')
    target=Path(r['directory'])/'sheet.png';grid.save(target)
    return dict(filename='sheet.png',sha256=hashlib.sha256(target.read_bytes()).hexdigest(),width=grid.width,height=grid.height,
                timestamps=timestamps,scope='Twelve sampled actual frames; not a complete video review')


def main():
    tool,request_file=sys.argv[1:]
    if tool not in {*PACKAGES,'sheet'}:raise ValueError('Unknown fixed recipe')
    r=json.loads(Path(request_file).read_text());started=time.monotonic()
    if not re.fullmatch(r'[A-Za-z0-9_-]{11}',r['video_id']):raise ValueError('Invalid video ID')
    result=dict(status='passed',version=version(PACKAGES[tool])if tool in PACKAGES else version('Pillow'))
    try:
        with contextlib.redirect_stdout(sys.stderr):value={'yt_dlp':download,'youtube_transcript_api':captions,'pyscenedetect':scenes,'google_api_python_client':google,'whisperx':whisper,'qwen3_vl':qwen,'sheet':sheet}[tool](r)
        result.update(output=value)
        if isinstance(value,dict)and value.get('status')=='unavailable':result['status']='unavailable'
    except (ImportError,FileNotFoundError)as error:result.update(status='unavailable',error=type(error).__name__+': '+str(error))
    except Exception as error:result.update(status='failed',error=type(error).__name__+': '+str(error))
    result['duration_s']=round(time.monotonic()-started,3)
    print(json.dumps(clean(result),ensure_ascii=False,allow_nan=False))


if __name__=='__main__':main()
