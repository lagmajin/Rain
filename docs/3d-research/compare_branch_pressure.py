"""Paired pressure-dependent nonlinear propagation, fixed geometry and gain."""
import json,csv,subprocess
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import welch
from lightning_thunder import discharge,pressure_sources

FS=48000

def measure(y,start):
    i=round(start*FS)
    x=y[i:i+4*FS].astype(float).T
    if x.shape!=(2,4*FS): raise ValueError('expected four seconds of stereo')
    f,p=welch(x,FS,nperseg=4096,noverlap=2048)
    bands=np.array([p[:,(f>=a)&(f<b)].sum() for a,b in [(20,100),(100,500),(500,12000)]])
    decay=10*np.log10(np.sum(x[:,2*FS:]**2)/np.sum(x[:,:2*FS]**2))
    return np.r_[100*bands/bands.sum(),decay]

def compare(folder):
    path=json.loads((folder/'lightning-return.json').read_text())
    kernels=pressure_sources(balance=True)
    clips=[]
    with (folder/'branch-ab.csv').open('w',newline='') as stream:
        log=csv.writer(stream)
        log.writerow(['distance_m','mode','start_s','low_pct','mid_pct','high_pct','tail_dB','band_MAE_pp','tail_abs_error_dB','own_start_s','own_tail_dB'])
        for d,ref,start in [(50,'inspector.wav',.60),(720,None,None),(762,'ref.wav',3.70),(2000,None,None)]:
            if ref:
                fs,y=wavfile.read(folder/ref)
                if fs!=FS: raise ValueError('48 kHz required')
                target=measure(y,start)
                print(d,'ref',target.round(2),flush=True)
                log.writerow([d,'reference',start,*target,'','',start,target[3]])
            for bins in (0,4,16):
                air=dict(temp=20.,rh=70.,transition=100.,amplitude_bins=bins)
                y=discharge(path,d,1.5,kernels,3.,air)
                own=np.flatnonzero(abs(y[:,0])>abs(y[:,0]).max()*.001)[0]/FS
                if bins==0:
                    t=own
                result=measure(y,t)
                err=abs(target-result) if ref else None
                extra=[err[:3].mean(),err[3]] if ref else ['','']
                print(d,bins,round(t,4),result.round(2),extra,flush=True)
                log.writerow([d,bins,t,*result,*extra,own,measure(y,own)[3]])
                if d in (50,2000) and bins!=16:
                    clip=y[:round((t+9)*FS)].copy()
                    clip[-FS:]*=np.linspace(1,0,FS)[:,None]
                    clips.append((d,'ON' if bins else 'OFF',clip))
    movie(folder,clips)

def movie(folder,clips):
    gain=.85/max(abs(y).max() for _,_,y in clips)
    graph='[0:v]trim=end_frame=80,split=4[a][b][c][d];'
    audio=[]
    for key,(d,mode,y) in zip('abcd',clips):
        n=int(np.ceil(len(y)/1600))
        print(key,n,mode,d)
        audio.append(np.pad(y,((0,n*1600-len(y)),(0,0))))
        graph+=f'[{key}]tpad=stop_mode=clone:stop={n-80},drawtext=text={d} m   /   BRANCH PRESSURE   {mode}:fontsize=30:fontcolor=white:x=55:y=50[{key}v];'
    graph+='[av][bv][cv][dv]concat=n=4:v=1:a=0[scene];[1:a]showwaves=s=1140x110:mode=cline:colors=0x88ccff:rate=30:scale=sqrt,format=rgba,colorkey=black:0.02:0.01[wave];[scene][wave]overlay=70:570:eof_action=pass[v]'
    wav=folder/'branch-ab.wav'
    wavfile.write(wav,FS,np.int16(gain*32767*np.vstack(audio)))
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i',str(folder/'shock.mp4'),'-i',str(wav),
                    '-filter_complex',graph,'-map','[v]','-map','1:a','-c:v','libx264','-crf','15',
                    '-c:a','aac','-b:a','192k','-movflags','+faststart',str(folder/'branch-ab.mp4')],check=True)

if __name__=='__main__': compare(Path('preview'))
