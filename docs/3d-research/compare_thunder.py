"""Render two listener locations, identical camera and gain."""
import json,subprocess
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import welch
from lightning_thunder import discharge,pressure_sources

def stats(y,start,stereo=False):
    x=y[round(start*48000):round((start+4)*48000)].astype(float)
    x=x.T if stereo else x[:,0]
    f,p=welch(x,48000,nperseg=4096,noverlap=2048)
    if stereo: p=p.mean(axis=0)
    bands=[p[(f>=a)&(f<b)].sum() for a,b in zip([20,100,500],[100,500,12000])]
    print('bands %, second half dB',np.round(100*np.array(bands)/sum(bands),2),
          round(10*np.log10(np.sum(x[...,96000:]**2)/np.sum(x[...,:96000]**2)),2))

def compare(folder,temp=20.,rh=70.,study=False):
    data=json.loads((folder/'lightning-return.json').read_text())
    kernels=pressure_sources()
    clips=[]
    air=dict(temp=temp,rh=rh,transition=100.)
    if study:
        for file,start in [('ref',3.7),('field0',3.4),('field1',10.85),('field2',0.)]:
            path=folder/(file+'.wav')
            if not path.exists(): continue
            fs,recording=wavfile.read(path)
            assert fs==48000
            print(file,'left then pooled')
            stats(recording,start)
            stats(recording,start,True)
        for dist in (180,720,2000):
            y=discharge(data,dist,1.5,kernels,3.,air)
            t=np.flatnonzero(abs(y[:,0])>abs(y[:,0]).max()*.001)[0]/48000
            print('frozen',dist)
            stats(y,t)
            stats(y,t,True)
    kernels=pressure_sources(balance=True)
    if study:
        for label,model,wet,decay in [
                ('branch pressure',dict(air,amplitude_bins=4),1.5,3.),
                ('balanced, legacy propagation',None,.82,1.55),('new with old reflections',air,.82,1.55),
                ('linear',dict(air,nonlinear=False),1.5,3.),
                ('no absorption',dict(air,air=False),1.5,3.),
                ('dry',dict(air,rh=30),1.5,3.),
                ('cold',dict(air,temp=5),1.5,3.),
                ('direct + ground',air,0,3.)]:
            y=discharge(data,720,wet,kernels,decay,model)
            print(label)
            stats(y,np.flatnonzero(abs(y[:,0])>abs(y[:,0]).max()*.001)[0]/48000)
    for d in [180,720,2000]:
        y=discharge(data,d,pressures=kernels,scatter=1.5,decay=3.,atmosphere=air)
        t=np.flatnonzero(abs(y[:,0])>abs(y[:,0]).max()*.001)[0]/48000
        print(d,t,abs(y).max())
        stats(y,t)
        stats(y,t,True)
        if d!=720:
            clip=y[:round((t+9)*48000)]
            clip[-48000:]*=np.linspace(1,0,48000)[:,None]
            clips.append(clip)
    if (folder/'ref.wav').exists():
        stats(wavfile.read(folder/'ref.wav')[1],3.7)
    gain=.85/max(abs(v).max() for v in clips)
    lengths=[int(np.ceil(len(v)/1600)) for v in clips]
    out=np.vstack([np.pad(v,((0,n*1600-len(v)),(0,0))) for v,n in zip(clips,lengths)])
    wavfile.write(folder/'balanced.wav',48000,np.int16(gain*32767*out))
    print('lengths',lengths)
    graph='[0:v]trim=end_frame=80,split[a][b];'
    for key,n,d in zip('ab',lengths,[180,2000]):
        graph+=f'[{key}]tpad=stop_mode=clone:stop={n-80},drawtext=text={d} m   /   {temp:g} C   /   RH {rh:g} pct:fontsize=32:fontcolor=white:x=55:y=50[{key}v];'
    graph+='[av][bv]concat=n=2:v=1:a=0[scene];[1:a]showwaves=s=1140x110:mode=cline:colors=0x88ccff:rate=30:scale=sqrt,format=rgba,colorkey=black:0.02:0.01[wave];[scene][wave]overlay=70:570:eof_action=pass[v]'
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i',str(folder/'shock.mp4'),'-i',str(folder/'balanced.wav'),
                    '-filter_complex',graph,'-map','[v]','-map','1:a','-c:v','libx264','-crf','15',
                    '-c:a','aac','-b:a','192k','-movflags','+faststart',str(folder/'balanced.mp4')],check=True)

if __name__=='__main__':
    import argparse
    ap=argparse.ArgumentParser()
    ap.add_argument('--temp',type=float,default=20.)
    ap.add_argument('--rh',type=float,default=70.)
    ap.add_argument('--study',action='store_true')
    compare(Path('preview'),**vars(ap.parse_args()))
