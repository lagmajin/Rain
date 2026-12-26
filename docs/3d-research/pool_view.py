"""Time aligned plan view for the 450-step cold pool preview."""
import subprocess
import sys
import cv2
import numpy as np
from check_pool import births,pool_front,simulation

s=simulation('full')
proc=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','bgr24',
    '-s','960x576','-r','30','-i','-','-i',sys.argv[1],'-filter_complex',
    '[1:v]scale=960:540,pad=960:576:0:18[left];[left][0:v]hstack,scale=1600:480[v]',
    '-map','[v]','-map','1:a','-c:a','copy','-crf','16','-pix_fmt','yuv420p',
    '-movflags','+faststart',sys.argv[2]],stdin=subprocess.PIPE)
prev=None
marks=[]
for step in range(1,661):
    if step<=450:
        s.step()
        if step%4==0:s.discharge()
        pool,front=pool_front(s)
        w=s.v[:,10,:,1].get()
        img=np.full((96,160,3),(30,21,15),np.float32)
        img[front]=(67,55,34)
        img[pool]=(239,155,43)
        alpha=np.clip((w-.12)/.32,0,1)[...,None]
        img=img*(1-alpha)+alpha*[52,174,255]
        img=cv2.resize(img.astype(np.uint8),(960,576),interpolation=cv2.INTER_LINEAR)
        if step%12==0:
            marks=[]
            if prev is not None:births(prev,w,front,marks)
            prev=w
        for z,x in marks:
            print(step,z,x)
            cv2.circle(img,(int(6*x+3),int(6*z+3)),34,(255,255,255),2,cv2.LINE_AA)
        lines=[('PLAN VIEW    /    STEP %03d'%step,(245,245,245)),('Cold pool',(239,155,43)),
               ('Outer band',(190,160,125)),('Updraft  y=10',(52,174,255))]
        for x,(label,color) in zip((22,362,520,717),lines):
            cv2.putText(img,label,(x,36),cv2.FONT_HERSHEY_SIMPLEX,.69,color,2,cv2.LINE_AA)
    proc.stdin.write(img.tobytes())
proc.stdin.close()
assert proc.wait()==0
