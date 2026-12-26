"""Free-field stereo thunder. Coordinates in metres, Y up, X listener right."""
import argparse,json,subprocess
from pathlib import Path
import numpy as np
from scipy.signal import butter,sosfilt,fftconvolve
from scipy.io import wavfile

def thunder(segments, times, energy, listener=(0,1.6,0), fs=48000, c=343.,
            ground=.52, seed=31, step=.18, scatter=0.):
    """Return unnormalised relative pressures. times in s, energy in J/m."""
    seg=np.asarray(segments,float)
    times=np.asarray(times,float)
    energy=np.asarray(energy,float)
    if (seg.shape!=(len(times),2,3) or energy.shape!=times.shape or
        min(c,step)<=0 or fs<16000 or np.any(times<0) or np.any(energy<0)
        or not np.all(np.isfinite(seg)) or not np.all(np.isfinite(times+energy))):
        raise ValueError('invalid thunder inputs')
    rng=np.random.default_rng(seed)
    delta=seg[:,1]-seg[:,0]
    length=np.linalg.norm(delta,axis=1)
    count=np.maximum(1,np.ceil(length/step).astype(int))
    ids=np.repeat(np.arange(len(count)),count)
    u=(np.arange(len(ids))-np.repeat(count.cumsum()-count,count)+rng.random(len(ids)))/count[ids]
    points=seg[ids,0]+delta[ids]*u[:,None]
    weight=(length/count*np.sqrt(energy/2500))[ids]
    # Path-dependent pulse duration, longer for more energetic channels.
    width=np.clip(np.rint(2*np.log2(1+energy/200)+rng.normal(0,.8,len(seg))),0,9).astype(int)[ids]
    far=np.maximum(np.linalg.norm(points-listener,axis=1),
                   np.linalg.norm(points-np.array(listener)*[1,-1,1],axis=1))
    n=int(fs*(np.max(times[ids]+far/c)+.5))
    out=np.zeros((n,2))
    for ear,offset in enumerate((-.09,.09)):
        mic=np.asarray(listener)+[offset,0,0]
        for sign,gain in ((1,1.),(-1,ground)):
            if not gain: continue
            dist=np.maximum(1,np.linalg.norm(points-mic*[1,sign,1],axis=1))
            arrival=(times[ids]+dist/c)*fs
            bins=width+10*np.minimum(5,(dist/350).astype(int))
            for key in np.unique(bins):
                use=bins==key
                x=arrival[use]
                lo=int(x.min())
                i=x.astype(int)
                f=x-i
                a=gain*weight[use]/dist[use]
                # Fractional delays, one filter per occupied range/duration bin.
                h=np.bincount(i-lo,a*(1-f))
                h=np.r_[h,0]+np.r_[0,np.bincount(i-lo,a*f)]
                duration=.003*1.32**(key%10)
                pulse=np.linspace(1,-1,max(3,round(fs*duration)))/np.sqrt(duration/.01)
                # Fast onset superimposed on the longer bipolar pulse.
                m=max(3,round(.0013*fs))
                pulse[:m]+=2.4*np.linspace(1,-1,m)
                cutoff=(6400 if sign==1 else 1800)/(1+.8*(key//10))
                kernel=sosfilt(butter(2,cutoff,fs=fs,output='sos'),np.r_[pulse,np.zeros(512)])
                y=fftconvolve(h,kernel)
                out[lo:lo+len(y),ear]+=y
    if scatter:
        # Optional diffuse outdoor reflections, independent of ground image.
        t=np.arange(round(2.5*fs))/fs
        common=rng.normal(size=len(t))
        wet=[]
        for ear in range(2):
            ir=(.8*common+.6*rng.normal(size=len(t)))*np.exp(-t/.55)*(t>.05)
            ir=sosfilt(butter(2,650,fs=fs,output='sos'),ir)
            wet.append(fftconvolve(out[:,ear],ir/np.sqrt(.275*fs)))
        out=np.pad(out,((0,len(t)-1),(0,0)))+scatter*np.stack(wet,axis=1)
    return sosfilt(butter(2,23,'highpass',fs=fs,output='sos'),out,axis=0)

def discharge(data,distance,scatter=.42):
    from lightning_attachment import stroke_distances
    from lightning_thermal import fractions
    from lightning_radial import radial
    D=stroke_distances(data)
    root=np.array(min(D,key=D.get))
    w=fractions(data)
    segments=[];times=[];energies=[]
    for t,peak,radius in [(1.,30000,.01),(1+2/30,15000,.009)]:
        profile=radial(peak=peak,radius=radius,stop=120)
        # Net deposited energy proxy; acoustic conversion efficiency unspecified.
        budget=profile[4,-1]-profile[5,-1]
        for e,f in zip(data['edges'],w):
            if f<=0 or (t>1 and f<.8):continue
            a,b=tuple(e['a']),tuple(e['b'])
            p=(np.array([a,b])-root)*50.
            segments.append(p)
            times.append(t+min(D[a],D[b])/1e8)
            energies.append(budget*(f**1.45 if t==1 else 1))
    return thunder(segments,times,energies,listener=(.54*distance,1.6,-.84*distance),scatter=scatter)

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--input',type=Path,default=Path('preview/lightning-return.json'))
    ap.add_argument('--video',type=Path,default=Path('preview/shock.mp4'))
    ap.add_argument('--output',type=Path,default=Path('preview/thunder.mp4'))
    ap.add_argument('--distance',type=float,default=300.)
    ap.add_argument('--scatter',type=float,default=.42)
    a=ap.parse_args()
    y=discharge(json.loads(a.input.read_text()),a.distance,a.scatter)
    y+=1.6*sosfilt(butter(2,140,'highpass',fs=48000,output='sos'),y,axis=0)
    y=np.tanh(y/(np.max(abs(y)) or 1)*1.8)*.8
    print('first > -60 dBFS',np.argmax(abs(y).max(axis=1)>.001)/48000,'s')
    print('rms',np.round([np.mean(v*v)**.5 for v in np.array_split(y,int(len(y)/12000))],4))
    a.output.parent.mkdir(parents=True,exist_ok=True)
    wav=a.output.with_suffix('.wav')
    wavfile.write(wav,48000,(y*32767).astype(np.int16))
    hold=max(0, np.ceil(len(y)/1600)-80)/30
    subprocess.run(['ffmpeg','-loglevel','error','-y','-i',str(a.video),'-i',str(wav),
        '-filter_complex',f'[0:v]split[a][b];[a]trim=end_frame=80,tpad=stop_mode=clone:stop_duration={hold}[c];[b]trim=start_frame=80,setpts=PTS-STARTPTS[d];[c][d]concat=n=2:v=1:a=0[v]',
        '-map','[v]','-map','1:a','-af','apad','-shortest','-c:v','libx264','-crf','15','-c:a','aac','-b:a','192k','-movflags','+faststart',str(a.output)],check=True)
