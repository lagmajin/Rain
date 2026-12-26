"""Render two listener locations, identical camera and gain."""
import json,subprocess
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import welch
from lightning_thunder import discharge,pressure_sources

def stats(y,start):
    x=y[round(start*48000):round((start+4)*48000),0].astype(float)
    f,p=welch(x,48000,nperseg=4096,noverlap=2048)
    bands=[p[(f>=a)&(f<b)].sum() for a,b in zip([20,100,500],[100,500,12000])]
    print('bands %, second half dB',np.round(100*np.array(bands)/sum(bands),2),
          round(10*np.log10(np.sum(x[96000:]**2)/np.sum(x[:96000]**2)),2))

def compare(folder):
    data=json.loads((folder/'lightning-return.json').read_text())
    kernels=pressure_sources()
    clips=[]
    for d in [180,720,2000]:
        y=discharge(data,d,pressures=kernels,scatter=.82,decay=1.55)
        t=np.flatnonzero(abs(y[:,0])>abs(y[:,0]).max()*.001)[0]/48000
        print(d,t,abs(y).max())
        stats(y,t)
        if d!=720:clips.append(y[:round((t+6)*48000)])
    if (folder/'ref.wav').exists():
        stats(wavfile.read(folder/'ref.wav')[1],3.7)
    gain=.85/max(abs(v).max() for v in clips)
    lengths=[int(np.ceil(len(v)/1600)) for v in clips]
    out=np.vstack([np.pad(v,((0,n*1600-len(v)),(0,0))) for v,n in zip(clips,lengths)])
    wavfile.write(folder/'pressure.wav',48000,np.int16(gain*32767*out))
    print('lengths',lengths)
    graph='[0:v]trim=end_frame=80,split[a][b];'
    for key,n,d in zip('ab',lengths,[180,2000]):
        graph+=f'[{key}]tpad=stop_mode=clone:stop={n-80},drawtext=text={d} m:fontsize=32:fontcolor=white:x=55:y=50[{key}v];'
    graph+='[av][bv]concat=n=2:v=1:a=0[scene];[1:a]showwaves=s=1140x110:mode=cline:colors=0x88ccff:rate=30:scale=sqrt,format=rgba,colorkey=black:0.02:0.01[wave];[scene][wave]overlay=70:570:eof_action=pass[v]'
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i',str(folder/'shock.mp4'),'-i',str(folder/'pressure.wav'),
                    '-filter_complex',graph,'-map','[v]','-map','1:a','-c:v','libx264','-crf','15',
                    '-c:a','aac','-b:a','192k','-movflags','+faststart',str(folder/'pressure.mp4')],check=True)

if __name__=='__main__': compare(Path('preview'))
