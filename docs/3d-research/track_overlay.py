"""Project check_unified tracks onto the untrimmed 1280x720 storm preview."""
import argparse
from pathlib import Path
import numpy as np


def timestamp(frame):
    ticks=round(frame*100/30)
    return f'{ticks//360000}:{ticks//6000%60:02}:{ticks//100%60:02}.{ticks%100:02}'


def overlay(csv,out,padding,frames,window=None):
    data=np.loadtxt(csv,delimiter=',',ndmin=2)
    if window:
        offsets=np.loadtxt(window,delimiter=',',ndmin=2)
        r=offsets[np.searchsorted(offsets[:,0],data[:,0])]
        data[:,[2,4]]+=r[:,1:3]-r[:,3:5]
    lines=['''[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Main,Yu Gothic,26,&H00FFFFFF,&H00FFFFFF,&H001D1510,&H001D1510,1,0,0,0,100,100,0,0,1,1.5,0,7,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text''']
    for i in range(frames):
        step=i+1
        prefix=f'Dialogue: 0,{timestamp(i)},{timestamp(step)},Main,,0,0,0,,'
        points=data[data[:,0]==step]
        status='地表から加熱・給湿中' if step<data[0,0] else '地表供給を停止 ・ 流入は環境湿度'
        if len(points):status+=f'     追跡 {len(points)}点     最高 {points[:,3].max()*.12:.2f} km'
        lines.append(prefix+r'{\pos(28,24)}'+status)
        angle=-.22+i*.0008
        c,s=np.cos(angle),np.sin(angle)
        if len(points):
            # Height history includes samples outside the camera frustum.
            lines.append(prefix+r'{\pos(22,449)\bord0\1c&H271B12&\alpha&H35&\p1}m 0 0 l 362 0 362 247 0 247')
            lines.append(prefix+r'{\pos(38,460)\fs19}追跡高度  /  km   （画面外を含む）')
            for h in (0,2,4,6):
                py=669-h*28
                lines.append(prefix+rf'{{\pos(38,{py-10})\fs18}}{h}')
                lines.append(prefix+rf'{{\pos(62,{py})\bord0\1c&H847268&\p1}}m 0 0 l 300 0 300 1 0 1')
            start=data[0,0]
            duration=max(1,frames-start)
            for j in np.unique(data[:,1]):
                trace=data[(data[:,1]==j)&(data[:,0]<=step)]
                if len(trace)<2:continue
                path=' l '.join(f'{round((t-start)*300/duration)} {round(170-y*.12*28)}' for t,y in trace[::3,[0,3]])
                # Retrace to avoid a closing chord in the subtitle polygon.
                if ' l ' in path:
                    path+=' l '+' l '.join(path.split(' l ')[-2::-1])
                    lines.append(prefix+r'{\pos(62,499)\bord0.7\3c&HFFCC99&\1a&HFF&\p1}m '+path)
            for _,_,_,y,_,B,_,_ in points:
                color='83EBFF' if B>0 else 'FFD359'
                lines.append(prefix+rf'{{\pos({59+(step-start)*300/duration:.1f},{666-y*.12*28:.1f})\1c&H{color}&\p1}}m 3 0 b 7 0 7 6 3 6 b -1 6 -1 0 3 0')
        for _,_,z,y,x,B,cloud,_ in points:
            x-=80+padding
            z-=48+padding
            depth=s*x+c*z
            px=640+(c*x-s*z)*720/126
            py=360-(y-49-.085*depth)*720/126
            color='83EBFF' if B>0 else 'FFD359'
            lines.append(prefix+rf'{{\pos({px-4:.1f},{py-4:.1f})\1c&H{color}&\p1}}m 4 0 b 9 0 9 8 4 8 b -1 8 -1 0 4 0')
    out.write_text('\n'.join(lines),encoding='utf8')


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('csv',type=Path)
    ap.add_argument('out',type=Path)
    ap.add_argument('--padding',type=int,required=True)
    ap.add_argument('--frames',type=int,required=True)
    ap.add_argument("--window",type=Path)
    overlay(**vars(ap.parse_args()))
