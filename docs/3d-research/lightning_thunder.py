"""Free-field stereo thunder. Coordinates in metres, Y up, X listener right."""
import argparse,json,subprocess
from pathlib import Path
import numpy as np
from scipy.signal import butter,sosfilt,fftconvolve
from scipy.io import wavfile

def amplitude_groups(pressures,stroke_ids,energy,resolution):
    """Group source pressure before Burgers, retain the exact linear gain."""
    if resolution<=0: raise ValueError("positive bins per octave required")
    logamp=np.log2(np.maximum(np.sqrt(energy/2500),1e-12))
    keys=np.column_stack([stroke_ids,np.rint(logamp*resolution).astype(int)])
    groups,indices=np.unique(keys,axis=0,return_inverse=True)
    indices=indices.ravel()
    levels=np.exp2(groups[:,1]/resolution)
    scaled=[(pressures[j][0]*a,pressures[j][1]) for (j,_),a in zip(groups,levels)]
    return scaled,indices,energy/levels[indices]**2


def thunder(segments, times, energy, listener=(0,1.6,0), fs=48000, c=343.,
            ground=.52, seed=31, step=.18, scatter=0., pressures=None, stroke_ids=None, decay=.55, atmosphere=None):
    """Return unnormalised relative pressures. times in s, energy in J/m."""
    cache={}
    if atmosphere is not None:
        from thunder_air import propagate
        c=343.2*np.sqrt((atmosphere.get('temp',20.)+273.15)/293.15)
    seg=np.asarray(segments,float)
    times=np.asarray(times,float)
    energy=np.asarray(energy,float)
    if (seg.shape!=(len(times),2,3) or energy.shape!=times.shape or
        min(c,step)<=0 or fs<16000 or np.any(times<0) or np.any(energy<0)
        or not np.all(np.isfinite(seg)) or not np.all(np.isfinite(times+energy))):
        raise ValueError('invalid thunder inputs')
    if decay<=0: raise ValueError("positive decay required")
    if pressures is not None:
        if stroke_ids is None: stroke_ids=np.zeros(len(seg),dtype=int)
        stroke_ids=np.asarray(stroke_ids,dtype=int)
        if stroke_ids.shape!=times.shape or np.any((stroke_ids<0)|(stroke_ids>=len(pressures))):
            raise ValueError("one valid pressure index per segment required")
    if pressures is not None and atmosphere is not None:
        atmosphere=dict(atmosphere)
        resolution=atmosphere.pop("amplitude_bins",0)
        if resolution:
            pressures,stroke_ids,energy=amplitude_groups(pressures,stroke_ids,energy,resolution)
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
    if pressures is not None:
        width=np.asarray(stroke_ids,dtype=int)[ids]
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
            if pressures is not None:
                bins=width+len(pressures)*(dist//200).astype(int)
            for key in np.unique(bins):
                use=bins==key
                x=arrival[use]
                if pressures is not None and atmosphere is not None:
                    group,source=divmod(key,len(pressures))
                    if key not in cache:
                        cache[key]=propagate(*pressures[source],fs,100+200*group,**atmosphere)
                    pulse,offset=cache[key]
                    x=x-offset
                lo=int(x.min())
                i=x.astype(int)
                f=x-i
                a=gain*weight[use]/dist[use]
                # Fractional delays, one filter per occupied range/duration bin.
                h=np.bincount(i-lo,a*(1-f))
                h=np.r_[h,0]+np.r_[0,np.bincount(i-lo,a*f)]
                if pressures is not None and atmosphere is not None:
                    cutoff=(.45*fs if sign==1 else 1600)
                elif pressures is not None:
                    group,source=divmod(key,len(pressures))
                    d=100+200*group
                    pulse=pressure_kernel(*pressures[source],fs,d)
                    cutoff=(5800 if sign==1 else 1600)/(1+(d/580)**1.55)
                else:
                    duration=.003*1.32**(key%10)
                    pulse=np.linspace(1,-1,max(3,round(fs*duration)))/np.sqrt(duration/.01)
                    # Fast onset superimposed on the longer bipolar pulse.
                    m=max(3,round(.0013*fs))
                    pulse[:m]+=2.4*np.linspace(1,-1,m)
                    cutoff=(6400 if sign==1 else 1800)/(1+.8*(key//10))
                kernel=sosfilt(butter(2,cutoff,fs=fs,output='sos'),np.r_[pulse,np.zeros(512)])
                y=fftconvolve(h,kernel)
                if lo+len(y)>len(out):
                    out=np.pad(out,((0,lo+len(y)-len(out)),(0,0)))
                out[max(0,lo):lo+len(y),ear]+=y[max(0,-lo):]
    if scatter:
        # Optional diffuse outdoor reflections, independent of ground image.
        t=np.arange(round(4.55*decay*fs))/fs
        common=rng.normal(size=len(t))
        wet=[]
        for ear in range(2):
            ir=(.8*common+.6*rng.normal(size=len(t)))*np.exp(-t/decay)*(t>.05)
            ir=sosfilt(butter(2,650,fs=fs,output='sos'),ir)
            wet.append(fftconvolve(out[:,ear],ir/np.sqrt(.5*decay*fs)))
        out=np.pad(out,((0,len(t)-1),(0,0)))+scatter*np.stack(wet,axis=1)
    return sosfilt(butter(2,23,'highpass',fs=fs,output='sos'),out,axis=0)

def pressure_kernel(pa, rate, fs, distance, stretch=None):
    """Resample the actual overpressure. Broadening is an adjustable proxy."""
    from scipy.signal import resample_poly
    from fractions import Fraction
    if stretch is None:
        stretch=(distance/.06)**.25
    ratio=Fraction(fs*stretch/rate).limit_denominator(4096)
    pulse=resample_poly(pa,ratio.numerator,ratio.denominator)
    return pulse/np.sqrt(stretch)


def pressure_sources(balance=False):
    from lightning_radial import radial
    sources=[]
    for peak,r in [(30000,.01),(15000,.009)]:
        p=radial(peak=peak,radius=r,stop=500,probe_m=.06)[-1]
        # Align onset to geometric arrival; taper only the truncated tail.
        p=p[np.flatnonzero(p>100)[0]:].copy()
        p[-800:]*=np.hanning(1600)[800:]
        if balance:
            # Optional far-field zero-impulse approximation for a finite record.
            window=np.hanning(len(p))
            p-=window*(p.sum()/window.sum())
        sources.append((p,1e7))
    return sources


def discharge(data,distance,scatter=.42,pressures=None,decay=.55, atmosphere=None):
    from lightning_attachment import stroke_distances
    from lightning_thermal import fractions
    from lightning_radial import radial
    D=stroke_distances(data)
    root=np.array(min(D,key=D.get))
    w=fractions(data)
    segments=[];times=[];energies=[];stroke_ids=[]
    for t,peak,radius in [(1.,30000,.01),(1+2/30,15000,.009)]:
        profile=radial(peak=peak,radius=radius,stop=120) if pressures is None else None
        # Net deposited energy proxy; acoustic conversion efficiency unspecified.
        budget=profile[4,-1]-profile[5,-1] if pressures is None else 2500
        for e,f in zip(data['edges'],w):
            if f<=0 or (t>1 and f<.8):continue
            a,b=tuple(e['a']),tuple(e['b'])
            p=(np.array([a,b])-root)*50.
            segments.append(p)
            stroke_ids.append(int(t>1))
            times.append(t+min(D[a],D[b])/1e8)
            energies.append(budget*(f**1.45 if t==1 else 1))
    listener=np.array([.54,0.,-.84])
    listener=listener/np.linalg.norm(listener)*distance+[0,1.6,0]
    return thunder(segments,times,energies,listener=listener,scatter=scatter,
                   pressures=pressures,stroke_ids=stroke_ids,decay=decay,atmosphere=atmosphere)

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
