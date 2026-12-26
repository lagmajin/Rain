"""Place a reference glass video and a lens simulation side by side.

The clips need not depict the same site; the result is a qualitative visual
comparison, not a measured validation of material properties or wind speed.
"""
import argparse
import subprocess
from pathlib import Path


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('reference',type=Path)
    parser.add_argument('simulation',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--seconds',type=float,default=18)
    args=parser.parse_args()
    if args.seconds<=0:
        parser.error('duration must be positive')
    args.output.parent.mkdir(parents=True,exist_ok=True)
    # Fontconfig supplies a default sans-serif font on supported FFmpeg builds.
    filters=("[0:v]fps=30,scale=640:360,drawbox=x=0:y=0:w=258:h=30:color=black@0.65:t=fill,"
             "drawtext=text='REAL WINDOW (CC0)':x=10:y=7:fontsize=16:fontcolor=white[a];"
             "[1:v]fps=30,scale=640:360,drawbox=x=0:y=0:w=244:h=30:color=black@0.65:t=fill,"
             "drawtext=text='SIMULATED LENS':x=10:y=7:fontsize=16:fontcolor=white[b];"
             "[a][b]hstack=inputs=2[out]")
    subprocess.run(['ffmpeg','-v','error','-y','-i',str(args.reference),'-i',str(args.simulation),
                    '-filter_complex',filters,'-map','[out]','-an','-t',str(args.seconds),
                    '-c:v','libx264','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',
                    str(args.output)],check=True)


if __name__=='__main__':
    main()
