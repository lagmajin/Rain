"""Check scene-derived ground reaches the WebGL water and wind setup."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

positions = []
def vertex(x, z):
    return [x * 2 - 4, .02 if x in (0, 4) or z in (0, 4) else 0, z * 2 + 2]
for z in range(4):
    for x in range(4):
        positions += vertex(x, z) + vertex(x + 1, z) + vertex(x + 1, z + 1)
        positions += vertex(x, z) + vertex(x + 1, z + 1) + vertex(x, z + 1)
# A small roof and wall remain obstacles, not part of the ground field.
positions += [-3, 3, 4, -1, 3, 4, -3, 3, 6, -3, 0, 4, -3, 3, 4, -1, 0, 4]
url = Path(__file__).with_name('rain3d-proto.html').resolve().as_uri()
url += '?autoground=1&mesh=voxel&occupancy=texture&showmesh=1'
with sync_playwright() as p:
    flags=['--ignore-gpu-blocklist']
    if sys.platform == 'win32': flags.append('--use-angle=d3d11')
    browser = p.chromium.launch(args=flags, ignore_default_args=['--disable-gpu'])
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script('window.rainSceneMeshes=' + json.dumps([{'positions': positions}]))
    page.goto(url, timeout=240000)
    result = page.evaluate('''()=>{const errors=[gl.getError()];gl.bindFramebuffer(gl.FRAMEBUFFER,pool.bed.fbo);
      const pixels=new Float32Array(1024*768*4);gl.readPixels(0,0,1024,768,gl.RGBA,gl.FLOAT,pixels);
      errors.push(gl.getError());
      let unknownWet=0;for(let z=0;z<768;z+=8)for(let x=0;x<180;x+=8)
        if(pixels[(z*1024+x)*4]>.001)unknownWet++;
      const basin=pixels[(320*1024+512)*4];
      bindTarget(mainRT);sceneView.draw(vp,eye,lamp);
      errors.push(gl.getError());
      gl.depthMask(false);gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.NONE]);
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);
      drawSplashes(0,vp);
      errors.push(gl.getError());
      return {ground:classifiedScene.ground.positions.length/9,
      obstacles:sceneMeshes[0].positions.length/9, hasDepth:!!groundDepthTexture,
      depth:rainGroundDepressions(rainGroundHeights(groundInput.positions,128,96,[-8,1,8,13]),128,96)
        [Math.floor((6-1)/12*96)*128+64],blocks:fluid.blocks.length,
      splashQuad:gl.getVertexAttrib(0,gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING)===bq,
      basin,unknownWet,coverage:groundCoverage,error:gl.getError(),errors}}''')
    print(result)
    assert not errors, errors
    assert result['ground'] == 32 and result['obstacles'] == 2
    assert result['hasDepth'] and result['depth'] > .015 and result['blocks'] > 0 and result['splashQuad']
    assert result['basin'] > .015 and result['unknownWet'] > 0 and result['coverage'] < 1
    assert result['error'] == 0 and result['errors'] == [0, 0, 0, 0]
    browser.close()
