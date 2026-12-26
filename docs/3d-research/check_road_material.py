"""Check color, normal and bump maps independently on the existing road."""
import json
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

material=Path('preview/cc0-asphalt99.json')
if not material.exists():
    raise SystemExit('Prepare the CC0 asphalt material first')
url=Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()+'?mode=storm&lens=0'
with sync_playwright() as p:
    flags=['--ignore-gpu-blocklist']+(['--use-angle=d3d11'] if sys.platform=='win32' else [])
    b=p.chromium.launch(args=flags,ignore_default_args=['--disable-gpu'])
    page=b.new_page()
    page.add_init_script('window.rainRoadMaterial='+json.dumps(json.loads(material.read_text(encoding='utf-8'))))
    page.goto(url,timeout=120000)
    page.wait_for_function('roadMaterialStatus.pending===0',timeout=120000)
    result=page.evaluate('''async()=>{
      if(roadMaterialStatus.errors.length)throw Error(roadMaterialStatus.errors.join('; '));
      function draw(){renderAt(3);const a=new Uint8Array(W*H*4);
        gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
      function diff(a,b){let changed=0,total=0;for(let i=0;i<W*H*4/2;i+=4)
        for(let c=0;c<3;c++){let x=Math.abs(a[i+c]-b[i+c]);total+=x;if(x>1)changed++;}
        return {changed,mean:total/(W*H*1.5)};}
      function flat(index,rgba){gl.activeTexture(gl.TEXTURE13+index);gl.bindTexture(gl.TEXTURE_2D,roadTextures[index]);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(rgba));
        gl.generateMipmap(gl.TEXTURE_2D);}
      async function restore(index,key){const img=new Image();img.src=rainRoadMaterial[key];await img.decode();
        gl.activeTexture(gl.TEXTURE13+index);gl.bindTexture(gl.TEXTURE_2D,roadTextures[index]);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);gl.generateMipmap(gl.TEXTURE_2D);}
      const full=draw(),before=rainWaterMM3();
      flat(1,[128,128,255,255]);flat(2,[128,128,128,255]);const colorOnly=draw();
      await restore(1,'normal');const normal=draw();flat(1,[128,128,255,255]);
      await restore(2,'height');const bump=draw();
      const saved=rainRoadMaterial;window.rainRoadMaterial=null;const procedural=draw();window.rainRoadMaterial=saved;
      return {color:diff(procedural,colorOnly),normal:diff(colorOnly,normal),bump:diff(colorOnly,bump),
        full:diff(colorOnly,full),water:rainWaterMM3(),before,error:gl.getError()};
    }''')
    print(result)
    assert result['error']==0 and result['before']==result['water']
    assert all(result[key]['changed']>100 for key in ('color','normal','bump')), result
    b.close()
