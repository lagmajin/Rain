"""Compare the lens composite on GPU and SwiftShader using the same RGBA input."""
from pathlib import Path
import sys

import numpy as np
from playwright.sync_api import sync_playwright

html = Path(__file__).with_name('rain3d-proto.html').read_text(encoding='utf-8')
fragment = html.split('const compFS=`', 1)[1].split('`;', 1)[0]
vertex = '''#version 300 es
in vec2 pos;out vec2 vUv;void main(){vUv=pos*.5+.5;gl_Position=vec4(pos,0.,1.);}'''
run = '''({vertex,fragment})=>{
  let canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true});
  function shader(type,source){let s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
  let p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,vertex));
  gl.attachShader(p,shader(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));gl.useProgram(p);
  let buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  let pos=gl.getAttribLocation(p,'pos');gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
  let w=320,h=180,data=new Uint8Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){let k=(y*w+x)*4;
    data[k]=20+Math.floor(x*150/w);data[k+1]=25+Math.floor(y*125/h);
    data[k+2]=65+((x^y)&31);data[k+3]=255;}
  function tex(unit,pixels,uniform){let t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(p,uniform),unit);}
  let black=new Uint8Array(w*h*4),depth=new Uint8Array(w*h*4);depth.fill(255);
  tex(0,data,'uScene');tex(1,black,'uBloom');tex(2,black,'uBloom2');tex(3,depth,'uDepth');
  tex(4,data,'uLensFogTex');tex(5,black,'uLensPSF');tex(6,black,'uLensTrail');
  const f=(n,v)=>gl.uniform1f(gl.getUniformLocation(p,n),v);
  f('uExposure',1.5);f('uFocus',9);f('uDofStrength',0);f('uLens',1);f('uLensDrops',.9);
  f('uLensFog',.2);f('uLensDiffraction',0);
  f('uLensBlurPx',2.2);f('uLensThickness',.62);f('uCondensation',.5);
  gl.uniform2f(gl.getUniformLocation(p,'uRes'),w,h);gl.uniform3f(gl.getUniformLocation(p,'uFlare'),0,0,0);
  gl.uniform2f(gl.getUniformLocation(p,'uLensTrailTexel'),1/w,1/h);
  gl.uniform1i(gl.getUniformLocation(p,'uLensParticleCount'),2);
  gl.uniform4fv(gl.getUniformLocation(p,'uLensParticles[0]'),new Float32Array([.6,.65,.02,0,1.1,.3,.013,1]));
  gl.uniform4fv(gl.getUniformLocation(p,'uLensMotion[0]'),new Float32Array([.01,-.04,1.6,.3,0,0,1,.5]));
  gl.viewport(0,0,w,h);let frames=[];
  for(let time of [0,3,7,11]){f('uT',time);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    let out=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,out);frames.push(Array.from(out));}
  let ext=gl.getExtension('WEBGL_debug_renderer_info');
  return {frames,renderer:gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),error:gl.getError()};
}'''

with sync_playwright() as p:
    outputs = []
    for software in (False, True):
        flags = ['--ignore-gpu-blocklist']
        if software:
            flags.append('--enable-unsafe-swiftshader')
        elif sys.platform == 'win32':
            flags.append('--use-angle=d3d11')
        browser = p.chromium.launch(args=flags, ignore_default_args=[] if software else ['--disable-gpu'])
        page = browser.new_page()
        page.set_content('<canvas width="320" height="180"></canvas>')
        result = page.evaluate(run, {'vertex': vertex, 'fragment': fragment})
        assert result['error'] == 0
        outputs.append(result)
        browser.close()
    a,b = (np.asarray(x['frames'], dtype=np.int16).reshape(4,180,320,4)[:,:,:,:3] for x in outputs)
    diff = np.abs(a-b)
    print({'gpu':outputs[0]['renderer'],'software':outputs[1]['renderer'],
           'mean':float(diff.mean()),'p99':float(np.percentile(diff,99)),
           'max':int(diff.max()),'pixelsOver8':int((diff.max(axis=3)>8).sum())})
    assert diff.mean() < 1.0 and np.percentile(diff,99) <= 3
