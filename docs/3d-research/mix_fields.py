"""Mix the two 0..7 s forest captures with thunder from compare_fields.py."""
from pathlib import Path
import json
import subprocess
import sys

import numpy as np
from scipy.io import wavfile
from lightning_thunder import discharge


def encode(output,*args):
    subprocess.run(['ffmpeg','-loglevel','error','-y',*args,'-c:a','aac','-b:a','192k',
                    '-movflags','+faststart',str(output)],check=True)


if __name__=='__main__':
    root=Path(__file__).resolve().parents[2]/'preview'
    tip='--tip' in sys.argv
    if tip:
        root=root/'tips'
    modes=('full','tip' if tip else 'neural')
    for mode,src in zip(modes,[s for s in sys.argv[1:] if s!='--tip'],strict=True):
        wav=root/f'thunder-{mode}.wav'
        tree=f'31-{mode}.json' if tip else f'bolt-{mode}.json'
        path=json.loads((root/tree).read_text())
        y=discharge(path,180)
        wavfile.write(wav,48000,(np.tanh(y/np.max(abs(y))*1.8)*26000).astype('int16'))
        output=root/f'storm-{mode}.mp4'
        # discharge emits at 1 s, rain scene peaks at 4.12 s.
        encode(output,'-i',src,'-i',wav,'-filter_complex',
               '[1:a]adelay=3120:all=1,volume=0.60[t];[0:a][t]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:latency=1[a]',
               '-map','0:v','-map','[a]','-c:v','copy')
    output=root/'storm-ab.mp4'
    def label(i,text,target):
        return (f"[{i}:v]scale=960:540,drawtext=fontfile='C\\:/Windows/Fonts/arialbd.ttf':text='{text}':"
                f"x=26:y=24:fontcolor=white:fontsize=21:box=1:boxcolor=black@0.5:boxborderw=9[{target}];")
    encode(output,'-i',root/'storm-full.mp4','-i',root/f'storm-{modes[1]}.mp4','-filter_complex',
           label(0,'FULL','l')+label(1,'NEURAL + TIP' if tip else 'NEURAL + PHYSICS','r')+'[l][r]hstack[v];[0:a][1:a]amix=inputs=2[a]',
           '-map','[v]','-map','[a]','-c:v','libx264','-crf','17','-maxrate','18M','-bufsize','20M')
