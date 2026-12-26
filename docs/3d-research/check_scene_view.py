"""Exercise the diagnostic mesh depth buffer independently of the rain solver."""
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(args=['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    page = browser.new_page()
    page.set_content('<canvas width="128" height="128"></canvas>')
    page.add_script_tag(path=str(Path(__file__).with_name('rain-scene-view.js').resolve()))
    result = page.evaluate('''async () => {
      const gl=document.querySelector('canvas').getContext('webgl2');
      function compile(type,source){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
        if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
      function program(vs,fs){const p=gl.createProgram();gl.attachShader(p,compile(gl.VERTEX_SHADER,vs));
        gl.attachShader(p,compile(gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);
        if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;}
      const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,128,128,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      const fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
      const view=createRainSceneView(gl,program,[{positions:[-.8,0,0, .8,0,0, 0,.8,0]}],
        [{fbo,w:128,h:128}]);
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,128,128);
      gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
      view.draw(new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),[0,0,-2],[0,1,-1]);
      const p=program(`#version 300 es
        void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
          gl_Position=vec4(p*2.-1.,.5,1.);}`,
        `#version 300 es
        precision highp float;out vec4 color;void main(){color=vec4(0,0,1,1);}`);
      gl.useProgram(p);gl.depthMask(false);gl.drawArrays(gl.TRIANGLES,0,3);
      const read=(x,y)=>{const a=new Uint8Array(4);gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,a);return [...a];};
      const inside=read(64,80),outside=read(4,4);
      const colored=createRainSceneView(gl,program,[{positions:[-.8,0,0, .8,0,0, 0,.8,0],
        colors:[1,0,0, 1,0,0, 1,0,0]}],[{fbo,w:128,h:128}]);
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
      colored.draw(new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),[0,0,-2],[0,1,-1]);
      const coloredPixel=read(64,80);
      const image=document.createElement('canvas');image.width=1;image.height=1;
      const ctx=image.getContext('2d');ctx.fillStyle='#00ff00';ctx.fillRect(0,0,1,1);
      const textured=createRainSceneView(gl,program,[{positions:[-.8,0,0, .8,0,0, 0,.8,0],
        uvs:[0,0,1,0,.5,1],texture:image.toDataURL()}],[{fbo,w:128,h:128}]);
      for(let i=0;i<100&&textured.textureStatus.pending;i++)await new Promise(r=>setTimeout(r,10));
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
      textured.draw(new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),[0,0,-2],[0,1,-1]);
      const texturedPixel=read(64,80), textureStatus=textured.textureStatus;
      ctx.fillStyle='#606060';ctx.fillRect(0,0,1,1);const grayMap=image.toDataURL();
      ctx.fillStyle='#d580ca';ctx.fillRect(0,0,1,1);const normalMap=image.toDataURL();
      ctx.fillStyle='#804000';ctx.fillRect(0,0,1,1);const armMap=image.toDataURL();
      const material=(extra)=>createRainSceneView(gl,program,[{positions:[-.8,0,0, .8,0,0, 0,.8,0],
        uvs:[0,0,1,0,.5,1],texture:grayMap,...extra}],[{fbo,w:128,h:128}]);
      const baseMaterial=material({}),normalMaterial=material({normalTexture:normalMap}),armMaterial=material({armTexture:armMap});
      for(let i=0;i<100&&[baseMaterial,normalMaterial,armMaterial].some(v=>v.textureStatus.pending);i++)await new Promise(r=>setTimeout(r,10));
      function materialFrame(v){gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
        v.draw(new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),[0,0,-2],[0,1,-1]);return read(64,80);}
      const basePixel=materialFrame(baseMaterial),normalPixel=materialFrame(normalMaterial),armPixel=materialFrame(armMaterial);
      const micro=createRainSceneView(gl,program,[{positions:[-.8,0,0, .8,0,0, 0,.8,0],
        colors:[.7,.7,.7, .7,.7,.7, .7,.7,.7]}],[{fbo,w:128,h:128}],{micro:1});
      const matrix=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
      function microFrame(time){gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
        gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
        micro.draw(matrix,[0,1,-8],[0,1,-1],time,[-2.6,0,.7]);
        const a=new Uint8Array(128*128*4);gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
      const m0=microFrame(0),m1=microFrame(1),mReplay=microFrame(0);
      let changed=0,replayMismatch=0;
      for(let i=0;i<m0.length;i++){if(m0[i]!==m1[i])changed++;if(m0[i]!==mReplay[i])replayMismatch++;}
      let rho=0,front=0;
      const coupled=createRainSceneView(gl,program,[{positions:[-.8,0,4, .8,0,4, 0,.8,4],
        colors:[.7,.7,.7, .7,.7,.7, .7,.7,.7]}],[{fbo,w:128,h:128}],{
        micro:1,curtainGLSL:'uniform bool uAdvected;uniform float testRho,testFront;float rainBand(vec3 p,float t){return testRho;} float surge(vec3 p){return testFront;}',
        bindDensity:(p)=>{gl.uniform1i(gl.getUniformLocation(p,'uAdvected'),1);
          gl.uniform1f(gl.getUniformLocation(p,'testRho'),rho);gl.uniform1f(gl.getUniformLocation(p,'testFront'),front);}});
      const coupledDark=createRainSceneView(gl,program,[{positions:[-.8,0,4, .8,0,4, 0,.8,4],
        colors:[.1,.1,.1, .1,.1,.1, .1,.1,.1]}],[{fbo,w:128,h:128}],{
        micro:1,curtainGLSL:'uniform bool uAdvected;uniform float testRho,testFront;float rainBand(vec3 p,float t){return testRho;} float surge(vec3 p){return testFront;}',
        bindDensity:(p)=>{gl.uniform1i(gl.getUniformLocation(p,'uAdvected'),1);
          gl.uniform1f(gl.getUniformLocation(p,'testRho'),rho);gl.uniform1f(gl.getUniformLocation(p,'testFront'),front);}});
      const farMatrix=new Float32Array([1,0,0,0,0,1,0,0,0,0,.1,0,0,0,0,1]);
      function coupledFrame(view=coupled){gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.clearColor(0,0,0,1);
        gl.clear(gl.COLOR_BUFFER_BIT);view.draw(farMatrix,[0,1,1],[0,2,3],0,[-2.6,0,.7]);return read(64,80);}
      const empty=coupledFrame();rho=.5;const dense=coupledFrame(),dark=coupledFrame(coupledDark);
      front=1;const curtain=coupledFrame(),curtainDark=coupledFrame(coupledDark);
      return {inside,outside,colored:coloredPixel,textured:read(64,80),
        texturedPixel,textureStatus,basePixel,normalPixel,armPixel,changed,replayMismatch,empty,dense,dark,curtain,curtainDark,error:gl.getError()};
    }''')
    print(result)
    assert result['error'] == 0
    assert result['inside'][2] < 200, 'geometry did not occlude the farther fragment'
    assert result['outside'][2] == 255, 'farther fragment did not draw outside geometry'
    assert result['colored'][0] > 100 and result['colored'][1] == 0, 'vertex colors were not applied'
    assert result['texturedPixel'][1] > 100 and result['texturedPixel'][0] == 0, 'texture was not applied'
    assert result['textureStatus'] == {'pending': False, 'errors': []}
    assert result['normalPixel'] != result['basePixel'], 'normal map did not affect lighting'
    assert result['armPixel'] != result['basePixel'], 'material map did not affect lighting'
    assert result['changed'] > 0 and result['replayMismatch'] == 0
    assert result['empty'] != result['dense'], 'advected density did not affect scattering'
    contrast=lambda a,b: sum(abs(x-y) for x,y in zip(a[:3],b[:3]))
    assert contrast(result['curtain'],result['curtainDark']) < contrast(result['dense'],result['dark']), 'gust did not reduce surface contrast'
    browser.close()
