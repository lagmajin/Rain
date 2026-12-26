"""Read back actual MAC faces and particle transform feedback outside timed draws."""
import numpy as np


class FieldProbe:
    def __init__(self):
        self.samples = []

    def sample(self, page):
        self.samples.append(page.evaluate("""()=>{
          const p=new Float32Array(22*Math.min(COUNT,2048));
          gl.bindBuffer(gl.ARRAY_BUFFER,particleSolver.audioSource);
          gl.getBufferSubData(gl.ARRAY_BUFFER,0,p);
          const v=fluid.inspect(true), s=fluid.inspect();
          if(gl.getError())throw Error('probe readback');
          return [Array.from(v),Array.from(p),s.before,s.after];
        }"""))

    def finish(self,page,path):
        # Batch + blocking readback includes driver and submission costs.
        result=page.evaluate("""()=>{
          function batch(){
            const t=performance.now();
            for(let i=0;i<24;i++)fluid.update([9,0,2],.6,[0,0,0]);
            fluid.inspect(true);
            return (performance.now()-t)/24;
          }
          batch();
          return [fluid.iterations,...Array.from({length:7},batch)];
        }""")
        v,p,b,a=map(np.array,zip(*self.samples))
        print('iterations, ms/update',result,'divergence',b.mean(),a.mean())
        np.savez(path.with_suffix('.npz'),v=v.reshape(len(v),-1,4),p=p.reshape(len(p),-1,22),before=b,after=a,timing=result)


if __name__=='__main__':
    import sys
    a,b=map(np.load,sys.argv[1:])
    def norm(x):
        return np.linalg.norm(x[...,:3],axis=-1)
    print('wind vector rms',np.mean(norm(a['v']-b['v'])**2)**.5)
    d=norm(a['p']-b['p'])
    same=a['p'][...,3]==b['p'][...,3]
    print('particle median, p90, same tile fraction',np.percentile(d[same],[50,90]),same.mean())
    for data in (a,b):
        print('ms, divergence',np.median(data['timing'][1:]),data['after'].mean())
